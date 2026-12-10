import Foundation

// M5: the app's lifecycle, and M4: what to open again at launch. Both are pure, so they are
// unit-tested without AppKit (tests/swift/lifecycle_machines_test.swift).

/// Where the app is between launch and quit.
enum AppLifecycle: Equatable {
    /// Not launched yet: files handed over wait here.
    case preLaunch(waitingURLs: [URL])
    case running(scripted: Bool, inFlightCLI: Int)
    /// Quitting: no new CLI requests; the ones running finish before anything is flushed.
    case drainingCLI(scripted: Bool, inFlightCLI: Int)
    /// Every window is flushing for quit.
    case flushingQuit(scripted: Bool)
    case terminated

    static let initial = AppLifecycle.preLaunch(waitingURLs: [])

    var isRunning: Bool {
        if case .running = self { return true }
        return false
    }

    /// Quit has started: window teardown no longer drops windows from session.json.
    var isTerminating: Bool {
        switch self {
        case .drainingCLI, .flushingQuit, .terminated: return true
        case .preLaunch, .running: return false
        }
    }

    var isLaunched: Bool {
        if case .preLaunch = self { return false }
        return true
    }

    var scripted: Bool {
        switch self {
        case .running(let scripted, _), .drainingCLI(let scripted, _), .flushingQuit(let scripted): return scripted
        case .preLaunch, .terminated: return false
        }
    }

    var inFlightCLI: Int {
        switch self {
        case .running(_, let count), .drainingCLI(_, let count): return count
        case .preLaunch, .flushingQuit, .terminated: return 0
        }
    }

    /// A CLI request is taken only while the app runs (Finding 3).
    var acceptsControlRequest: Bool { isRunning }
}

enum AppEvent: Equatable {
    case openURLs([URL])
    case didFinishLaunching(scripted: Bool)
    case cliRequestStarted
    case cliRequestFinished
    case beginTerminate
    /// The CLI drain took longer than its safety cap: flush anyway.
    case drainTimedOut
    case quitFlushFinished(mayTerminate: Bool)
}

enum AppEffect: Equatable {
    /// Open these now.
    case open([URL])
    /// The files handed over before launch, to open after restoring.
    case openWaiting([URL])
    case acceptCLI
    case rejectCLI
    /// Every CLI request is done: flush every window and write the clean session.
    case beginFlushForQuit
    /// Wait for the running CLI requests (with a safety cap).
    case awaitCLIDrain
    case terminate
    /// Quit was called off: back to running, session written as unclean.
    case resume
}

extension AppLifecycle {
    /// Applies `event` and says what the delegate must do about it.
    @discardableResult
    mutating func apply(_ event: AppEvent) -> [AppEffect] {
        switch (self, event) {
        case (.preLaunch(let waiting), .openURLs(let urls)):
            self = .preLaunch(waitingURLs: waiting + urls)
            return []
        case (.running, .openURLs(let urls)):
            return [.open(urls)]
        case (_, .openURLs):
            return []
        case (.preLaunch(let waiting), .didFinishLaunching(let scripted)):
            self = .running(scripted: scripted, inFlightCLI: 0)
            return [.openWaiting(waiting)]
        case (_, .didFinishLaunching):
            return []
        case (.running(let scripted, let count), .cliRequestStarted):
            self = .running(scripted: scripted, inFlightCLI: count + 1)
            return [.acceptCLI]
        case (_, .cliRequestStarted):
            return [.rejectCLI]
        case (.running(let scripted, let count), .cliRequestFinished):
            self = .running(scripted: scripted, inFlightCLI: max(0, count - 1))
            return []
        case (.drainingCLI(let scripted, let count), .cliRequestFinished):
            let left = max(0, count - 1)
            guard left == 0 else {
                self = .drainingCLI(scripted: scripted, inFlightCLI: left)
                return []
            }
            self = .flushingQuit(scripted: scripted)
            return [.beginFlushForQuit]
        case (_, .cliRequestFinished):
            return []
        case (.running(let scripted, let count), .beginTerminate):
            guard count > 0 else {
                self = .flushingQuit(scripted: scripted)
                return [.beginFlushForQuit]
            }
            self = .drainingCLI(scripted: scripted, inFlightCLI: count)
            return [.awaitCLIDrain]
        case (_, .beginTerminate):
            return []
        case (.drainingCLI(let scripted, _), .drainTimedOut):
            self = .flushingQuit(scripted: scripted)
            return [.beginFlushForQuit]
        case (_, .drainTimedOut):
            return []
        case (.flushingQuit(let scripted), .quitFlushFinished(let may)):
            guard may else {
                self = .running(scripted: scripted, inFlightCLI: 0)
                return [.resume]
            }
            self = .terminated
            return [.terminate]
        case (_, .quitFlushFinished):
            return []
        }
    }
}

// MARK: - M4 restore planning

/// One window to open at launch.
enum RestoreStart: Equatable {
    case file(URL, text: String)
    case draft(Draft)
    case held(URL, draft: Draft, onDisk: String)
    /// `unexpected` when the last run did not quit cleanly (Finding 13).
    case recovered(Draft, unexpected: Bool)
}

struct RestorePlan: Equatable {
    var starts: [RestoreStart] = []
    /// Drafts to remove: already in their file, or empty.
    var discardDraftIDs: [String] = []
    /// Untitled drafts left over from a clean quit that were not open: kept, but closed.
    var closeDraftIDs: [String] = []
}

extension Draft: Equatable {
    static func == (a: Draft, b: Draft) -> Bool {
        a.id == b.id && a.text == b.text && a.name == b.name && a.path == b.path && a.closed == b.closed && a.held == b.held
    }
}

/// Works out which windows to open at launch from the saved session and the Drafts folder:
/// discarding drafts already in their file, never opening a document twice, and saying
/// whether recovered work comes from a crash. `readDisk` reads a file, nil if it cannot.
func planSessionRestore(session: Session?, drafts: [Draft], readDisk: (URL) -> String?) -> RestorePlan {
    let cleanExit = session?.clean ?? false
    let unexpected = !cleanExit
    var plan = RestorePlan()
    let byID = Dictionary(drafts.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
    var openedDraftIDs = Set<String>()
    var openedFiles = Set<URL>()
    let standard = { (path: String) in URL(fileURLWithPath: path).standardizedFileURL }
    let blank = { (draft: Draft) in draft.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }

    /// A draft that belongs to a file: the file if the draft adds nothing, else the draft.
    func restoreFileDraft(_ draft: Draft, at url: URL, skipIfOpen: Bool) {
        if let onDisk = readDisk(url) {
            if onDisk == draft.text {
                plan.discardDraftIDs.append(draft.id)
                if !openedFiles.contains(url) {
                    openedFiles.insert(url)
                    plan.starts.append(.file(url, text: onDisk))
                }
                return
            }
            if skipIfOpen && openedFiles.contains(url) { return }
            openedFiles.insert(url)
            plan.starts.append(draft.held ? .held(url, draft: draft, onDisk: onDisk) : .recovered(draft, unexpected: unexpected))
            return
        }
        if skipIfOpen && openedFiles.contains(url) { return }
        openedFiles.insert(url)
        plan.starts.append(.recovered(draft, unexpected: unexpected))
    }

    // 1. Windows open at the end of the previous run.
    for entry in session?.entries ?? [] {
        switch entry.kind {
        case .file:
            guard let path = entry.path else { continue }
            let url = standard(path)
            if openedFiles.contains(url) { continue }
            let matching = byID[entry.id] ?? drafts.first {
                !$0.closed && !openedDraftIDs.contains($0.id) && $0.path.map(standard) == url
            }
            if let draft = matching {
                openedDraftIDs.insert(draft.id)
                restoreFileDraft(draft, at: url, skipIfOpen: false)
            } else if let onDisk = readDisk(url) {
                openedFiles.insert(url)
                plan.starts.append(.file(url, text: onDisk))
            }
        case .draft:
            guard let draft = byID[entry.id], !openedDraftIDs.contains(draft.id), !draft.closed else { continue }
            openedDraftIDs.insert(draft.id)
            if let path = draft.path {
                restoreFileDraft(draft, at: standard(path), skipIfOpen: false)
            } else if !blank(draft) {
                plan.starts.append(.draft(draft))
            } else {
                plan.discardDraftIDs.append(draft.id)
            }
        }
    }

    // 2. Unclosed drafts the session does not list: from a crash, or from before sessions.
    for draft in drafts where !draft.closed && !openedDraftIDs.contains(draft.id) {
        if let path = draft.path {
            let url = standard(path)
            if let onDisk = readDisk(url), onDisk == draft.text {
                plan.discardDraftIDs.append(draft.id)
                continue
            }
            if openedFiles.contains(url) { continue }
            openedDraftIDs.insert(draft.id)
            restoreFileDraft(draft, at: url, skipIfOpen: true)
        } else if blank(draft) {
            plan.discardDraftIDs.append(draft.id)
        } else if cleanExit {
            // The app quit cleanly without this window open: it was closed, not lost. It
            // stays in Open Recent ▸ Drafts instead of coming back as crash recovery.
            plan.closeDraftIDs.append(draft.id)
        } else {
            openedDraftIDs.insert(draft.id)
            plan.starts.append(.recovered(draft, unexpected: true))
        }
    }
    return plan
}
