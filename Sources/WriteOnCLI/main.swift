import Foundation
import Darwin

// writeon — read-and-review-only local CLI for Write On.
// Talks to Write On's local Unix-domain socket (newline-delimited JSON-RPC).
// Zero external dependencies. Never performs direct text edits or formatting.

enum CLIError: Error {
    case usage(String)
    case connection(String)
    case rpc(code: String, message: String, details: [String: Any])
}

struct SocketClient {
    let path: String
    /// The id every request carries. The app answers a repeated mutating request with the
    /// same id as it answered the first, without applying it again.
    var requestID: String = UUID().uuidString

    static func resolvePath(override: String?) -> String {
        if let override, !override.isEmpty { return override }
        if let env = ProcessInfo.processInfo.environment["WRITEON_SOCKET"], !env.isEmpty { return env }
        let support = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
            ?? URL(fileURLWithPath: NSHomeDirectory()).appendingPathComponent("Library/Application Support", isDirectory: true)
        return support
            .appendingPathComponent("Write_On", isDirectory: true)
            .appendingPathComponent("control.sock")
            .path
    }

    func call(method: String, params: [String: Any]) throws -> [String: Any] {
        var addr = sockaddr_un()
        addr.sun_family = sa_family_t(AF_UNIX)
        let maxPathLen = MemoryLayout.size(ofValue: addr.sun_path)
        let pathBytes = Array(path.utf8)
        guard pathBytes.count < maxPathLen else {
            throw CLIError.connection("Control socket path exceeds \(maxPathLen - 1) bytes: \(path)")
        }

        let fd = socket(AF_UNIX, SOCK_STREAM, 0)
        guard fd >= 0 else {
            throw CLIError.connection("Could not create Unix socket: \(String(cString: strerror(errno)))")
        }
        defer { close(fd) }

        var one: Int32 = 1
        _ = setsockopt(fd, SOL_SOCKET, SO_NOSIGPIPE, &one, socklen_t(MemoryLayout<Int32>.size))
        var tv = timeval(tv_sec: 15, tv_usec: 0)
        _ = setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &tv, socklen_t(MemoryLayout<timeval>.size))
        _ = setsockopt(fd, SOL_SOCKET, SO_SNDTIMEO, &tv, socklen_t(MemoryLayout<timeval>.size))

        withUnsafeMutableBytes(of: &addr.sun_path) { buf in
            buf.initializeMemory(as: UInt8.self, repeating: 0)
            for (i, byte) in pathBytes.enumerated() {
                buf[i] = byte
            }
        }

        let addrLen = socklen_t(MemoryLayout<sa_family_t>.size + pathBytes.count + 1)
        let connected = withUnsafePointer(to: &addr) { ptr in
            ptr.withMemoryRebound(to: sockaddr.self, capacity: 1) { sockPtr in
                connect(fd, sockPtr, addrLen)
            }
        }
        guard connected == 0 else {
            let err = errno
            if err == ENOENT || err == ECONNREFUSED {
                throw CLIError.connection(
                    "Write On is not running or its control socket is unavailable at \(path). Launch Write On and try again."
                )
            }
            throw CLIError.connection("Failed to connect to Write On at \(path): \(String(cString: strerror(err)))")
        }

        let request: [String: Any] = [
            "id": requestID,
            "method": method,
            "params": params,
        ]
        var payload = try JSONSerialization.data(withJSONObject: request, options: [])
        payload.append(0x0A)

        try payload.withUnsafeBytes { raw in
            guard let base = raw.baseAddress else { return }
            var sent = 0
            while sent < raw.count {
                let n = write(fd, base.advanced(by: sent), raw.count - sent)
                if n > 0 {
                    sent += n
                } else if n < 0 && errno == EINTR {
                    continue
                } else {
                    throw CLIError.connection("Write failed: \(String(cString: strerror(errno)))")
                }
            }
        }

        var responseData = Data()
        var chunk = [UInt8](repeating: 0, count: 4096)
        while true {
            let n = read(fd, &chunk, chunk.count)
            if n > 0 {
                if let nl = chunk[0..<n].firstIndex(of: 0x0A) {
                    responseData.append(contentsOf: chunk[0..<nl])
                    break
                }
                responseData.append(contentsOf: chunk[0..<n])
            } else if n == 0 {
                break
            } else if errno == EINTR {
                continue
            } else {
                throw CLIError.connection("Timed out or failed reading reply from Write On: \(String(cString: strerror(errno)))")
            }
        }

        guard !responseData.isEmpty,
              let parsed = try? JSONSerialization.jsonObject(with: responseData, options: []) as? [String: Any]
        else {
            throw CLIError.connection("Received an invalid response from Write On.")
        }

        if let ok = parsed["ok"] as? Bool, ok {
            return parsed["result"] as? [String: Any] ?? [:]
        }

        let errObj = parsed["error"] as? [String: Any] ?? [:]
        let code = errObj["code"] as? String ?? "error"
        let message = errObj["message"] as? String ?? "Request failed."
        var details = errObj
        details.removeValue(forKey: "code")
        details.removeValue(forKey: "message")
        throw CLIError.rpc(code: code, message: message, details: details)
    }
}

// MARK: - Formatting helpers

func printJSON(_ object: Any, toStderr: Bool = false) {
    let options: JSONSerialization.WritingOptions = [.prettyPrinted, .sortedKeys]
    guard let data = try? JSONSerialization.data(withJSONObject: object, options: options),
          let text = String(data: data, encoding: .utf8)
    else { return }
    let out = text + "\n"
    if toStderr {
        FileHandle.standardError.write(Data(out.utf8))
    } else {
        FileHandle.standardOutput.write(Data(out.utf8))
    }
}

func printStderr(_ message: String) {
    FileHandle.standardError.write(Data((message + "\n").utf8))
}

func printStdout(_ message: String) {
    FileHandle.standardOutput.write(Data((message + "\n").utf8))
}

func clip(_ text: String, max: Int = 44) -> String {
    let flat = text.replacingOccurrences(of: "\n", with: " ").trimmingCharacters(in: .whitespacesAndNewlines)
    if flat.count <= max { return flat }
    return String(flat.prefix(max - 1)) + "…"
}

// MARK: - Usage & Help

let mainHelp = """
writeon — read-and-review CLI for Write On

Write On exposes strictly read-only document inspection and review annotations
over its local Unix socket. Direct text editing is intentionally disallowed.

Usage:
  writeon [--socket <path>] [--request-id <id>] <command> [options]

Commands:
  windows [--json]
      List open Write On document windows.

  read [--window <id>] [--format json|markdown|text] [--json]
      Read the frontmost (or specified) document and its indexed blocks.

  review list [--window <id>] [--status open|all] [--json]
      List review comments and suggestions.

  review comment [--window <id>] (--general | --block <n> | --quote <text> [--block <n>] [--occurrence <n>])
                 --body <text> [--author <name>] [--json]
      Add a document-level, paragraph, or inline review comment.

  review suggest [--window <id>] (--block <n> | --quote <text> [--block <n>] [--occurrence <n>])
                 --replace <text> [--body <text>] [--author <name>] [--json]
      Add an in-place replacement suggestion (applied by the writer in Write On).

  review batch [--window <id>] [--json]
      Read a JSON array of comment/suggestion objects from stdin and add them atomically.

  review focus <id> [--window <id>] [--json]
      Open the Review sidebar, scroll to a note, and pulse its highlight.

  review resolve <id> [--window <id>] [--json]
      Mark a comment or suggestion as resolved.

  review delete <id> [--window <id>] [--json]
      Delete a review item by ID.

  review clear [--resolved] [--window <id>] [--json]
      Clear all review items (or only resolved/applied ones with --resolved).

  review open [--window <id>] [--json]
  review close [--window <id>] [--json]
      Open or close the Review sidebar.

Global options:
  --socket <path>   Override control socket path (default: $WRITEON_SOCKET or
                    ~/Library/Application Support/Write_On/control.sock)
  --request-id <id> Idempotency key for the request (default: a new UUID). Retrying a
                    review change with the same id returns the first answer and does
                    not apply it again.
  --window <id>     Target window ID from `writeon windows` (default: frontmost)
  --json            Emit JSON output
  -h, --help        Show this help

Examples:
  writeon windows --json
  writeon read --format json
  writeon review comment --general --body "Strong opening; tighten section 2." --author "Claude"
  writeon review comment --block 2 --body "Consider splitting this paragraph."
  writeon review suggest --quote "very good" --replace "sharp" --body "Stronger adjective"
  echo '[{"general":true,"body":"Ready for a final pass."}]' | writeon review batch --json
"""

// MARK: - Argument parser

struct ParsedFlags {
    var values: [String: String] = [:]
    var bools: Set<String> = []
    var positionals: [String] = []
}

func parseFlags(_ args: [String], valueFlags: Set<String>, boolFlags: Set<String>) throws -> ParsedFlags {
    var result = ParsedFlags()
    var i = 0
    while i < args.count {
        let arg = args[i]
        if arg == "--" {
            result.positionals.append(contentsOf: args[(i + 1)...])
            break
        }
        if arg == "-h" || arg == "--help" {
            result.bools.insert("help")
            i += 1
            continue
        }
        if arg.hasPrefix("--") {
            let stripped = String(arg.dropFirst(2))
            if let eq = stripped.firstIndex(of: "=") {
                let name = String(stripped[..<eq])
                let val = String(stripped[stripped.index(after: eq)...])
                guard valueFlags.contains(name) else {
                    throw CLIError.usage("Unknown option: --\(name)")
                }
                result.values[name] = val
                i += 1
                continue
            }
            if boolFlags.contains(stripped) {
                result.bools.insert(stripped)
                i += 1
                continue
            }
            if valueFlags.contains(stripped) {
                guard i + 1 < args.count else {
                    throw CLIError.usage("Option --\(stripped) requires a value.")
                }
                result.values[stripped] = args[i + 1]
                i += 2
                continue
            }
            throw CLIError.usage("Unknown option: \(arg)")
        }
        if arg.hasPrefix("-") && arg.count > 1 {
            throw CLIError.usage("Unknown option: \(arg)")
        }
        result.positionals.append(arg)
        i += 1
    }
    return result
}

func parseIntFlag(_ value: String?, name: String) throws -> Int? {
    guard let value else { return nil }
    guard let parsed = Int(value) else {
        throw CLIError.usage("Option --\(name) expects an integer, got \"\(value)\".")
    }
    return parsed
}

// MARK: - Command execution

func extractLeadingGlobalFlags(_ rawArgs: [String]) throws -> (socket: String?, requestID: String?, json: Bool, rest: [String]) {
    var socket: String?
    var requestID: String?
    var json = false
    var rest: [String] = []
    var i = 0
    while i < rawArgs.count {
        let arg = rawArgs[i]
        if arg == "--socket" {
            guard i + 1 < rawArgs.count else { throw CLIError.usage("Option --socket requires a path.") }
            socket = rawArgs[i + 1]
            i += 2
        } else if arg.hasPrefix("--socket=") {
            socket = String(arg.dropFirst("--socket=".count))
            i += 1
        } else if arg == "--request-id" {
            guard i + 1 < rawArgs.count, !rawArgs[i + 1].isEmpty else { throw CLIError.usage("Option --request-id requires an id.") }
            requestID = rawArgs[i + 1]
            i += 2
        } else if arg.hasPrefix("--request-id=") {
            let value = String(arg.dropFirst("--request-id=".count))
            guard !value.isEmpty else { throw CLIError.usage("Option --request-id requires an id.") }
            requestID = value
            i += 1
        } else {
            if arg == "--json" { json = true }
            rest.append(arg)
            i += 1
        }
    }
    return (socket, requestID, json, rest)
}

func run() throws {
    let rawArgs = Array(CommandLine.arguments.dropFirst())
    if rawArgs.isEmpty || rawArgs.contains("-h") || rawArgs.contains("--help") {
        printStdout(mainHelp)
        return
    }

    let leading = try extractLeadingGlobalFlags(rawArgs)
    guard let command = leading.rest.first else {
        printStdout(mainHelp)
        return
    }
    let tail = Array(leading.rest.dropFirst())
    var client = SocketClient(path: SocketClient.resolvePath(override: leading.socket))
    if let id = leading.requestID { client.requestID = id }

    switch command {
    case "windows":
        let flags = try parseFlags(tail, valueFlags: [], boolFlags: ["json"])
        if !flags.positionals.isEmpty {
            throw CLIError.usage("Unexpected argument for `windows`: \(flags.positionals[0])")
        }
        let result = try client.call(method: "windows", params: [:])
        if flags.bools.contains("json") {
            printJSON(result)
        } else {
            let windows = result["windows"] as? [[String: Any]] ?? []
            if windows.isEmpty {
                printStdout("No open Write On windows.")
            } else {
                for win in windows {
                    let id = win["id"] as? String ?? "?"
                    let title = win["title"] as? String ?? "Untitled"
                    let front = (win["front"] as? Bool == true) ? "*" : " "
                    let words = win["words"] as? Int ?? 0
                    let reviewCount = win["reviewCount"] as? Int ?? 0
                    let path = win["path"] as? String
                    let reviewLabel = reviewCount == 1 ? "1 review" : "\(reviewCount) reviews"
                    let pathSuffix = path.map { "  (\($0))" } ?? ""
                    printStdout("\(front) \(id)  \(title)  [\(words) words, \(reviewLabel)]\(pathSuffix)")
                }
            }
        }

    case "read":
        let flags = try parseFlags(tail, valueFlags: ["window", "format"], boolFlags: ["json"])
        if !flags.positionals.isEmpty {
            throw CLIError.usage("Unexpected argument for `read`: \(flags.positionals[0])")
        }
        let format = flags.bools.contains("json") ? "json" : (flags.values["format"] ?? "markdown")
        guard ["json", "markdown", "text"].contains(format) else {
            throw CLIError.usage("Invalid --format \"\(format)\". Expected json, markdown, or text.")
        }
        var params: [String: Any] = [:]
        if let w = flags.values["window"] { params["window"] = w }
        let result = try client.call(method: "doc.read", params: params)
        if format == "json" {
            printJSON(result)
        } else if format == "text" {
            printStdout(result["text"] as? String ?? "")
        } else {
            printStdout(result["markdown"] as? String ?? "")
        }

    case "review":
        guard let sub = tail.first else {
            throw CLIError.usage("Missing review subcommand. Try: list, comment, suggest, batch, focus, resolve, delete, clear, open, close.")
        }
        let subTail = Array(tail.dropFirst())
        try runReview(sub: sub, args: subTail, client: client)

    default:
        throw CLIError.usage(
            "Unknown command \"\(command)\". Write On's CLI only supports `windows`, `read`, and `review` (direct editing is not allowed). Run `writeon --help`."
        )
    }
}

func runReview(sub: String, args: [String], client: SocketClient) throws {
    switch sub {
    case "list":
        let flags = try parseFlags(args, valueFlags: ["window", "status"], boolFlags: ["json"])
        if !flags.positionals.isEmpty {
            throw CLIError.usage("Unexpected argument for `review list`: \(flags.positionals[0])")
        }
        let status = flags.values["status"] ?? "all"
        guard status == "open" || status == "all" else {
            throw CLIError.usage("Invalid --status \"\(status)\". Expected open or all.")
        }
        var params: [String: Any] = ["status": status]
        if let w = flags.values["window"] { params["window"] = w }
        let result = try client.call(method: "review.list", params: params)
        if flags.bools.contains("json") {
            printJSON(result)
        } else {
            let reviews = result["reviews"] as? [[String: Any]] ?? []
            if reviews.isEmpty {
                printStdout("No review items.")
            } else {
                for item in reviews {
                    let id = item["id"] as? String ?? "?"
                    let kind = item["kind"] as? String ?? "comment"
                    let status = item["status"] as? String ?? "open"
                    let body = item["body"] as? String ?? ""
                    let author = (item["author"] as? String).map { " (\($0))" } ?? ""
                    var loc = "doc"
                    if let anchor = item["anchor"] as? [String: Any], let block = anchor["block"] as? Int {
                        let detached = (anchor["detached"] as? Bool == true) ? " [detached]" : ""
                        let quote = (anchor["quote"] as? String).map { " \"\(clip($0, max: 28))\"" } ?? ""
                        loc = "block \(block)\(quote)\(detached)"
                    }
                    let extra: String
                    if kind == "suggestion", let suggestion = item["suggestion"] as? String {
                        extra = " -> \"\(clip(suggestion, max: 28))\""
                    } else {
                        extra = ""
                    }
                    let bodyText = body.isEmpty ? "" : " — \(clip(body, max: 60))"
                    printStdout("\(id)  [\(status)/\(kind)]  \(loc)\(extra)\(author)\(bodyText)")
                }
            }
        }

    case "comment":
        let flags = try parseFlags(
            args,
            valueFlags: ["window", "block", "quote", "occurrence", "body", "author"],
            boolFlags: ["general", "json"]
        )
        if !flags.positionals.isEmpty {
            throw CLIError.usage("Unexpected positional argument for `review comment`: \(flags.positionals[0])")
        }
        guard let body = flags.values["body"], !body.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            throw CLIError.usage("`review comment` requires --body <text>.")
        }
        let isGeneral = flags.bools.contains("general")
        let block = try parseIntFlag(flags.values["block"], name: "block")
        let occurrence = try parseIntFlag(flags.values["occurrence"], name: "occurrence")
        let quote = flags.values["quote"]
        if isGeneral && (block != nil || quote != nil || occurrence != nil) {
            throw CLIError.usage("Cannot combine --general with --block, --quote, or --occurrence.")
        }
        if !isGeneral && block == nil && quote == nil {
            throw CLIError.usage("`review comment` requires --general, --block <n>, or --quote <text>.")
        }

        var params: [String: Any] = ["body": body, "general": isGeneral]
        if let w = flags.values["window"] { params["window"] = w }
        if let block { params["block"] = block }
        if let quote { params["quote"] = quote }
        if let occurrence { params["occurrence"] = occurrence }
        if let author = flags.values["author"] { params["author"] = author }

        let result = try client.call(method: "review.comment", params: params)
        if flags.bools.contains("json") {
            printJSON(result)
        } else {
            let review = result["review"] as? [String: Any] ?? [:]
            let id = review["id"] as? String ?? "?"
            let scope = review["scope"] as? String ?? "comment"
            printStdout("Added \(scope) comment \(id)")
        }

    case "suggest":
        let flags = try parseFlags(
            args,
            valueFlags: ["window", "block", "quote", "occurrence", "replace", "body", "author"],
            boolFlags: ["json"]
        )
        if !flags.positionals.isEmpty {
            throw CLIError.usage("Unexpected positional argument for `review suggest`: \(flags.positionals[0])")
        }
        guard let replace = flags.values["replace"] else {
            throw CLIError.usage("`review suggest` requires --replace <text>.")
        }
        let block = try parseIntFlag(flags.values["block"], name: "block")
        let occurrence = try parseIntFlag(flags.values["occurrence"], name: "occurrence")
        let quote = flags.values["quote"]
        if block == nil && quote == nil {
            throw CLIError.usage("`review suggest` requires --block <n> or --quote <text>.")
        }

        var params: [String: Any] = ["replace": replace]
        if let w = flags.values["window"] { params["window"] = w }
        if let block { params["block"] = block }
        if let quote { params["quote"] = quote }
        if let occurrence { params["occurrence"] = occurrence }
        if let body = flags.values["body"] { params["body"] = body }
        if let author = flags.values["author"] { params["author"] = author }

        let result = try client.call(method: "review.suggest", params: params)
        if flags.bools.contains("json") {
            printJSON(result)
        } else {
            let review = result["review"] as? [String: Any] ?? [:]
            let id = review["id"] as? String ?? "?"
            printStdout("Added suggestion \(id)")
        }

    case "batch":
        let flags = try parseFlags(args, valueFlags: ["window"], boolFlags: ["json"])
        if !flags.positionals.isEmpty {
            throw CLIError.usage("Unexpected positional argument for `review batch`: \(flags.positionals[0])")
        }
        let stdinData = FileHandle.standardInput.readDataToEndOfFile()
        guard !stdinData.isEmpty else {
            throw CLIError.usage("`review batch` expects a JSON array of review items on stdin.")
        }
        let parsed: Any
        do {
            parsed = try JSONSerialization.jsonObject(with: stdinData, options: [])
        } catch {
            throw CLIError.usage("Invalid JSON on stdin for `review batch`: \(error.localizedDescription)")
        }
        guard let items = parsed as? [Any] else {
            throw CLIError.usage("`review batch` expects a JSON array on stdin.")
        }
        var params: [String: Any] = ["items": items]
        if let w = flags.values["window"] { params["window"] = w }
        let result = try client.call(method: "review.batch", params: params)
        if flags.bools.contains("json") {
            printJSON(result)
        } else {
            let count = result["count"] as? Int ?? 0
            printStdout("Added \(count) review item\(count == 1 ? "" : "s")")
        }

    case "focus", "resolve", "delete":
        let flags = try parseFlags(args, valueFlags: ["window"], boolFlags: ["json"])
        guard flags.positionals.count == 1 else {
            throw CLIError.usage("`review \(sub)` requires exactly one review ID.")
        }
        var params: [String: Any] = ["id": flags.positionals[0]]
        if let w = flags.values["window"] { params["window"] = w }
        let result = try client.call(method: "review.\(sub)", params: params)
        if flags.bools.contains("json") {
            printJSON(result)
        } else {
            let verb = sub == "focus" ? "Focused" : sub == "resolve" ? "Resolved" : "Deleted"
            printStdout("\(verb) \(flags.positionals[0])")
        }

    case "clear":
        let flags = try parseFlags(args, valueFlags: ["window"], boolFlags: ["resolved", "json"])
        if !flags.positionals.isEmpty {
            throw CLIError.usage("Unexpected argument for `review clear`: \(flags.positionals[0])")
        }
        var params: [String: Any] = ["resolvedOnly": flags.bools.contains("resolved")]
        if let w = flags.values["window"] { params["window"] = w }
        let result = try client.call(method: "review.clear", params: params)
        if flags.bools.contains("json") {
            printJSON(result)
        } else {
            let removed = result["removed"] as? Int ?? 0
            printStdout("Cleared \(removed) review item\(removed == 1 ? "" : "s")")
        }

    case "open", "close":
        let flags = try parseFlags(args, valueFlags: ["window"], boolFlags: ["json"])
        if !flags.positionals.isEmpty {
            throw CLIError.usage("Unexpected argument for `review \(sub)`: \(flags.positionals[0])")
        }
        var params: [String: Any] = [:]
        if let w = flags.values["window"] { params["window"] = w }
        let result = try client.call(method: "review.\(sub)", params: params)
        if flags.bools.contains("json") {
            printJSON(result)
        } else {
            printStdout(sub == "open" ? "Review sidebar opened." : "Review sidebar closed.")
        }

    default:
        throw CLIError.usage(
            "Unknown review subcommand \"\(sub)\". Expected list, comment, suggest, batch, focus, resolve, delete, clear, open, or close."
        )
    }
}

let wantsJSON: Bool = {
    let args = CommandLine.arguments
    if args.contains("--json") || args.contains("--format=json") { return true }
    if let i = args.firstIndex(of: "--format"), i + 1 < args.count, args[i + 1] == "json" { return true }
    return false
}()

do {
    try run()
    exit(0)
} catch CLIError.usage(let message) {
    if wantsJSON {
        printJSON(["ok": false, "error": ["code": "usage", "message": message]], toStderr: true)
    } else {
        printStderr("error: \(message)")
    }
    exit(2)
} catch CLIError.connection(let message) {
    if wantsJSON {
        printJSON(["ok": false, "error": ["code": "connection_failed", "message": message]], toStderr: true)
    } else {
        printStderr("error: \(message)")
    }
    exit(1)
} catch CLIError.rpc(let code, let message, let details) {
    if wantsJSON {
        var err = details
        err["code"] = code
        err["message"] = message
        printJSON(["ok": false, "error": err], toStderr: true)
    } else {
        printStderr("error [\(code)]: \(message)")
        if let matches = details["matches"] as? [[String: Any]], !matches.isEmpty {
            for m in matches {
                let occ = m["occurrence"] as? Int ?? 0
                let block = m["block"] as? Int ?? 0
                let preview = m["preview"] as? String ?? ""
                printStderr("  [\(occ)] block \(block): \(preview)")
            }
        }
    }
    exit(1)
} catch {
    if wantsJSON {
        printJSON(["ok": false, "error": ["code": "unexpected", "message": error.localizedDescription]], toStderr: true)
    } else {
        printStderr("error: \(error.localizedDescription)")
    }
    exit(1)
}
