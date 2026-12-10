import Foundation

// The records kept on disk for documents and the session. Foundation-only, so the pure
// lifecycle machines (DocumentLifecycle.swift, AppLifecycle.swift) and their tests compile
// without AppKit.

/// A document kept in the app's own folder: an untitled document, a closed draft, or a
/// fallback copy when a backing file could not be written.
struct Draft {
    let id: String
    var text: String
    /// What the document was called.
    var name: String
    /// The file it belonged to, if it had one.
    var path: String?
    /// True when the person closed the window on purpose: kept reachable in Open Recent,
    /// and not opened again automatically at launch.
    var closed: Bool = false
    /// True when auto-save was intentionally held because the backing file's saved versions
    /// (`write_on` record) could not be read on open.
    var held: Bool = false
    /// When the draft was last written, for ordering in menus and recovery.
    var updatedAt: Date = Date()

    /// A readable title for Open Recent ▸ Drafts, falling back to the first line of text.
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

/// One open window recorded in session.json so the next launch brings it back.
struct SessionEntry: Equatable {
    enum Kind: String {
        case file
        case draft
    }

    let kind: Kind
    let id: String
    let path: String?
}

/// The windows open in the app, and whether the last run quit cleanly.
struct Session: Equatable {
    var entries: [SessionEntry]
    var clean: Bool
}

/// The result of auto-saving a file-backed document.
enum FileAutosaveOutcome {
    case saved
    case missing
    case changed
    case failed(String)
}
