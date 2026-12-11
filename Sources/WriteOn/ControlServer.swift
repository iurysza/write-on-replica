import Foundation
import Darwin

/// Local Unix-domain socket server (`AF_UNIX`, `SOCK_STREAM`, newline-delimited JSON-RPC)
/// exposing strictly read-only document inspection and review management to the `writeon` CLI.
///
/// Never exposes direct text-editing or formatting mutations.
/// Why the control server could not start.
enum ControlServerError: LocalizedError, Equatable {
    /// Another live Write On holds the socket's lock; its socket is left as it is.
    case alreadyRunning(String)
    case pathTooLong(String, Int)
    case posix(String, Int32)

    var errorDescription: String? {
        switch self {
        case .alreadyRunning(let path): return "Another Write On is already listening at \(path)."
        case .pathTooLong(let path, let most): return "Control socket path exceeds \(most) bytes: \(path)"
        case .posix(let call, let err): return "\(call) failed: \(String(cString: strerror(err)))"
        }
    }
}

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
    /// The advisory lock that says which instance owns `socketPath` (Finding 19 / B6).
    var lockPath: String { socketPath + ".lock" }
    private let handler: Handler
    private let ioQueue = DispatchQueue(label: "dev.iurysouza.writeon.control", qos: .userInitiated, attributes: .concurrent)
    private let acceptQueue = DispatchQueue(label: "dev.iurysouza.writeon.control.accept", qos: .userInitiated)

    /// The server's lifecycle. Only `listening` holds the lock, so only it may unlink the socket.
    private enum State {
        case stopped
        case listening(serverFD: Int32, lockFD: Int32, source: DispatchSourceRead)
    }
    private var state: State = .stopped
    /// Guards `state`, `dedup` and `waiters`.
    private let lock = NSLock()
    /// Mutating requests by id, so a retry replays the first answer (Finding 23 / B13).
    private var dedup = RequestDeduplicator<[String: Any]>()
    /// Connections waiting on the answer of a duplicate request still in flight.
    private var waiters: [String: [(Int32, Any)]] = [:]

    private static let maxRequestBytes = 4 * 1024 * 1024

    init(socketPath: String = ControlServer.defaultSocketPath, handler: @escaping Handler) {
        self.socketPath = socketPath
        self.handler = handler
    }

    deinit {
        stop()
    }

    var isListening: Bool {
        lock.lock()
        defer { lock.unlock() }
        if case .listening = state { return true }
        return false
    }

    func start() throws {
        guard !isListening else { return }

        let parent = URL(fileURLWithPath: socketPath).deletingLastPathComponent()
        try FileManager.default.createDirectory(at: parent, withIntermediateDirectories: true)

        var addr = sockaddr_un()
        addr.sun_family = sa_family_t(AF_UNIX)
        let maxPathLen = MemoryLayout.size(ofValue: addr.sun_path)
        let pathBytes = Array(socketPath.utf8)
        guard pathBytes.count < maxPathLen else {
            throw ControlServerError.pathTooLong(socketPath, maxPathLen - 1)
        }

        // Own the socket path first. Another instance holding the lock keeps its socket.
        let lockFD = try Self.acquireLock(at: lockPath, socketPath: socketPath)

        // Holding the lock: a socket file left here is stale, from an earlier crash.
        unlink(socketPath)

        let fd = socket(AF_UNIX, SOCK_STREAM, 0)
        guard fd >= 0 else {
            let err = errno
            close(lockFD)
            throw ControlServerError.posix("socket", err)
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
            close(lockFD)
            throw ControlServerError.posix("bind", err)
        }

        // Restrict socket permissions to the current user only (0600).
        _ = chmod(socketPath, mode_t(0o600))

        guard listen(fd, 16) == 0 else {
            let err = errno
            close(fd)
            unlink(socketPath)
            close(lockFD)
            throw ControlServerError.posix("listen", err)
        }

        let source = DispatchSource.makeReadSource(fileDescriptor: fd, queue: acceptQueue)
        source.setEventHandler { [weak self] in
            self?.acceptPending(on: fd)
        }
        // The listening fd closes only once the source has let go of it.
        source.setCancelHandler { [fd] in
            close(fd)
        }
        lock.lock()
        state = .listening(serverFD: fd, lockFD: lockFD, source: source)
        lock.unlock()
        source.resume()
    }

    /// Stops listening. Only an instance that holds the lock removes the socket and the lock
    /// file; one that never started (or failed to) leaves another instance's socket alone.
    func stop() {
        lock.lock()
        guard case .listening(_, let lockFD, let source) = state else {
            lock.unlock()
            return
        }
        state = .stopped
        lock.unlock()
        source.cancel()
        unlink(socketPath)
        unlink(lockPath)
        close(lockFD)
    }

    /// Opens `<socket>.lock` and takes an exclusive, non-blocking advisory lock on it. Throws
    /// `alreadyRunning` if another live instance holds it. The lock is retaken if the file was
    /// replaced while it was being taken (the previous owner unlinks it on stop).
    private static func acquireLock(at path: String, socketPath: String) throws -> Int32 {
        for _ in 0..<5 {
            let fd = open(path, O_CREAT | O_RDWR | O_CLOEXEC, mode_t(0o600))
            guard fd >= 0 else { throw ControlServerError.posix("open lock", errno) }
            if flock(fd, LOCK_EX | LOCK_NB) != 0 {
                let err = errno
                close(fd)
                if err == EWOULDBLOCK || err == EAGAIN { throw ControlServerError.alreadyRunning(socketPath) }
                throw ControlServerError.posix("flock", err)
            }
            var held = stat()
            var named = stat()
            if fstat(fd, &held) == 0, stat(path, &named) == 0, held.st_ino == named.st_ino, held.st_dev == named.st_dev {
                return fd
            }
            close(fd)
        }
        throw ControlServerError.alreadyRunning(socketPath)
    }

    private func acceptPending(on listenFD: Int32) {
        while true {
            var clientAddr = sockaddr_un()
            var clientLen = socklen_t(MemoryLayout<sockaddr_un>.size)
            let clientFD = withUnsafeMutablePointer(to: &clientAddr) { ptr in
                ptr.withMemoryRebound(to: sockaddr.self, capacity: 1) { sockPtr in
                    accept(listenFD, sockPtr, &clientLen)
                }
            }
            if clientFD < 0 {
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
                guard let self else {
                    close(clientFD)
                    return
                }
                self.serveClient(fd: clientFD)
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

        // A mutating request seen before is answered as it was, not run again (B13).
        let dedupID = Self.requestKey(reqID)
        if let dedupID, RequestDeduplicator<[String: Any]>.dedups(method) {
            lock.lock()
            let decision = dedup.begin(method: method, id: dedupID)
            if case .waitInFlight = decision {
                waiters[Self.waitKey(method, dedupID), default: []].append((fd, reqID))
                lock.unlock()
                return
            }
            lock.unlock()
            if case .replay(let body) = decision {
                sendResponse(fd: fd, payload: body.merging(["id": reqID]) { _, new in new })
                close(fd)
                return
            }
        }

        DispatchQueue.main.async { [weak self] in
            guard let self else {
                close(fd)
                return
            }
            self.handler(method, params) { result in
                let body: [String: Any]
                var cacheable = true
                switch result {
                case .success(let data):
                    body = ["ok": true, "result": data]
                case .failure(let error):
                    body = ["ok": false, "error": error.toJSON()]
                    cacheable = !RequestDeduplicator<[String: Any]>.transientCodes.contains(error.code)
                }
                var waiting: [(Int32, Any)] = []
                if let dedupID, RequestDeduplicator<[String: Any]>.dedups(method) {
                    self.lock.lock()
                    self.dedup.complete(method: method, id: dedupID, payload: body, cacheable: cacheable)
                    waiting = self.waiters.removeValue(forKey: Self.waitKey(method, dedupID)) ?? []
                    self.lock.unlock()
                }
                self.ioQueue.async {
                    for (client, id) in [(fd, reqID)] + waiting {
                        self.sendResponse(fd: client, payload: body.merging(["id": id]) { _, new in new })
                        close(client)
                    }
                }
            }
        }
    }

    /// The request id as a dedup key: a string, or a number written out. Nil for none.
    private static func requestKey(_ id: Any) -> String? {
        if let text = id as? String, !text.isEmpty { return text }
        if let number = id as? NSNumber { return number.stringValue }
        return nil
    }

    private static func waitKey(_ method: String, _ id: String) -> String { "\(method)\u{1f}\(id)" }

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
