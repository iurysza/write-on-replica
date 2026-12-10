import AppKit
import UniformTypeIdentifiers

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

/// Documents on disk: reading and writing them, the list of recent ones, and the drafts.
final class FileStore {
    static let fileExtension = "md"
    static let markdown = UTType(filenameExtension: fileExtension, conformingTo: .plainText) ?? .plainText
    /// The endings a Markdown file may have.
    static let markdownExtensions = ["md", "markdown"]

    /// What the Open panel lets be chosen: Markdown and plain text. What a Markdown file is
    /// depends on the Mac: plain text where something on it says so (Notes does, from
    /// macOS 26), a type of its own where an app says otherwise, and a type of no name where
    /// nothing says anything. So the panel takes whatever this Mac calls a file with each of
    /// Markdown's endings, as well as plain text.
    static func openableTypes(markdown extensions: [String] = markdownExtensions) -> [UTType] {
        extensions.compactMap { UTType(filenameExtension: $0) } + [.plainText]
    }

    private static let ioKey = DispatchSpecificKey<Void>()
    /// Serial queue for autosave disk I/O so typing never blocks on writes, and explicit
    /// saves or flushes strictly follow any in-flight autosave.
    let ioQueue: DispatchQueue = {
        let queue = DispatchQueue(label: "com.thesimhons.writeon.filestore", qos: .utility)
        queue.setSpecific(key: FileStore.ioKey, value: ())
        return queue
    }()

    private let stateDirectory: URL
    private let draftsDirectory: URL
    private var sessionURL: URL { stateDirectory.appendingPathComponent("session.json") }
    /// Whether recent documents are the system's list (the Apple menu, the Dock) or one
    /// kept here, for a scripted run that must leave the system's alone.
    private let usesSystemRecents: Bool
    private var ownRecents: [URL] = []

    /// - Parameter stateDirectory: where a scripted run keeps its drafts and session. Left
    ///   out, they go in the app's place in Application Support.
    init(stateDirectory: URL? = nil) {
        if let stateDirectory {
            self.stateDirectory = stateDirectory
            draftsDirectory = stateDirectory.appendingPathComponent("Drafts", isDirectory: true)
            usesSystemRecents = false
        } else {
            let support = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
                ?? URL(fileURLWithPath: NSHomeDirectory()).appendingPathComponent("Library/Application Support", isDirectory: true)
            self.stateDirectory = support.appendingPathComponent("Write_On", isDirectory: true)
            draftsDirectory = self.stateDirectory.appendingPathComponent("Drafts", isDirectory: true)
            usesSystemRecents = true
        }
    }

    /// Runs `work` on the serial I/O queue, re-entering directly if already on it.
    func onIO<T>(_ work: () throws -> T) rethrows -> T {
        if DispatchQueue.getSpecific(key: Self.ioKey) != nil {
            return try work()
        }
        return try ioQueue.sync(execute: work)
    }

    // MARK: Documents

    /// The file as text. UTF-8 is what the app writes; a file in another encoding that
    /// declares itself is read as it is, and anything else as Latin-1 rather than refused.
    func read(_ url: URL) throws -> String {
        try onIO {
            let data = try Data(contentsOf: url)
            if let text = String(data: data, encoding: .utf8) { return text }
            var encoding = String.Encoding.utf8
            if let text = try? String(contentsOf: url, usedEncoding: &encoding) { return text }
            return String(data: data, encoding: .isoLatin1) ?? ""
        }
    }

    /// Writes `text` to `url`, whole or not at all. A file already there keeps everything
    /// but its text: who may read it, what Finder has attached to it (its tags, for one),
    /// and, where `url` is a link, the link, which goes on pointing at the file written.
    func write(_ text: String, to url: URL) throws {
        try onIO {
            let data = Data(text.utf8)
            let files = FileManager.default
            let target = url.resolvingSymlinksInPath()
            guard files.fileExists(atPath: target.path) else {
                return try data.write(to: target, options: .atomic)
            }
            // Written beside the file and then put in its place, which carries the old file's
            // permissions and attributes over to the new one.
            let scratch = try files.url(for: .itemReplacementDirectory, in: .userDomainMask, appropriateFor: target, create: true)
            defer { try? files.removeItem(at: scratch) }
            let fresh = scratch.appendingPathComponent(target.lastPathComponent)
            try data.write(to: fresh)
            _ = try files.replaceItemAt(target, withItemAt: fresh)
        }
    }

    /// Auto-saves `text` back to `url` only if the file still exists and has not been
    /// changed underneath. On any problem (deleted, changed outside, read-only, volume gone)
    /// keeps `fallback` in the app's own Drafts folder so no text is ever lost.
    func autosave(_ text: String, to url: URL, expecting knownText: String?, fallback: Draft) -> FileAutosaveOutcome {
        onIO {
            let target = url.resolvingSymlinksInPath()
            guard FileManager.default.fileExists(atPath: target.path) else {
                keep(fallback)
                return .missing
            }
            if let knownText {
                do {
                    let onDisk = try read(url)
                    if onDisk != knownText {
                        keep(fallback)
                        return .changed
                    }
                } catch {
                    keep(fallback)
                    return .failed(error.localizedDescription)
                }
            }
            do {
                try write(text, to: url)
                discardDraft(fallback.id)
                return .saved
            } catch {
                keep(fallback)
                return .failed(error.localizedDescription)
            }
        }
    }

    // MARK: Recent documents

    var recents: [URL] {
        usesSystemRecents ? NSDocumentController.shared.recentDocumentURLs : ownRecents
    }

    func noteRecent(_ url: URL) {
        if usesSystemRecents {
            NSDocumentController.shared.noteNewRecentDocumentURL(url)
        } else {
            ownRecents.removeAll { $0 == url }
            ownRecents.insert(url, at: 0)
        }
    }

    func clearRecents() {
        if usesSystemRecents {
            NSDocumentController.shared.clearRecentDocuments(nil)
        } else {
            ownRecents = []
        }
    }

    // MARK: Drafts

    private func draftURL(_ id: String) -> URL {
        draftsDirectory.appendingPathComponent(id).appendingPathExtension("json")
    }

    /// Keeps `draft`, replacing the one kept before under the same id.
    func keep(_ draft: Draft) {
        onIO {
            var record: [String: Any] = ["version": 1, "name": draft.name, "text": draft.text, "closed": draft.closed]
            if let path = draft.path { record["path"] = path }
            if draft.held { record["held"] = true }
            do {
                try FileManager.default.createDirectory(at: draftsDirectory, withIntermediateDirectories: true)
                try JSONSerialization.data(withJSONObject: record).write(to: draftURL(draft.id), options: .atomic)
            } catch {
                FileHandle.standardError.write(Data("[shell] a draft could not be kept: \(error.localizedDescription)\n".utf8))
            }
        }
    }

    func discardDraft(_ id: String) {
        onIO {
            try? FileManager.default.removeItem(at: draftURL(id))
        }
    }

    func draft(_ id: String) -> Draft? {
        onIO {
            let url = draftURL(id)
            guard let data = try? Data(contentsOf: url),
                  let record = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let text = record["text"] as? String
            else { return nil }
            let updatedAt = (try? url.resourceValues(forKeys: [.contentModificationDateKey]))?.contentModificationDate ?? .distantPast
            return Draft(
                id: id,
                text: text,
                name: record["name"] as? String ?? "",
                path: record["path"] as? String,
                closed: record["closed"] as? Bool ?? false,
                held: record["held"] as? Bool ?? false,
                updatedAt: updatedAt
            )
        }
    }

    /// Every draft there is, oldest first. What cannot be read is passed over and left.
    func drafts() -> [Draft] {
        onIO {
            let keys: [URLResourceKey] = [.contentModificationDateKey]
            let files = (try? FileManager.default.contentsOfDirectory(at: draftsDirectory, includingPropertiesForKeys: keys)) ?? []
            let dated = files.filter { $0.pathExtension == "json" }.map { url in
                (url, (try? url.resourceValues(forKeys: Set(keys)))?.contentModificationDate ?? .distantPast)
            }
            return dated.sorted { $0.1 < $1.1 }.compactMap { draft($0.0.deletingPathExtension().lastPathComponent) }
        }
    }

    /// Drafts the person closed on purpose, newest first, for Open Recent ▸ Drafts.
    func closedDrafts() -> [Draft] {
        drafts().filter { $0.closed }.sorted { $0.updatedAt > $1.updatedAt }
    }

    // MARK: Session

    func saveSession(_ session: Session) {
        onIO {
            let windows: [[String: Any]] = session.entries.map { entry in
                var dict: [String: Any] = ["kind": entry.kind.rawValue, "id": entry.id]
                if let path = entry.path { dict["path"] = path }
                return dict
            }
            let record: [String: Any] = ["version": 1, "clean": session.clean, "windows": windows]
            do {
                try FileManager.default.createDirectory(at: stateDirectory, withIntermediateDirectories: true)
                try JSONSerialization.data(withJSONObject: record).write(to: sessionURL, options: .atomic)
            } catch {
                FileHandle.standardError.write(Data("[shell] session could not be saved: \(error.localizedDescription)\n".utf8))
            }
        }
    }

    func loadSession() -> Session? {
        onIO {
            guard let data = try? Data(contentsOf: sessionURL),
                  let record = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let rawWindows = record["windows"] as? [[String: Any]]
            else { return nil }
            let entries: [SessionEntry] = rawWindows.compactMap { dict in
                guard let kindRaw = dict["kind"] as? String,
                      let kind = SessionEntry.Kind(rawValue: kindRaw),
                      let id = dict["id"] as? String
                else { return nil }
                return SessionEntry(kind: kind, id: id, path: dict["path"] as? String)
            }
            return Session(entries: entries, clean: record["clean"] as? Bool ?? false)
        }
    }
}

// MARK: - Asking

protocol Asking: AnyObject {
    /// - Parameter suggested: a file name, with its extension.
    func whereToSave(suggested: String, in directory: URL?, for window: NSWindow?, then reply: @escaping (URL?) -> Void)
    func whatToOpen(for window: NSWindow?, then reply: @escaping ([URL]) -> Void)
    /// The file `name` is no longer as this window last read or wrote it. Write over it?
    func whetherToReplace(_ name: String, for window: NSWindow?, then reply: @escaping (Bool) -> Void)
    func tell(_ message: String, detail: String, for window: NSWindow?)
    /// Tells the person something that is not a warning.
    func inform(_ message: String, detail: String, for window: NSWindow?)
    /// Says what is under way, with a way to call it off. nil puts the note away.
    func working(_ note: String?, cancel: (() -> Void)?)
    /// A later version is downloaded and checked. Install it? Installing it is quitting.
    func whetherToUpdate(to version: String, from current: String, notes: [String], then reply: @escaping (Bool) -> Void)
}

/// The standard panels and alerts, as sheets on the window they concern.
final class Panels: Asking {
    func whereToSave(suggested: String, in directory: URL?, for window: NSWindow?, then reply: @escaping (URL?) -> Void) {
        let panel = NSSavePanel()
        panel.allowedContentTypes = [FileStore.markdown]
        panel.nameFieldStringValue = suggested
        panel.directoryURL = directory
        panel.canCreateDirectories = true
        panel.isExtensionHidden = false
        present(panel, on: window) { reply($0 == .OK ? panel.url : nil) }
    }

    func whatToOpen(for window: NSWindow?, then reply: @escaping ([URL]) -> Void) {
        let panel = NSOpenPanel()
        panel.allowedContentTypes = FileStore.openableTypes()
        panel.allowsMultipleSelection = true
        panel.canChooseDirectories = false
        // Not a sheet: what is chosen may well open in a window of its own.
        panel.begin { reply($0 == .OK ? panel.urls : []) }
    }

    func whetherToReplace(_ name: String, for window: NSWindow?, then reply: @escaping (Bool) -> Void) {
        let alert = NSAlert()
        alert.alertStyle = .warning
        alert.messageText = "“\(name)” has been changed by another application."
        alert.informativeText = "If you save, what was changed there is replaced by what is in this window."
        alert.addButton(withTitle: "Cancel")
        alert.addButton(withTitle: "Save Anyway")
        if let window, window.isVisible {
            alert.beginSheetModal(for: window) { reply($0 == .alertSecondButtonReturn) }
        } else {
            reply(alert.runModal() == .alertSecondButtonReturn)
        }
    }

    func tell(_ message: String, detail: String, for window: NSWindow?) {
        show(message, detail: detail, style: .warning, for: window)
    }

    func inform(_ message: String, detail: String, for window: NSWindow?) {
        show(message, detail: detail, style: .informational, for: window)
    }

    private func show(_ message: String, detail: String, style: NSAlert.Style, for window: NSWindow?) {
        let alert = NSAlert()
        alert.alertStyle = style
        alert.messageText = message
        alert.informativeText = detail
        if let window, window.isVisible {
            alert.beginSheetModal(for: window, completionHandler: nil)
        } else {
            alert.runModal()
        }
    }

    private var workingPanel: WorkingPanel?

    func working(_ note: String?, cancel: (() -> Void)?) {
        guard let note else {
            workingPanel?.close()
            return
        }
        let panel = workingPanel ?? WorkingPanel()
        workingPanel = panel
        panel.show(note, cancel: cancel)
    }

    func whetherToUpdate(to version: String, from current: String, notes: [String], then reply: @escaping (Bool) -> Void) {
        let alert = NSAlert()
        alert.messageText = "Write On \(version) is ready to install."
        var detail = "You have \(current). To install the update, Write On quits, as Quit does, and opens again with the documents that are open."
        if !notes.isEmpty {
            // As many lines as an alert holds well; the release page has the rest.
            let shown = notes.prefix(5).map { "• \($0)" }
            let more = notes.count > 5 ? ["And \(notes.count - 5) more, on the release page."] : []
            detail += "\n\nWhat changed:\n" + (shown + more).joined(separator: "\n")
        }
        alert.informativeText = detail
        alert.addButton(withTitle: "Install and Relaunch")
        alert.addButton(withTitle: "Not Now")
        reply(alert.runModal() == .alertFirstButtonReturn)
    }

    private func present(_ panel: NSSavePanel, on window: NSWindow?, then done: @escaping (NSApplication.ModalResponse) -> Void) {
        if let window, window.isVisible {
            panel.beginSheetModal(for: window, completionHandler: done)
        } else {
            done(panel.runModal())
        }
    }
}

/// A small window that says what is under way, with a spinner, and Cancel to call it off.
private final class WorkingPanel: NSPanel {
    private let note = NSTextField(labelWithString: "")
    private var cancel: (() -> Void)?

    init() {
        let size = NSSize(width: 360, height: 96)
        super.init(contentRect: NSRect(origin: .zero, size: size), styleMask: [.titled], backing: .buffered, defer: true)
        title = "Check for Updates"
        isReleasedWhenClosed = false
        let spinner = NSProgressIndicator(frame: NSRect(x: 20, y: 58, width: 16, height: 16))
        spinner.style = .spinning
        spinner.controlSize = .small
        spinner.startAnimation(nil)
        note.frame = NSRect(x: 46, y: 56, width: size.width - 66, height: 20)
        note.lineBreakMode = .byTruncatingTail
        let button = NSButton(title: "Cancel", target: self, action: #selector(callOff))
        button.keyEquivalent = "\u{1b}"
        button.sizeToFit()
        button.frame.origin = NSPoint(x: size.width - 14 - button.frame.width, y: 12)
        let content = NSView(frame: NSRect(origin: .zero, size: size))
        [spinner, note, button].forEach(content.addSubview)
        contentView = content
    }

    func show(_ text: String, cancel: (() -> Void)?) {
        note.stringValue = text
        self.cancel = cancel
        if !isVisible { center() }
        makeKeyAndOrderFront(nil)
    }

    @objc private func callOff() {
        let cancel = self.cancel
        self.cancel = nil
        cancel?()
    }
}
