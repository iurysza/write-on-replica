import Foundation
import Darwin

/// Local Unix-domain socket server (`AF_UNIX`, `SOCK_STREAM`, newline-delimited JSON-RPC)
/// exposing strictly read-only document inspection and review management to the `writeon` CLI.
///
/// Never exposes direct text-editing or formatting mutations.
final class ControlServer {
    struct RPCError: Error {
        let code: String
        let message: String
        let details: [String: Any]

        init(code: String, message: String, details: [String: Any] = [:]) {
            self.code = code
            self.message = message
            self.details = details
        }

        func toJSON() -> [String: Any] {
            var dict = details
            dict["code"] = code
            dict["message"] = message
            return dict
        }
    }

    typealias Handler = (
        _ method: String,
        _ params: [String: Any],
        _ reply: @escaping (Result<[String: Any], RPCError>) -> Void
    ) -> Void

    static let allowedMethods: Set<String> = [
        "windows",
        "doc.read",
        "review.list",
        "review.comment",
        "review.suggest",
        "review.batch",
        "review.focus",
        "review.resolve",
        "review.delete",
        "review.clear",
        "review.open",
        "review.close",
    ]

    static var defaultSocketPath: String {
        let support = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
            ?? URL(fileURLWithPath: NSHomeDirectory()).appendingPathComponent("Library/Application Support", isDirectory: true)
        return support
            .appendingPathComponent("Write_On", isDirectory: true)
            .appendingPathComponent("control.sock")
            .path
    }

    /// Reads `--control-socket <path>` from process arguments, if passed.
    static func explicitSocketPath(from arguments: [String]) -> String? {
        guard let index = arguments.firstIndex(of: "--control-socket"), index + 1 < arguments.count else {
            return nil
        }
        let value = arguments[index + 1].trimmingCharacters(in: .whitespacesAndNewlines)
        return value.isEmpty ? nil : value
    }

    let socketPath: String
    private let handler: Handler
    private let ioQueue = DispatchQueue(label: "dev.iurysouza.writeon.control", qos: .userInitiated, attributes: .concurrent)
    private let acceptQueue = DispatchQueue(label: "dev.iurysouza.writeon.control.accept", qos: .userInitiated)
    private var listenFD: Int32 = -1
    private var acceptSource: DispatchSourceRead?
    private var started = false

    private static let maxRequestBytes = 4 * 1024 * 1024

    init(socketPath: String = ControlServer.defaultSocketPath, handler: @escaping Handler) {
        self.socketPath = socketPath
        self.handler = handler
    }

    deinit {
        stop()
    }

    func start() throws {
        guard !started else { return }

        let parent = URL(fileURLWithPath: socketPath).deletingLastPathComponent()
        try FileManager.default.createDirectory(at: parent, withIntermediateDirectories: true)

        var addr = sockaddr_un()
        addr.sun_family = sa_family_t(AF_UNIX)
        let maxPathLen = MemoryLayout.size(ofValue: addr.sun_path)
        let pathBytes = Array(socketPath.utf8)
        guard pathBytes.count < maxPathLen else {
            throw NSError(
                domain: "WriteOn.ControlServer",
                code: Int(ENAMETOOLONG),
                userInfo: [NSLocalizedDescriptionKey: "Control socket path exceeds \(maxPathLen - 1) bytes: \(socketPath)"]
            )
        }

        // Remove any stale socket file left by an earlier crash.
        unlink(socketPath)

        let fd = socket(AF_UNIX, SOCK_STREAM, 0)
        guard fd >= 0 else {
            throw NSError(domain: NSPOSIXErrorDomain, code: Int(errno))
        }

        // Non-blocking listen socket so accept loop integrates cleanly with DispatchSource.
        let flags = fcntl(fd, F_GETFL, 0)
        if flags >= 0 {
            _ = fcntl(fd, F_SETFL, flags | O_NONBLOCK)
        }
        var one: Int32 = 1
        _ = setsockopt(fd, SOL_SOCKET, SO_NOSIGPIPE, &one, socklen_t(MemoryLayout<Int32>.size))

        withUnsafeMutableBytes(of: &addr.sun_path) { buf in
            buf.initializeMemory(as: UInt8.self, repeating: 0)
            for (i, byte) in pathBytes.enumerated() {
                buf[i] = byte
            }
        }

        let addrLen = socklen_t(MemoryLayout<sa_family_t>.size + pathBytes.count + 1)
        let bound = withUnsafePointer(to: &addr) { ptr in
            ptr.withMemoryRebound(to: sockaddr.self, capacity: 1) { sockPtr in
                bind(fd, sockPtr, addrLen)
            }
        }
        guard bound == 0 else {
            let err = errno
            close(fd)
            throw NSError(domain: NSPOSIXErrorDomain, code: Int(err))
        }

        // Restrict socket permissions to the current user only (0600).
        _ = chmod(socketPath, mode_t(0o600))

        guard listen(fd, 16) == 0 else {
            let err = errno
            close(fd)
            unlink(socketPath)
            throw NSError(domain: NSPOSIXErrorDomain, code: Int(err))
        }

        listenFD = fd
        started = true

        let source = DispatchSource.makeReadSource(fileDescriptor: fd, queue: acceptQueue)
        source.setEventHandler { [weak self] in
            self?.acceptPending()
        }
        source.setCancelHandler { [fd] in
            close(fd)
        }
        acceptSource = source
        source.resume()
    }

    func stop() {
        guard started else { return }
        started = false
        acceptSource?.cancel()
        acceptSource = nil
        listenFD = -1
        unlink(socketPath)
    }

    private func acceptPending() {
        guard listenFD >= 0 else { return }
        while true {
            var clientAddr = sockaddr_un()
            var clientLen = socklen_t(MemoryLayout<sockaddr_un>.size)
            let clientFD = withUnsafeMutablePointer(to: &clientAddr) { ptr in
                ptr.withMemoryRebound(to: sockaddr.self, capacity: 1) { sockPtr in
                    accept(listenFD, sockPtr, &clientLen)
                }
            }
            if clientFD < 0 {
                if errno == EAGAIN || errno == EWOULDBLOCK || errno == EINTR {
                    break
                }
                break
            }
            var one: Int32 = 1
            _ = setsockopt(clientFD, SOL_SOCKET, SO_NOSIGPIPE, &one, socklen_t(MemoryLayout<Int32>.size))
            // Keep client socket blocking with a reasonable I/O timeout.
            let cflags = fcntl(clientFD, F_GETFL, 0)
            if cflags >= 0 {
                _ = fcntl(clientFD, F_SETFL, cflags & ~O_NONBLOCK)
            }
            var tv = timeval(tv_sec: 15, tv_usec: 0)
            _ = setsockopt(clientFD, SOL_SOCKET, SO_RCVTIMEO, &tv, socklen_t(MemoryLayout<timeval>.size))
            _ = setsockopt(clientFD, SOL_SOCKET, SO_SNDTIMEO, &tv, socklen_t(MemoryLayout<timeval>.size))

            ioQueue.async { [weak self] in
                self?.serveClient(fd: clientFD)
            }
        }
    }

    private func serveClient(fd: Int32) {
        guard let lineData = readLine(from: fd) else {
            sendResponse(
                fd: fd,
                payload: [
                    "id": NSNull(),
                    "ok": false,
                    "error": RPCError(code: "invalid_request", message: "Empty or oversized JSON-RPC request.").toJSON(),
                ]
            )
            close(fd)
            return
        }

        let parsed: Any
        do {
            parsed = try JSONSerialization.jsonObject(with: lineData, options: [])
        } catch {
            sendResponse(
                fd: fd,
                payload: [
                    "id": NSNull(),
                    "ok": false,
                    "error": RPCError(code: "invalid_json", message: "Malformed JSON request.").toJSON(),
                ]
            )
            close(fd)
            return
        }

        guard let req = parsed as? [String: Any], let method = req["method"] as? String else {
            sendResponse(
                fd: fd,
                payload: [
                    "id": NSNull(),
                    "ok": false,
                    "error": RPCError(code: "invalid_request", message: "Request must be a JSON object with a string `method`.").toJSON(),
                ]
            )
            close(fd)
            return
        }

        let reqID: Any = req["id"] ?? NSNull()
        let params = req["params"] as? [String: Any] ?? [:]

        guard Self.allowedMethods.contains(method) else {
            sendResponse(
                fd: fd,
                payload: [
                    "id": reqID,
                    "ok": false,
                    "error": RPCError(
                        code: "unknown_method",
                        message: "Method \"\(method)\" is not supported. Write On's CLI only allows read and review operations."
                    ).toJSON(),
                ]
            )
            close(fd)
            return
        }

        DispatchQueue.main.async { [weak self] in
            guard let self else {
                close(fd)
                return
            }
            self.handler(method, params) { result in
                let payload: [String: Any]
                switch result {
                case .success(let data):
                    payload = ["id": reqID, "ok": true, "result": data]
                case .failure(let error):
                    payload = ["id": reqID, "ok": false, "error": error.toJSON()]
                }
                self.ioQueue.async {
                    self.sendResponse(fd: fd, payload: payload)
                    close(fd)
                }
            }
        }
    }

    private func readLine(from fd: Int32) -> Data? {
        var buffer = Data()
        var chunk = [UInt8](repeating: 0, count: 4096)
        while buffer.count < Self.maxRequestBytes {
            let n = read(fd, &chunk, chunk.count)
            if n > 0 {
                if let nl = chunk[0..<n].firstIndex(of: 0x0A) {
                    buffer.append(contentsOf: chunk[0..<nl])
                    return buffer
                }
                buffer.append(contentsOf: chunk[0..<n])
            } else if n == 0 {
                return buffer.isEmpty ? nil : buffer
            } else {
                if errno == EINTR { continue }
                return nil
            }
        }
        return nil
    }

    private func sendResponse(fd: Int32, payload: [String: Any]) {
        guard JSONSerialization.isValidJSONObject(payload),
              var data = try? JSONSerialization.data(withJSONObject: payload, options: [])
        else {
            let fallback = Data("{\"id\":null,\"ok\":false,\"error\":{\"code\":\"encode_error\",\"message\":\"Could not encode response.\"}}\n".utf8)
            writeAll(fd: fd, data: fallback)
            return
        }
        data.append(0x0A)
        writeAll(fd: fd, data: data)
    }

    private func writeAll(fd: Int32, data: Data) {
        data.withUnsafeBytes { raw in
            guard let base = raw.baseAddress else { return }
            var sent = 0
            while sent < raw.count {
                let n = write(fd, base.advanced(by: sent), raw.count - sent)
                if n > 0 {
                    sent += n
                } else if n < 0 && errno == EINTR {
                    continue
                } else {
                    break
                }
            }
        }
    }
}
