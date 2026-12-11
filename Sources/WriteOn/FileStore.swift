import AppKit
import UniformTypeIdentifiers

final class FileStore {
    static let fileExtension = "md"
    static let markdown = UTType(filenameExtension: fileExtension, conformingTo: .plainText) ?? .plainText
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
    let ioQueue: DispatchQueue = {
        let queue = DispatchQueue(label: "dev.iurysouza.writeon.filestore", qos: .utility)
        queue.setSpecific(key: FileStore.ioKey, value: ())
        return queue
    }()

    private let stateDirectory: URL
    private let draftsDirectory: URL
    private var sessionURL: URL { stateDirectory.appendingPathComponent("session.json") }
    private let usesSystemRecents: Bool
    private var ownRecents: [URL] = []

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

    func onIO<T>(_ work: () throws -> T) rethrows -> T {
        if DispatchQueue.getSpecific(key: Self.ioKey) != nil {
            return try work()
        }
        return try ioQueue.sync(execute: work)
    }

    func read(_ url: URL) throws -> String {
        try onIO {
            let data = try Data(contentsOf: url)
            if let text = String(data: data, encoding: .utf8) { return text }
            var encoding = String.Encoding.utf8
            if let text = try? String(contentsOf: url, usedEncoding: &encoding) { return text }
            return String(data: data, encoding: .isoLatin1) ?? ""
        }
    }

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

    private func draftURL(_ id: String) -> URL {
        draftsDirectory.appendingPathComponent(id).appendingPathExtension("json")
    }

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

    func closedDrafts() -> [Draft] {
        drafts().filter { $0.closed }.sorted { $0.updatedAt > $1.updatedAt }
    }

    /// Writes session.json. `wait: false` queues it behind the writes already on the I/O queue
    /// instead of holding the main thread for them (a window closing while a slow write runs).
    func saveSession(_ session: Session, wait: Bool = true) {
        if !wait {
            ioQueue.async { [self] in saveSession(session) }
            return
        }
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

protocol Asking: AnyObject {
    func whereToSave(suggested: String, in directory: URL?, for window: NSWindow?, then reply: @escaping (URL?) -> Void)
    func whatToOpen(for window: NSWindow?, then reply: @escaping ([URL]) -> Void)
    func whetherToReplace(_ name: String, for window: NSWindow?, then reply: @escaping (Bool) -> Void)
    /// The page of `name` has not handed over its last edits while the window closes.
    /// Close without them (true), or keep waiting (false)?
    func whetherToCloseUnresponsive(_ name: String, for window: NSWindow?, then reply: @escaping (Bool) -> Void)
    func tell(_ message: String, detail: String, for window: NSWindow?)
    func inform(_ message: String, detail: String, for window: NSWindow?)
    func working(_ note: String?, cancel: (() -> Void)?)
    func whetherToUpdate(to version: String, from current: String, notes: [String], then reply: @escaping (Bool) -> Void)
}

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

    func whetherToCloseUnresponsive(_ name: String, for window: NSWindow?, then reply: @escaping (Bool) -> Void) {
        let alert = NSAlert()
        alert.alertStyle = .warning
        alert.messageText = "“\(name)” is not responding."
        alert.informativeText = "Its latest edits have not been saved yet. If you close it now, they are lost."
        alert.addButton(withTitle: "Keep Waiting")
        alert.addButton(withTitle: "Close Anyway")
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
            workingPanel?.finish()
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

private final class WorkingPanel: NSPanel {
    enum Phase: Equatable {
        case hidden
        case working
        case cancelling
    }

    private let note = NSTextField(labelWithString: "")
    private let button = NSButton(title: "Cancel", target: nil, action: nil)
    private var cancel: (() -> Void)?
    private(set) var phase: Phase = .hidden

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
        button.target = self
        button.action = #selector(callOff)
        button.keyEquivalent = "\u{1b}"
        button.sizeToFit()
        button.frame.origin = NSPoint(x: size.width - 14 - button.frame.width, y: 12)
        let content = NSView(frame: NSRect(origin: .zero, size: size))
        [spinner, note, button].forEach(content.addSubview)
        contentView = content
    }

    func show(_ text: String, cancel: (() -> Void)?) {
        switch phase {
        case .hidden, .working:
            phase = .working
            note.stringValue = text
            self.cancel = cancel
            button.isEnabled = true
        case .cancelling:
            break
        }
        if !isVisible { center() }
        makeKeyAndOrderFront(nil)
    }

    func finish() {
        phase = .hidden
        cancel = nil
        button.isEnabled = true
        close()
    }

    @objc private func callOff() {
        guard phase == .working else { return }
        phase = .cancelling
        button.isEnabled = false
        note.stringValue = "Cancelling…"
        let cancel = self.cancel
        self.cancel = nil
        cancel?()
    }
}
