import AppKit

/// The person's own keys: a file they edit by hand, `keybindings.json`, in the app's place
/// in Application Support (`~/Library/Application Support/Write_On/keybindings.json`).
///
/// The shell only keeps the file. The page reads its text, works out which key asks for
/// which command (web/src/keys), and says what the menu bar is to show and what in the file
/// it could not use. docs/keybindings.md describes the whole of it.
final class KeyBindings {
    static let fileName = "keybindings.json"

    let fileURL: URL
    /// The key each command shows in the menu bar, as the page wrote it ("Cmd+Shift+S"); "" for none.
    private(set) var menu: [String: String] = [:]
    /// What in the file could not be used, as sentences.
    private(set) var problems: [String] = []
    /// A file to start from, with every default in it. The page writes it, since it knows them.
    private var template: String?
    /// The file's text as the page was last given it.
    private var handed: String?
    private var reported: [String] = []

    /// - Parameter directory: where a scripted run keeps the file. Left out, it is in the
    ///   app's place in Application Support, beside the drafts.
    init(directory: URL? = nil) {
        if let directory {
            fileURL = directory.appendingPathComponent(Self.fileName)
        } else {
            let support = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
                ?? URL(fileURLWithPath: NSHomeDirectory()).appendingPathComponent("Library/Application Support", isDirectory: true)
            fileURL = support.appendingPathComponent("Write_On", isDirectory: true).appendingPathComponent(Self.fileName)
        }
    }

    private var onDisk: String? { try? String(contentsOf: fileURL, encoding: .utf8) }

    /// The file's text for the page; nil if there is no file.
    func read() -> String? {
        handed = onDisk
        return handed
    }

    /// Whether the file is no longer what the page was given.
    var hasChanged: Bool { onDisk != handed }

    /// Takes what a page made of the file. Returns the problems that have not been told yet, if any.
    func resolved(_ params: [String: Any]) -> [String] {
        menu = (params["menu"] as? [String: Any] ?? [:]).compactMapValues { $0 as? String }
        problems = params["problems"] as? [String] ?? []
        template = params["template"] as? String ?? template
        guard problems != reported else { return [] }
        reported = problems
        return problems
    }

    /// Makes the file if there is none: every command with its default keys, commented out.
    func make() throws {
        guard !FileManager.default.fileExists(atPath: fileURL.path) else { return }
        try FileManager.default.createDirectory(at: fileURL.deletingLastPathComponent(), withIntermediateDirectories: true)
        try Data((template ?? "{\n  \"keys\": {\n  }\n}\n").utf8).write(to: fileURL, options: .atomic)
    }

    private static let named: [String: String] = {
        var keys = [
            "Return": "\r", "Escape": "\u{1b}", "Tab": "\t", "Space": " ", "Backspace": "\u{08}", "Delete": "\u{f728}",
            "Up": "\u{f700}", "Down": "\u{f701}", "Left": "\u{f702}", "Right": "\u{f703}",
            "Home": "\u{f729}", "End": "\u{f72b}", "PageUp": "\u{f72c}", "PageDown": "\u{f72d}",
        ]
        for n in 1...12 { keys["F\(n)"] = String(UnicodeScalar(UInt32(0xf703 + n))!) }
        return keys
    }()

    /// A key as a menu item takes it. Nil for one the menu bar cannot have: several presses
    /// in a row, or a plain character, which would be taken from the typing.
    static func equivalent(_ keys: String) -> (key: String, modifiers: NSEvent.ModifierFlags)? {
        guard !keys.isEmpty, !keys.contains(" ") else { return nil }
        var parts = keys == "+" || keys.hasSuffix("++") ? keys.dropLast().split(separator: "+").map(String.init) + ["+"] : keys.split(separator: "+").map(String.init)
        guard let last = parts.popLast() else { return nil }
        var modifiers: NSEvent.ModifierFlags = []
        for part in parts {
            switch part {
            case "Ctrl": modifiers.insert(.control)
            case "Cmd": modifiers.insert(.command)
            case "Alt": modifiers.insert(.option)
            case "Shift": modifiers.insert(.shift)
            default: return nil
            }
        }
        let function = last.count > 1 && last.hasPrefix("F")
        guard !modifiers.isDisjoint(with: [.control, .command, .option]) || function else { return nil }
        if let key = named[last] { return (key, modifiers) }
        return last.count == 1 ? (last.lowercased(), modifiers) : nil
    }
}
