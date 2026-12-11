import Foundation

// The records kept on disk for documents and the session. Foundation-only, so the pure
// lifecycle machines (DocumentLifecycle.swift, AppLifecycle.swift) and their tests compile
// without AppKit.

struct Draft {
    let id: String
    var text: String
    var name: String
    var path: String?
    var closed: Bool = false
    var held: Bool = false
    var updatedAt: Date = Date()

    var menuTitle: String {
        let trimmedName = name.trimmingCharacters(in: .whitespacesAndNewlines)
        if !trimmedName.isEmpty, trimmedName != "Untitled" { return trimmedName }
        for raw in text.split(separator: "\n", omittingEmptySubsequences: true) {
            let line = raw.trimmingCharacters(in: .whitespacesAndNewlines)
            if line.isEmpty || line.hasPrefix("<!--") { continue }
            let stripped = line.drop(while: { $0 == "#" || $0 == " " })
            let candidate = stripped.trimmingCharacters(in: .whitespacesAndNewlines)
            if candidate.isEmpty { continue }
            if candidate.count <= 60 { return candidate }
            return String(candidate.prefix(59)).trimmingCharacters(in: .whitespaces) + "…"
        }
        return "Untitled"
    }
}

struct SessionEntry: Equatable {
    enum Kind: String {
        case file
        case draft
    }

    let kind: Kind
    let id: String
    let path: String?
}

struct Session: Equatable {
    var entries: [SessionEntry]
    var clean: Bool
}

enum FileAutosaveOutcome {
    case saved
    case missing
    case changed
    case failed(String)
}
