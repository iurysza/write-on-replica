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
    private(set) var menu: [String: String] = [:]
    private(set) var problems: [String] = []
    private(set) var catalog: [KeyBindingEntry] = []
    private(set) var invalidJson: String?
    private var template: String?
    private var cache = KeyBindingsCache()
    var revision: Int { cache.revision }
    private var reported: [String] = []

    init(directory: URL? = nil) {
        if let directory {
            fileURL = directory.appendingPathComponent(Self.fileName)
        } else {
            let support = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
                ?? URL(fileURLWithPath: NSHomeDirectory()).appendingPathComponent("Library/Application Support", isDirectory: true)
            fileURL = support.appendingPathComponent("Write_On", isDirectory: true).appendingPathComponent(Self.fileName)
        }
    }

    private static let utf8BOM = Data([0xEF, 0xBB, 0xBF])

    /// Reads `keybindings.json` from disk, preserving a leading UTF-8 BOM if present
    /// (Foundation's `String(contentsOf:encoding: .utf8)` strips BOM bytes).
    static func readTextPreservingBOM(at url: URL) -> String? {
        guard let data = try? Data(contentsOf: url), let text = String(data: data, encoding: .utf8) else { return nil }
        return data.starts(with: utf8BOM) ? "\u{feff}" + text : text
    }

    private var onDisk: String? { Self.readTextPreservingBOM(at: fileURL) }

    func read() -> String? { readAndDetectChange().text }

    func readAndDetectChange() -> KeyBindingsCache.Outcome {
        let outcome = cache.read(disk: onDisk)
        if outcome.changed { reResolveLocally(from: outcome.text) }
        return outcome
    }

    var hasChanged: Bool { cache.differs(from: onDisk) }

    func resolved(_ params: [String: Any]) -> [String] {
        menu = (params["menu"] as? [String: Any] ?? [:]).compactMapValues { $0 as? String }
        problems = params["problems"] as? [String] ?? []
        let dialogProblems = params["dialogProblems"] as? [String] ?? problems
        template = params["template"] as? String ?? template
        if let rawCatalog = params["catalog"] as? [[String: Any]] {
            catalog = rawCatalog.compactMap(KeyBindingEntry.init(from:))
        }
        invalidJson = params["invalidJson"] as? String ?? Self.unreadable(cache.handed)
        guard dialogProblems != reported else { return [] }
        reported = dialogProblems
        return dialogProblems
    }

    var hasCustomBindings: Bool {
        catalog.contains { $0.custom || $0.inFile || $0.problem != nil }
    }

    func syncFromDisk() -> (changed: Bool, text: String?) {
        let outcome = cache.sync(disk: onDisk)
        if outcome.changed { reResolveLocally(from: outcome.text) }
        return (outcome.changed, outcome.text)
    }

    func applySet(mode: String, command: String, keys newKeys: [String], replacing conflicts: [KeyBindingConflict]) throws -> String {
        let currentDisk = onDisk
        if cache.sync(disk: currentDisk).changed {
            reResolveLocally(from: currentDisk)
        }
        if let invalidJson {
            throw JSONCEditor.Failure(message: invalidJson)
        }
        var updated = currentDisk
        var conflictsByCommand: [String: [KeyBindingConflict]] = [:]
        for conflict in conflicts { conflictsByCommand[conflict.command, default: []].append(conflict) }
        for otherCommand in conflictsByCommand.keys.sorted() {
            let items = conflictsByCommand[otherCommand] ?? []
            let explicit = JSONCEditor.hasExplicitOverride(updated, mode: mode, command: otherCommand)
            let hasPrefixConflict = items.contains { !newKeys.contains($0.key) }
            if explicit || hasPrefixConflict {
                let conflictKeys = Set(items.map(\.key))
                let entry = catalog.first { $0.mode == mode && $0.command == otherCommand }
                let remaining = (entry?.keys ?? []).filter { !conflictKeys.contains($0) }
                let otherDefaults = entry?.defaults ?? []
                if remaining == otherDefaults && !hasPrefixConflict {
                    updated = try JSONCEditor.removeBinding(updated, mode: mode, command: otherCommand)
                } else {
                    updated = try JSONCEditor.setBinding(updated, mode: mode, command: otherCommand, keys: remaining)
                }
            }
        }
        let targetDefaults = catalog.first { $0.mode == mode && $0.command == command }?.defaults ?? []
        if newKeys == targetDefaults {
            updated = try JSONCEditor.removeBinding(updated, mode: mode, command: command)
        } else {
            updated = try JSONCEditor.setBinding(updated, mode: mode, command: command, keys: newKeys)
        }
        let finalText = updated ?? "{\n  \"keys\": {\n  }\n}\n"
        try write(finalText)
        return finalText
    }

    func applyClear(mode: String, command: String) throws -> String? {
        if KeyBindingsRules.requiresKey(mode: mode, command: command) {
            let label = catalog.first { $0.mode == mode && $0.command == command }?.label ?? command
            throw JSONCEditor.Failure(message: "\(label) must keep a shortcut.")
        }
        let currentDisk = onDisk
        if cache.sync(disk: currentDisk).changed {
            reResolveLocally(from: currentDisk)
        }
        if let invalidJson {
            throw JSONCEditor.Failure(message: invalidJson)
        }
        let targetDefaults = catalog.first { $0.mode == mode && $0.command == command }?.defaults ?? []
        if targetDefaults.isEmpty {
            let updated = try JSONCEditor.removeBinding(currentDisk, mode: mode, command: command)
            if let updated { try write(updated) }
            return updated
        }
        let updated = try JSONCEditor.setBinding(currentDisk, mode: mode, command: command, keys: [])
        try write(updated)
        return updated
    }

    func applyReset(mode: String, command: String) throws -> String? {
        let currentDisk = onDisk
        if cache.sync(disk: currentDisk).changed {
            reResolveLocally(from: currentDisk)
        }
        if let invalidJson {
            throw JSONCEditor.Failure(message: invalidJson)
        }
        guard let currentDisk else { return nil }
        guard let updated = try JSONCEditor.removeBinding(currentDisk, mode: mode, command: command) else { return nil }
        try write(updated)
        return updated
    }

    func applyResetAll() throws -> String? {
        let currentDisk = onDisk
        if cache.sync(disk: currentDisk).changed {
            reResolveLocally(from: currentDisk)
        }
        if let invalidJson {
            throw JSONCEditor.Failure(message: invalidJson)
        }
        guard let currentDisk else { return nil }
        var knownByMode: [String: [String]] = [:]
        for entry in catalog where entry.mode == KeyBindingsRules.globalMode {
            knownByMode[entry.mode, default: []].append(entry.command)
        }
        guard let updated = try JSONCEditor.resetAllBindings(currentDisk, knownByMode: knownByMode) else { return nil }
        try write(updated)
        return updated
    }

    private func write(_ text: String) throws {
        try FileManager.default.createDirectory(at: fileURL.deletingLastPathComponent(), withIntermediateDirectories: true)
        try Data(text.utf8).write(to: fileURL, options: .atomic)
        cache.wrote(text)
        reResolveLocally(from: text)
    }

    func reResolveLocally(from text: String?) {
        do {
            let overrides = try JSONCEditor.readOverrides(text)
            invalidJson = nil
            // Mirror keymap.js resolution per mode: user overrides claim keys first, then defaults.
            let modes = Set(catalog.map(\.mode))
            var resolvedByMode: [String: [String: [String]]] = [:]
            for mode in modes {
                let rawMine = overrides[mode] ?? [:]
                // Mirror keymap.js configure(): canonicalize user chords, enforce read guards
                // for reserved keys and must-keep commands before claiming keys, and keep
                // defaults for ignored entries while recording row problems.
                var mine: [String: [String]] = [:]
                var inFile = Set<String>()
                var rowProblems: [String: String] = [:]
                var claimed = Set<String>()
                var byCommand: [String: [String]] = [:]
                for entry in catalog where entry.mode == mode {
                    if let written = rawMine[entry.command] {
                        inFile.insert(entry.command)
                        var parsed: [String] = []
                        for raw in written {
                            if let canonical = KeyBindingsRules.parseKeys(raw) {
                                parsed.append(canonical)
                            }
                        }
                        if let reservedMsg = KeyBindingsRules.readGuardReservedReason(for: parsed, mode: mode, command: entry.command) {
                            rowProblems[entry.command] = reservedMsg
                            continue
                        }
                        var valid: [String] = []
                        for canonical in parsed {
                            if !claimed.contains(canonical) {
                                claimed.insert(canonical)
                                valid.append(canonical)
                            }
                        }
                        if valid.isEmpty, let mustKeepMsg = KeyBindingsRules.readGuardMustKeepReason(mode: mode, command: entry.command) {
                            rowProblems[entry.command] = mustKeepMsg
                            continue
                        }
                        if !valid.isEmpty || written.isEmpty {
                            mine[entry.command] = valid
                            byCommand[entry.command] = valid
                        }
                    }
                }
                for entry in catalog where entry.mode == mode && mine[entry.command] == nil {
                    var kept: [String] = []
                    for k in entry.defaults where !claimed.contains(k) {
                        claimed.insert(k)
                        kept.append(k)
                    }
                    byCommand[entry.command] = kept
                }
                resolvedByMode[mode] = byCommand
                for i in catalog.indices where catalog[i].mode == mode {
                    let cmd = catalog[i].command
                    catalog[i].keys = byCommand[cmd] ?? []
                    catalog[i].custom = mine[cmd] != nil
                    catalog[i].inFile = inFile.contains(cmd)
                    catalog[i].problem = rowProblems[cmd]
                }
            }
            var nextMenu = menu
            for entry in catalog where entry.mode == KeyBindingsRules.globalMode {
                let single = entry.keys.filter(KeyBindingsRules.canShowInMenu)
                let preferred = single.first { $0.hasPrefix("Cmd+") || $0.contains("+Cmd+") } ?? single.first ?? ""
                nextMenu[entry.command] = preferred
            }
            menu = nextMenu
        } catch {
            invalidJson = Self.unreadableMessage(error)
        }
    }

    static func unreadable(_ text: String?) -> String? {
        do {
            _ = try JSONCEditor.readOverrides(text)
            return nil
        } catch {
            return unreadableMessage(error)
        }
    }

    private static func unreadableMessage(_ error: Error) -> String {
        "The file is not JSON, so none of it is used: \(error.localizedDescription)"
    }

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
