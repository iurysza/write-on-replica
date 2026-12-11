import AppKit

/// One command row in Settings ▸ Shortcuts, sent from the page's runtime catalog (defaults.js
/// and the active keymap) so Swift never keeps a copy of the command list.
struct KeyBindingEntry: Equatable {
    let mode: String
    let group: String
    let command: String
    let label: String
    let defaults: [String]
    var keys: [String]
    var custom: Bool
    var inFile: Bool
    var problem: String?
    let native: Bool
    let yields: Bool

    init(
        mode: String, group: String, command: String, label: String,
        defaults: [String], keys: [String], custom: Bool, inFile: Bool = false, problem: String? = nil,
        native: Bool, yields: Bool
    ) {
        self.mode = mode
        self.group = group
        self.command = command
        self.label = label
        self.defaults = defaults
        self.keys = keys
        self.custom = custom
        self.inFile = inFile
        self.problem = problem
        self.native = native
        self.yields = yields
    }

    init?(from dict: [String: Any]) {
        guard let mode = dict["mode"] as? String,
              let group = dict["group"] as? String,
              let command = dict["command"] as? String,
              let label = dict["label"] as? String
        else { return nil }
        self.mode = mode
        self.group = group
        self.command = command
        self.label = label
        self.defaults = dict["defaults"] as? [String] ?? []
        self.keys = dict["keys"] as? [String] ?? []
        self.custom = dict["custom"] as? Bool ?? false
        self.inFile = dict["inFile"] as? Bool ?? self.custom
        self.problem = dict["problem"] as? String
        self.native = dict["native"] as? Bool ?? false
        self.yields = dict["yields"] as? Bool ?? false
    }
}

// KeyBindingConflict is in ShellServiceMachines.swift, beside the banner machine (M33).

/// Rules for Settings ▸ Shortcuts: reserved macOS / menu keys, commands that must keep a key,
/// conflict detection, canonical chord parsing, `NSEvent` -> chord conversion, and macOS
/// keycap display formatting.
enum KeyBindingsRules {
    static let globalMode = "global"

    /// Core app/window commands that can never end up without a shortcut.
    static let mustKeepKey: Set<String> = ["quit", "close", "settings", "minimize"]

    static let mustKeepShortLabels: [String: String] = [
        "quit": "Quit",
        "close": "Close",
        "settings": "Settings",
        "minimize": "Minimize",
    ]

    static func requiresKey(mode: String, command: String) -> Bool {
        mode == globalMode && mustKeepKey.contains(command)
    }

    /// Standard macOS app/window shortcuts owned by their own command only: refused on any
    /// other command or mode (no Replace offered).
    private static let commandOwnedReserved: [String: (command: String, owner: String, shortLabel: String)] = [
        "Cmd+Q": ("quit", "Write On ▸ Quit Write On", "Quit"),
        "Cmd+W": ("close", "File ▸ Close", "Close"),
        "Cmd+,": ("settings", "Write On ▸ Settings…", "Settings"),
        "Cmd+M": ("minimize", "Window ▸ Minimize", "Minimize"),
    ]

    /// Read-guard check mirroring `keymap.js`: returns a plain row message if any chord in
    /// `keys` is one of Cmd+Q, Cmd+W, Cmd+, or Cmd+M assigned to a command other than its owner.
    static func readGuardReservedReason(for keys: [String], mode: String, command: String) -> String? {
        for key in keys {
            for piece in key.split(separator: " ") {
                let chord = String(piece)
                if let owned = commandOwnedReserved[chord], !(mode == globalMode && command == owned.command) {
                    return "\(chord) is reserved for \(owned.shortLabel). Ignored in keybindings.json; default kept."
                }
            }
        }
        return nil
    }

    /// Read-guard message when a hand edit leaves Quit, Close, Settings or Minimize with no key.
    static func readGuardMustKeepReason(mode: String, command: String) -> String? {
        guard requiresKey(mode: mode, command: command) else { return nil }
        let name = mustKeepShortLabels[command] ?? command
        return "\(name) must keep a shortcut. Ignored in keybindings.json; default kept."
    }

    /// Whether macOS menus can display `key` (single press with Ctrl/Cmd/Alt, or a function key).
    static func canShowInMenu(_ key: String) -> Bool {
        guard !key.isEmpty, !key.contains(" ") else { return false }
        if hasHeavyModifier(key) || isFunctionKey(key) { return true }
        if key.hasPrefix("Shift+") {
            return isFunctionKey(String(key.dropFirst(6)))
        }
        return false
    }

    /// Keys owned by fixed menu items in MainMenu.swift or by macOS itself.
    private static let reserved: [String: String] = [
        "Cmd+X": "Edit ▸ Cut",
        "Cmd+C": "Edit ▸ Copy",
        "Cmd+V": "Edit ▸ Paste",
        "Cmd+A": "Edit ▸ Select All",
        "Cmd+H": "Write On ▸ Hide Write On",
        "Cmd+Alt+H": "Write On ▸ Hide Others",
        "Cmd+;": "Edit ▸ Spelling and Grammar",
        "Cmd+Shift+;": "Edit ▸ Spelling and Grammar",
        "Ctrl+Cmd+F": "View ▸ Enter Full Screen",
        "Cmd+Tab": "macOS (switch apps)",
        "Cmd+Shift+Tab": "macOS (switch apps)",
        "Cmd+Space": "macOS",
        "Cmd+`": "macOS (switch windows)",
        "Cmd+Shift+`": "macOS (switch windows)",
        "Cmd+Alt+Escape": "macOS (Force Quit)",
        "Ctrl+Cmd+Q": "macOS (lock screen)",
        "Cmd+Shift+/": "macOS (Help menu)",
        "Cmd+Shift+3": "macOS (screenshots)",
        "Cmd+Shift+4": "macOS (screenshots)",
        "Cmd+Shift+5": "macOS (screenshots)",
    ]

    private static let modifierOrder = ["Ctrl", "Cmd", "Alt", "Shift"]

    private static let keyCodeNames: [UInt16: String] = [
        36: "Return", 76: "Return",
        53: "Escape",
        48: "Tab",
        49: "Space",
        51: "Backspace",
        117: "Delete",
        126: "Up", 125: "Down", 123: "Left", 124: "Right",
        115: "Home", 119: "End", 116: "PageUp", 121: "PageDown",
        122: "F1", 120: "F2", 99: "F3", 118: "F4", 96: "F5", 97: "F6",
        98: "F7", 100: "F8", 101: "F9", 109: "F10", 103: "F11", 111: "F12",
    ]

    private static let keyCodePunctuation: [UInt16: String] = [
        18: "1", 19: "2", 20: "3", 21: "4", 22: "6", 23: "5", 24: "=", 25: "9", 26: "7", 27: "-", 28: "8", 29: "0",
        30: "]", 33: "[", 39: "'", 41: ";", 42: "\\", 43: ",", 44: "/", 47: ".", 50: "`",
        0: "A", 1: "S", 2: "D", 3: "F", 4: "H", 5: "G", 6: "Z", 7: "X", 8: "C", 9: "V", 11: "B", 12: "Q",
        13: "W", 14: "E", 15: "R", 16: "Y", 17: "T", 31: "O", 32: "U", 34: "I", 35: "P", 37: "L", 38: "J",
        40: "K", 45: "N", 46: "M",
    ]

    private static let shiftedUS: [Character: String] = [
        "!": "1", "@": "2", "#": "3", "$": "4", "%": "5", "^": "6", "&": "7", "*": "8", "(": "9", ")": "0",
        "_": "-", "+": "=", "{": "[", "}": "]", "|": "\\", ":": ";", "\"": "'", "<": ",", ">": ".", "?": "/", "~": "`",
    ]

    private static let displaySymbols: [String: String] = [
        "Return": "↩", "Escape": "⎋", "Tab": "⇥", "Space": "Space",
        "Backspace": "⌫", "Delete": "⌦",
        "Up": "↑", "Down": "↓", "Left": "←", "Right": "→",
        "Home": "↖", "End": "↘", "PageUp": "⇞", "PageDown": "⇟",
    ]

    private static let modifierAliases: [String: String] = [
        "ctrl": "Ctrl", "control": "Ctrl", "⌃": "Ctrl",
        "cmd": "Cmd", "command": "Cmd", "meta": "Cmd", "⌘": "Cmd",
        "alt": "Alt", "option": "Alt", "opt": "Alt", "⌥": "Alt",
        "shift": "Shift", "⇧": "Shift",
    ]

    private static let namedKeyAliases: [String: String] = {
        var map: [String: String] = [
            "return": "Return", "enter": "Return", "escape": "Escape", "esc": "Escape",
            "tab": "Tab", "space": "Space", "backspace": "Backspace", "delete": "Delete", "del": "Delete",
            "up": "Up", "down": "Down", "left": "Left", "right": "Right",
            "arrowup": "Up", "arrowdown": "Down", "arrowleft": "Left", "arrowright": "Right",
            "home": "Home", "end": "End", "pageup": "PageUp", "pagedown": "PageDown",
        ]
        for n in 1...12 { map["f\(n)"] = "F\(n)" }
        return map
    }()

    /// Canonical spelling of one chord, mirroring `parseChord` in `web/src/keys/chord.js`.
    /// Returns nil if `text` is not a valid chord.
    static func parseChord(_ text: String) -> String? {
        let written = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !written.isEmpty, written != "++" else { return nil }
        let plus = written == "+" || written.hasSuffix("++")
        let body: String
        if plus {
            let withoutLast = String(written.dropLast())
            body = withoutLast.hasSuffix("+") ? String(withoutLast.dropLast()) : withoutLast
        } else {
            body = written
        }
        let rawParts = body.split(separator: "+", omittingEmptySubsequences: false).map(String.init)
        var parts: [String]
        var key: String
        if plus {
            parts = body.isEmpty ? [] : rawParts
            key = "+"
        } else {
            guard rawParts.count >= 1 else { return nil }
            parts = Array(rawParts.dropLast())
            key = rawParts.last ?? ""
        }
        guard !key.isEmpty, !parts.contains(where: { $0.trimmingCharacters(in: .whitespaces).isEmpty }) else { return nil }
        var held = Set<String>()
        for part in parts {
            guard let name = modifierAliases[part.trimmingCharacters(in: .whitespaces).lowercased()] else { return nil }
            held.insert(name)
        }
        key = key.trimmingCharacters(in: .whitespaces)
        func spell(_ k: String) -> String {
            (modifierOrder.filter { held.contains($0) } + [k]).joined(separator: "+")
        }
        if key.count != 1 {
            guard let name = namedKeyAliases[key.lowercased()] else { return nil }
            return spell(name)
        }
        let heavy = held.contains("Ctrl") || held.contains("Cmd") || held.contains("Alt")
        if heavy {
            if let ch = key.first, let unshifted = shiftedUS[ch] {
                held.insert("Shift")
                key = unshifted
            }
            return spell(key.uppercased())
        }
        if held.contains("Shift") {
            guard key.lowercased() != key.uppercased() else { return nil }
            held.remove("Shift")
            key = key.uppercased()
        }
        return key
    }

    /// Canonical spelling of one chord or a space-separated sequence, mirroring `parseKeys`
    /// in `web/src/keys/chord.js`. Returns nil if any chord is invalid.
    static func parseKeys(_ text: String) -> String? {
        let written = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !written.isEmpty else { return nil }
        let pieces = written.split(whereSeparator: { $0.isWhitespace }).map(String.init)
        var canonical: [String] = []
        for piece in pieces {
            guard let parsed = parseChord(piece) else { return nil }
            canonical.append(parsed)
        }
        return canonical.joined(separator: " ")
    }

    private static func hasHeavyModifier(_ chord: String) -> Bool {
        chord.hasPrefix("Ctrl+") || chord.hasPrefix("Cmd+") || chord.hasPrefix("Alt+")
    }

    private static func isFunctionKey(_ chord: String) -> Bool {
        guard chord.hasPrefix("F"), let num = Int(chord.dropFirst()), (1...12).contains(num) else { return false }
        return chord == "F\(num)"
    }

    /// Why `chord` cannot be bound to `command` in `mode`, or nil if it is allowed.
    static func reservedReason(for chord: String, mode: String = globalMode, command: String? = nil, yields: Bool = false) -> String? {
        if let owner = reserved[chord] {
            return "\(chord) is reserved by \(owner)."
        }
        if let owned = commandOwnedReserved[chord] {
            if !(mode == globalMode && command == owned.command) {
                return "\(chord) is reserved by \(owned.owner)."
            }
        }
        let typingMode = mode == globalMode || mode == "insert"
        if typingMode && !hasHeavyModifier(chord) && !isFunctionKey(chord) {
            let isTab = chord == "Tab" || chord == "Shift+Tab"
            if !(yields && isTab) {
                return "\(chord) needs Control, Command, Option, or a function key."
            }
        }
        return nil
    }

    /// Commands in `mode` (other than `command`) that already hold `chord` or conflict as a prefix.
    static func findConflicts(chord: String, mode: String, command: String, in catalog: [KeyBindingEntry]) -> [KeyBindingConflict] {
        var found: [KeyBindingConflict] = []
        for entry in catalog where entry.mode == mode && entry.command != command {
            for existing in entry.keys {
                if existing == chord || existing.hasPrefix(chord + " ") || chord.hasPrefix(existing + " ") {
                    found.append(KeyBindingConflict(command: entry.command, label: entry.label, key: existing))
                }
            }
        }
        return found
    }

    /// Canonical Write On chord spelling from a keyDown `NSEvent`, matching `chordOf` in
    /// `web/src/keys/chord.js`, or nil for a lone modifier / dead key.
    static func chord(from event: NSEvent) -> String? {
        guard event.type == .keyDown else { return nil }
        let flags = event.modifierFlags.intersection(.deviceIndependentFlagsMask)
        var held = Set<String>()
        if flags.contains(.control) { held.insert("Ctrl") }
        if flags.contains(.command) { held.insert("Cmd") }
        if flags.contains(.option) { held.insert("Alt") }
        if flags.contains(.shift) { held.insert("Shift") }
        let heavy = held.contains("Ctrl") || held.contains("Cmd") || held.contains("Alt")

        func spell(_ key: String) -> String {
            (modifierOrder.filter { held.contains($0) } + [key]).joined(separator: "+")
        }

        if let named = keyCodeNames[event.keyCode] {
            return spell(named)
        }
        if let special = event.specialKey {
            switch special {
            case .carriageReturn, .newline, .enter: return spell("Return")
            case .tab, .backTab: return spell("Tab")
            case .backspace, .delete: return spell("Backspace")
            case .deleteForward: return spell("Delete")
            case .upArrow: return spell("Up")
            case .downArrow: return spell("Down")
            case .leftArrow: return spell("Left")
            case .rightArrow: return spell("Right")
            case .home: return spell("Home")
            case .end: return spell("End")
            case .pageUp: return spell("PageUp")
            case .pageDown: return spell("PageDown")
            default: break
            }
        }

        if !heavy {
            guard let chars = event.characters, chars.count == 1, let ch = chars.first else { return nil }
            if ch == " " { return spell("Space") }
            if ch == "\u{1b}" { return spell("Escape") }
            guard let scalar = ch.unicodeScalars.first, scalar.value >= 0x20, scalar.value != 0x7f else { return nil }
            return String(ch)
        }

        // With Ctrl, Cmd or Alt held: mirror chordOf(event) in web/src/keys/chord.js.
        if let ignoring = event.charactersIgnoringModifiers, ignoring.count == 1, let ch = ignoring.first,
           let scalar = ch.unicodeScalars.first, scalar.value >= 0x20, scalar.value < 0x7f {
            let s = String(ch)
            if ch == " " { return spell("Space") }
            if s.lowercased() != s.uppercased() {
                return spell(s.uppercased())
            }
            if let unshifted = shiftedUS[ch] {
                held.insert("Shift")
                return spell(unshifted)
            }
            if !flags.contains(.shift) {
                return spell(s)
            }
        }
        if let placed = keyCodePunctuation[event.keyCode] {
            return spell(placed)
        }
        return nil
    }

    /// Formats one canonical chord or multi-key sequence using macOS symbols (`⌃⇧R`, `⇧⌘S`, `g g`).
    static func display(_ keys: String) -> String {
        guard !keys.isEmpty else { return "" }
        return keys.split(separator: " ").map { displayChord(String($0)) }.joined(separator: " ")
    }

    private static func displayChord(_ chord: String) -> String {
        if chord == "+" { return "+" }
        var parts = chord.hasSuffix("++")
            ? chord.dropLast().split(separator: "+").map(String.init) + ["+"]
            : chord.split(separator: "+").map(String.init)
        guard let key = parts.popLast() else { return chord }
        let mods = Set(parts)
        var out = ""
        if mods.contains("Ctrl") { out += "⌃" }
        if mods.contains("Alt") { out += "⌥" }
        if mods.contains("Shift") { out += "⇧" }
        if mods.contains("Cmd") { out += "⌘" }
        out += displaySymbols[key] ?? key
        return out
    }

    /// Formats all keys of a command for display in the recorder pill (`⌃B  ⌘B`, or `None`).
    static func displayList(_ keys: [String]) -> String {
        guard !keys.isEmpty else { return "None" }
        return keys.map(display).joined(separator: "  ")
    }

    /// Case-insensitive text search across label, group, command ID, and bound shortcuts in
    /// either canonical (`Cmd+B`, `Ctrl+/`, `Shift+Tab`) or macOS symbol (`⌘B`, `⌃/`, `⇧⇥`) form.
    static func matchesSearch(_ entry: KeyBindingEntry, query: String) -> Bool {
        let trimmed = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return true }
        let options: String.CompareOptions = [.caseInsensitive, .diacriticInsensitive]
        if entry.label.range(of: trimmed, options: options) != nil { return true }
        if entry.group.range(of: trimmed, options: options) != nil { return true }
        if entry.command.range(of: trimmed, options: options) != nil { return true }
        for key in entry.keys {
            if key.range(of: trimmed, options: options) != nil { return true }
            if display(key).range(of: trimmed, options: options) != nil { return true }
        }
        if let parsed = parseKeys(trimmed), entry.keys.contains(parsed) {
            return true
        }
        return false
    }

    /// Exact chord match for By Key lookup (matches any binding on a multi-binding row).
    static func matchesChord(_ entry: KeyBindingEntry, chord: String) -> Bool {
        guard !chord.isEmpty else { return true }
        return entry.keys.contains(chord)
    }

    /// Filters catalog entries according to the active `ShortcutsFilterState`.
    static func filterEntries(_ entries: [KeyBindingEntry], with filter: ShortcutsFilterState) -> [KeyBindingEntry] {
        switch filter {
        case .none:
            return entries
        case .text(let query):
            let trimmed = query.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !trimmed.isEmpty else { return entries }
            return entries.filter { matchesSearch($0, query: trimmed) }
        case .byKey(let chord, _):
            guard let chord, !chord.isEmpty else { return entries }
            return entries.filter { matchesChord($0, chord: chord) }
        }
    }

    /// Empty-state copy for Settings ▸ Shortcuts when no rows are shown.
    static func emptyMessage(catalogEmpty: Bool, filter: ShortcutsFilterState) -> String {
        if catalogEmpty { return "Loading commands…" }
        switch filter {
        case .none, .text:
            return "No matching shortcuts."
        case .byKey(let chord, _):
            if let chord, !chord.isEmpty {
                return "No command bound to \(display(chord))."
            }
            return "No matching shortcuts."
        }
    }
}

// MARK: - Surgical JSONC editor

/// Edits `keybindings.json` in place without losing comments, trailing commas, unknown
/// commands, unknown modes or extra top-level properties. This is the sole writer of
/// `keybindings.json`.
enum JSONCEditor {
    struct Failure: LocalizedError {
        let message: String
        var errorDescription: String? { message }
    }

    private enum TokenKind: Equatable {
        case lBrace, rBrace, lBracket, rBracket, colon, comma
        case string(String)
        case literal(AnyHashable?)
    }

    private struct Token {
        let kind: TokenKind
        let start: Int
        let end: Int
    }

    private indirect enum Node {
        case object(start: Int, end: Int, entries: [Entry])
        case array(start: Int, end: Int, elements: [Node])
        case string(start: Int, end: Int, value: String)
        case literal(start: Int, end: Int, value: AnyHashable?)

        var start: Int {
            switch self {
            case .object(let s, _, _), .array(let s, _, _), .string(let s, _, _), .literal(let s, _, _): return s
            }
        }

        var end: Int {
            switch self {
            case .object(_, let e, _), .array(_, let e, _), .string(_, let e, _), .literal(_, let e, _): return e
            }
        }
    }

    private struct Entry {
        let key: String
        let keyStart: Int
        let keyEnd: Int
        let value: Node
        let commaStart: Int?
        let commaEnd: Int?
    }

    private static func slice(_ chars: [UnicodeScalar], _ start: Int, _ end: Int) -> String {
        var view = String.UnicodeScalarView()
        if start < end {
            view.append(contentsOf: chars[start..<end])
        }
        return String(view)
    }

    private static func jsonString(_ s: String) -> String {
        guard let data = try? JSONEncoder().encode(s), let out = String(data: data, encoding: .utf8) else {
            return "\"\(s)\""
        }
        return out
    }

    private static func decodeJSONString(_ raw: String) throws -> String {
        guard let data = raw.data(using: .utf8),
              let decoded = try? JSONDecoder().decode(String.self, from: data)
        else { throw Failure(message: "invalid string literal") }
        return decoded
    }

    private static func tokenize(_ text: String) throws -> [Token] {
        let chars = Array(text.unicodeScalars)
        let n = chars.count
        var tokens: [Token] = []
        var i = 0

        while i < n {
            let ch = chars[i]
            if i == 0 && ch == "\u{feff}" {
                i += 1
                continue
            }
            if ch == " " || ch == "\t" || ch == "\r" || ch == "\n" {
                i += 1
                continue
            }
            if ch == "/", i + 1 < n, chars[i + 1] == "/" {
                i += 2
                while i < n && chars[i] != "\n" { i += 1 }
                if i < n { i += 1 }
                continue
            }
            if ch == "/", i + 1 < n, chars[i + 1] == "*" {
                i += 2
                var closed = false
                while i + 1 < n {
                    if chars[i] == "*" && chars[i + 1] == "/" {
                        i += 2
                        closed = true
                        break
                    }
                    i += 1
                }
                if !closed { throw Failure(message: "unterminated block comment") }
                continue
            }
            switch ch {
            case "{": tokens.append(Token(kind: .lBrace, start: i, end: i + 1)); i += 1; continue
            case "}": tokens.append(Token(kind: .rBrace, start: i, end: i + 1)); i += 1; continue
            case "[": tokens.append(Token(kind: .lBracket, start: i, end: i + 1)); i += 1; continue
            case "]": tokens.append(Token(kind: .rBracket, start: i, end: i + 1)); i += 1; continue
            case ":": tokens.append(Token(kind: .colon, start: i, end: i + 1)); i += 1; continue
            case ",": tokens.append(Token(kind: .comma, start: i, end: i + 1)); i += 1; continue
            default: break
            }
            if ch == "\"" {
                let start = i
                i += 1
                var closed = false
                while i < n {
                    if chars[i] == "\\" {
                        if i + 1 >= n { throw Failure(message: "unterminated string escape") }
                        i += 2
                    } else if chars[i] == "\"" {
                        i += 1
                        closed = true
                        break
                    } else if chars[i].value < 0x20 {
                        throw Failure(message: "control character in string")
                    } else {
                        i += 1
                    }
                }
                if !closed { throw Failure(message: "unterminated string") }
                let raw = slice(chars, start, i)
                tokens.append(Token(kind: .string(try decodeJSONString(raw)), start: start, end: i))
                continue
            }
            let start = i
            let stop: Set<UnicodeScalar> = [" ", "\t", "\r", "\n", "{", "}", "[", "]", ":", ",", "\"", "/"]
            while i < n && !stop.contains(chars[i]) { i += 1 }
            let raw = slice(chars, start, i)
            if raw.isEmpty { throw Failure(message: "unexpected character \"\(ch)\"") }
            if raw == "true" {
                tokens.append(Token(kind: .literal(true), start: start, end: i))
            } else if raw == "false" {
                tokens.append(Token(kind: .literal(false), start: start, end: i))
            } else if raw == "null" {
                tokens.append(Token(kind: .literal(nil), start: start, end: i))
            } else if isJSONNumber(raw), let num = Double(raw) {
                tokens.append(Token(kind: .literal(num), start: start, end: i))
            } else {
                throw Failure(message: "unexpected token \"\(raw)\"")
            }
        }
        return tokens
    }

    private static func isJSONNumber(_ raw: String) -> Bool {
        let pattern = #"^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?$"#
        return raw.range(of: pattern, options: .regularExpression) != nil
    }

    private static func parse(_ text: String) throws -> Node? {
        let tokens = try tokenize(text)
        if tokens.isEmpty { return nil }
        var pos = 0

        func parseValue() throws -> Node {
            guard pos < tokens.count else { throw Failure(message: "unexpected end of JSON") }
            let tok = tokens[pos]
            switch tok.kind {
            case .lBrace: return try parseObject()
            case .lBracket: return try parseArray()
            case .string(let v): pos += 1; return .string(start: tok.start, end: tok.end, value: v)
            case .literal(let v): pos += 1; return .literal(start: tok.start, end: tok.end, value: v)
            default: throw Failure(message: "unexpected token")
            }
        }

        func parseObject() throws -> Node {
            let open = tokens[pos]
            pos += 1
            var entries: [Entry] = []
            while pos < tokens.count && tokens[pos].kind != .rBrace {
                guard case .string(let key) = tokens[pos].kind else {
                    throw Failure(message: "expected property name")
                }
                let keyTok = tokens[pos]
                pos += 1
                guard pos < tokens.count && tokens[pos].kind == .colon else {
                    throw Failure(message: "expected \":\" after property name")
                }
                pos += 1
                let value = try parseValue()
                var comma: Token?
                if pos < tokens.count && tokens[pos].kind == .comma {
                    comma = tokens[pos]
                    pos += 1
                } else if pos >= tokens.count || tokens[pos].kind != .rBrace {
                    throw Failure(message: "expected \",\" or \"}\" in object")
                }
                entries.append(Entry(
                    key: key, keyStart: keyTok.start, keyEnd: keyTok.end,
                    value: value, commaStart: comma?.start, commaEnd: comma?.end
                ))
            }
            guard pos < tokens.count && tokens[pos].kind == .rBrace else {
                throw Failure(message: "unterminated object")
            }
            let close = tokens[pos]
            pos += 1
            return .object(start: open.start, end: close.end, entries: entries)
        }

        func parseArray() throws -> Node {
            let open = tokens[pos]
            pos += 1
            var elements: [Node] = []
            while pos < tokens.count && tokens[pos].kind != .rBracket {
                elements.append(try parseValue())
                if pos < tokens.count && tokens[pos].kind == .comma {
                    pos += 1
                } else if pos >= tokens.count || tokens[pos].kind != .rBracket {
                    throw Failure(message: "expected \",\" or \"]\" in array")
                }
            }
            guard pos < tokens.count && tokens[pos].kind == .rBracket else {
                throw Failure(message: "unterminated array")
            }
            let close = tokens[pos]
            pos += 1
            return .array(start: open.start, end: close.end, elements: elements)
        }

        let root = try parseValue()
        if pos < tokens.count { throw Failure(message: "unexpected trailing token") }
        return root
    }

    private static func lineIndent(in chars: [UnicodeScalar], at offset: Int) -> String {
        var lineStart = min(offset, chars.count)
        while lineStart > 0 && chars[lineStart - 1] != "\n" { lineStart -= 1 }
        var i = lineStart
        while i < chars.count && (chars[i] == " " || chars[i] == "\t") { i += 1 }
        return slice(chars, lineStart, i)
    }

    private static func lastNewline(in chars: [UnicodeScalar], before index: Int) -> Int {
        var i = min(index, chars.count) - 1
        while i >= 0 {
            if chars[i] == "\n" { return i }
            i -= 1
        }
        return -1
    }

    private static func nextNewline(in chars: [UnicodeScalar], from index: Int) -> Int {
        var i = index
        while i < chars.count {
            if chars[i] == "\n" { return i }
            i += 1
        }
        return -1
    }

    private static func hasNewline(in chars: [UnicodeScalar], from a: Int, to b: Int) -> Bool {
        let nl = nextNewline(in: chars, from: a)
        return nl >= 0 && nl < b
    }

    private static func hasComment(in chars: [UnicodeScalar], from start: Int, to end: Int) -> Bool {
        var i = start
        while i < end {
            if chars[i] == "\"" {
                i += 1
                while i < end && chars[i] != "\"" {
                    i += chars[i] == "\\" ? 2 : 1
                }
                i += 1
            } else if chars[i] == "/", i + 1 < end, (chars[i + 1] == "/" || chars[i + 1] == "*") {
                return true
            } else {
                i += 1
            }
        }
        return false
    }

    private static func findObject(_ root: Node, path: [String]) -> (start: Int, end: Int, entries: [Entry])? {
        var node = root
        for segment in path {
            guard case .object(_, _, let entries) = node else { return nil }
            guard let match = entries.last(where: { $0.key == segment }) else { return nil }
            node = match.value
        }
        guard case .object(let start, let end, let entries) = node else { return nil }
        return (start, end, entries)
    }

    private static func lineEnding(of text: String) -> String {
        text.contains("\r\n") ? "\r\n" : "\n"
    }

    private static func insertEntry(into text: String, obj: (start: Int, end: Int, entries: [Entry]), key: String, valueText: String) -> String {
        let nl = lineEnding(of: text)
        let chars = Array(text.unicodeScalars)
        let propText = "\(jsonString(key)): \(valueText)"
        let closeBrace = obj.end - 1
        let multiline = hasNewline(in: chars, from: obj.start, to: closeBrace)

        if obj.entries.isEmpty {
            if !multiline {
                let inner = slice(chars, obj.start + 1, closeBrace)
                if inner.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                    let parentIndent = lineIndent(in: chars, at: obj.start)
                    let childIndent = parentIndent + "  "
                    return slice(chars, 0, obj.start + 1) + "\(nl)\(childIndent)\(propText)\(nl)\(parentIndent)" + slice(chars, closeBrace, chars.count)
                }
                let sep = inner.hasSuffix(" ") ? "" : " "
                return slice(chars, 0, closeBrace) + "\(sep)\(propText) " + slice(chars, closeBrace, chars.count)
            }
            let closeLineStart = lastNewline(in: chars, before: closeBrace) + 1
            let closeIndent = lineIndent(in: chars, at: closeBrace)
            let childIndent = closeIndent + "  "
            if slice(chars, closeLineStart, closeBrace).trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                return slice(chars, 0, closeLineStart) + "\(childIndent)\(propText)\(nl)" + slice(chars, closeLineStart, chars.count)
            }
            return slice(chars, 0, closeBrace) + "\(nl)\(childIndent)\(propText)\(nl)\(closeIndent)" + slice(chars, closeBrace, chars.count)
        }

        let last = obj.entries[obj.entries.count - 1]
        if !multiline {
            let before: String
            if last.commaStart == nil {
                before = slice(chars, 0, last.value.end) + "," + slice(chars, last.value.end, closeBrace)
            } else {
                before = slice(chars, 0, closeBrace)
            }
            let trimmed = before.replacingOccurrences(of: "[ \\t]+$", with: "", options: .regularExpression)
            let trailingSpaces = String(before.dropFirst(trimmed.count))
            return "\(trimmed) \(propText)\(trailingSpaces)" + slice(chars, closeBrace, chars.count)
        }

        let detectedIndent = lineIndent(in: chars, at: last.keyStart)
        let childIndent = detectedIndent.isEmpty ? (lineIndent(in: chars, at: closeBrace) + "  ") : detectedIndent
        let closeLineStart = lastNewline(in: chars, before: closeBrace) + 1
        let commaShift = last.commaStart == nil ? 1 : 0
        let updatedText = commaShift == 1
            ? slice(chars, 0, last.value.end) + "," + slice(chars, last.value.end, chars.count)
            : text
        let updatedChars = Array(updatedText.unicodeScalars)
        if closeLineStart > last.value.end && slice(chars, closeLineStart, closeBrace).trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            let insertAt = closeLineStart + commaShift
            return slice(updatedChars, 0, insertAt) + "\(childIndent)\(propText)\(nl)" + slice(updatedChars, insertAt, updatedChars.count)
        }
        let insertAt = closeBrace + commaShift
        let closeIndent = lineIndent(in: chars, at: obj.start)
        return slice(updatedChars, 0, insertAt) + "\(nl)\(childIndent)\(propText)\(nl)\(closeIndent)" + slice(updatedChars, insertAt, updatedChars.count)
    }

    private static func removeEntry(from text: String, obj: (start: Int, end: Int, entries: [Entry]), index: Int) -> String {
        let chars = Array(text.unicodeScalars)
        let entry = obj.entries[index]
        let isLast = index == obj.entries.count - 1
        let delStart = entry.keyStart
        let delEnd = entry.commaEnd ?? entry.value.end

        let lineStart = lastNewline(in: chars, before: delStart) + 1
        let beforeOnLine = slice(chars, lineStart, delStart)
        let nextNL = nextNewline(in: chars, from: delEnd)
        let lineEnd = nextNL < 0 ? chars.count : nextNL
        let afterOnLine = slice(chars, delEnd, lineEnd)

        let beforeBlank = beforeOnLine.allSatisfy { $0 == " " || $0 == "\t" }
        let afterBlank = afterOnLine.allSatisfy { $0 == " " || $0 == "\t" || $0 == "\r" }
        let afterTrimmed = afterOnLine.drop { $0 == " " || $0 == "\t" }
        let afterComment = afterTrimmed.hasPrefix("//") || afterTrimmed.hasPrefix("/*")

        var start = delStart
        var end = delEnd
        if beforeBlank && afterBlank {
            start = lineStart
            end = nextNL < 0 ? chars.count : nextNL + 1
        } else if beforeBlank && afterComment {
            let leadingSpaces = afterOnLine.prefix { $0 == " " || $0 == "\t" }.unicodeScalars.count
            end = delEnd + leadingSpaces
        } else {
            while end < chars.count && chars[end] == " " { end += 1 }
        }

        var updated = slice(chars, 0, start) + slice(chars, end, chars.count)
        if isLast && index > 0 {
            let prev = obj.entries[index - 1]
            if let cs = prev.commaStart, let ce = prev.commaEnd, cs < start {
                let uChars = Array(updated.unicodeScalars)
                updated = slice(uChars, 0, cs) + slice(uChars, ce, uChars.count)
            }
        }
        return updated
    }

    private static func ensureObjectPath(in text: String, path: [String]) throws -> String {
        let nl = lineEnding(of: text)
        var current = text
        let parsed = try parse(current)
        guard let root = parsed else {
            let hasBOM = current.hasPrefix("\u{feff}")
            let body = hasBOM ? String(current.dropFirst()) : current
            let prefix: String
            if body.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                prefix = hasBOM ? "\u{feff}" : ""
            } else {
                prefix = current.hasSuffix("\n") ? current : current + nl
            }
            var inner = "{\(nl)" + String(repeating: "  ", count: path.count) + "}"
            for idx in stride(from: path.count - 1, through: 0, by: -1) {
                let indent = String(repeating: "  ", count: idx + 1)
                let closeIndent = String(repeating: "  ", count: idx)
                inner = "{\(nl)\(indent)\(jsonString(path[idx])): \(inner)\(nl)\(closeIndent)}"
            }
            return prefix + inner + nl
        }
        guard case .object = root else { throw Failure(message: "keybindings.json must be a JSON object") }

        for i in 0..<path.count {
            let parentPath = Array(path.prefix(i))
            let key = path[i]
            guard let tree = try parse(current), let parent = findObject(tree, path: parentPath) else {
                throw Failure(message: "\"\(parentPath.joined(separator: "."))\" is not an object")
            }
            if let existing = parent.entries.last(where: { $0.key == key }) {
                guard case .object = existing.value else {
                    throw Failure(message: "\"\(path.prefix(i + 1).joined(separator: "."))\" must be an object")
                }
            } else {
                let indent = String(repeating: "  ", count: i + 1)
                current = insertEntry(into: current, obj: parent, key: key, valueText: "{\(nl)\(indent)}")
            }
        }
        return current
    }

    private static func pathForMode(_ mode: String) -> [String] {
        mode == KeyBindingsRules.globalMode ? ["keys"] : ["modes", mode]
    }

    private static func formatKeyArray(_ keys: [String]) -> String {
        "[" + keys.map(jsonString).joined(separator: ", ") + "]"
    }

    /// Sets `command` in `mode` to `keys` (or `[]` for none), keeping comments and other entries.
    static func setBinding(_ text: String?, mode: String, command: String, keys: [String]) throws -> String {
        let path = pathForMode(mode)
        var current = try ensureObjectPath(in: text ?? "", path: path)
        let valueText = formatKeyArray(keys)

        while true {
            guard let tree = try parse(current), let obj = findObject(tree, path: path) else { break }
            let matches = obj.entries.indices.filter { obj.entries[$0].key == command }
            if matches.count <= 1 { break }
            current = removeEntry(from: current, obj: obj, index: matches[0])
        }

        guard let tree = try parse(current), let obj = findObject(tree, path: path) else {
            throw Failure(message: "could not locate target section in keybindings.json")
        }
        if let existing = obj.entries.first(where: { $0.key == command }) {
            let chars = Array(current.unicodeScalars)
            return slice(chars, 0, existing.value.start) + valueText + slice(chars, existing.value.end, chars.count)
        }
        return insertEntry(into: current, obj: obj, key: command, valueText: valueText)
    }

    /// Removes `command` from `mode`, preserving comments and unknown entries.
    static func removeBinding(_ text: String?, mode: String, command: String) throws -> String? {
        guard let text else { return nil }
        guard let root = try parse(text) else { return text }
        guard case .object = root else { throw Failure(message: "keybindings.json must be a JSON object") }

        let path = pathForMode(mode)
        var current = text
        while true {
            guard let tree = try parse(current), let obj = findObject(tree, path: path) else { return current }
            guard let idx = obj.entries.lastIndex(where: { $0.key == command }) else { break }
            current = removeEntry(from: current, obj: obj, index: idx)
        }
        if mode != KeyBindingsRules.globalMode {
            current = try pruneEmptyObjectIfCommentFree(current, parentPath: ["modes"], key: mode)
            current = try pruneEmptyObjectIfCommentFree(current, parentPath: [], key: "modes")
        }
        return current
    }

    private static func pruneEmptyObjectIfCommentFree(_ text: String, parentPath: [String], key: String) throws -> String {
        guard let tree = try parse(text), let parent = findObject(tree, path: parentPath),
              let idx = parent.entries.lastIndex(where: { $0.key == key })
        else { return text }
        guard case .object(let s, let e, let entries) = parent.entries[idx].value, entries.isEmpty else { return text }
        let chars = Array(text.unicodeScalars)
        if hasComment(in: chars, from: s + 1, to: e - 1) { return text }
        return removeEntry(from: text, obj: parent, index: idx)
    }

    /// Removes all known commands (by mode) while preserving comments, unknown commands,
    /// unknown modes and unknown top-level entries.
    static func resetAllBindings(_ text: String?, knownByMode: [String: [String]]) throws -> String? {
        guard let text else { return nil }
        guard let root = try parse(text) else { return text }
        guard case .object = root else { throw Failure(message: "keybindings.json must be a JSON object") }

        var current: String? = text
        for mode in knownByMode.keys.sorted() {
            for command in knownByMode[mode] ?? [] {
                current = try removeBinding(current, mode: mode, command: command)
            }
        }
        return current
    }

    /// Reads the raw overrides in `text` (`mode -> command -> keys`) for local re-resolution
    /// when no document window is open, or throws if `text` is invalid JSONC.
    static func readOverrides(_ text: String?) throws -> [String: [String: [String]]] {
        guard let text, let root = try parse(text) else { return [:] }
        guard case .object(_, _, let rootEntries) = root else {
            throw Failure(message: "keybindings.json must be a JSON object")
        }
        var result: [String: [String: [String]]] = [:]

        func readTable(_ node: Node, name: String) throws -> [String: [String]] {
            guard case .object(_, _, let entries) = node else {
                throw Failure(message: "\"\(name)\" must be an object")
            }
            var table: [String: [String]] = [:]
            for entry in entries {
                switch entry.value {
                case .string(_, _, let s):
                    table[entry.key] = [s]
                case .array(_, _, let elements):
                    var keys: [String] = []
                    for el in elements {
                        if case .string(_, _, let s) = el { keys.append(s) }
                    }
                    table[entry.key] = keys
                case .literal(_, _, let val) where val == nil:
                    table[entry.key] = []
                default:
                    break
                }
            }
            return table
        }

        if let keysEntry = rootEntries.last(where: { $0.key == "keys" }) {
            result[KeyBindingsRules.globalMode] = try readTable(keysEntry.value, name: "keys")
        }
        if let modesEntry = rootEntries.last(where: { $0.key == "modes" }) {
            guard case .object(_, _, let modeEntries) = modesEntry.value else {
                throw Failure(message: "\"modes\" must be an object")
            }
            for modeEntry in modeEntries {
                result[modeEntry.key] = try readTable(modeEntry.value, name: "modes.\(modeEntry.key)")
            }
        }
        return result
    }

    /// Whether `command` is explicitly present in `mode` inside `text`.
    static func hasExplicitOverride(_ text: String?, mode: String, command: String) -> Bool {
        guard let text, let tree = try? parse(text), let obj = findObject(tree, path: pathForMode(mode)) else { return false }
        return obj.entries.contains { $0.key == command }
    }
}
