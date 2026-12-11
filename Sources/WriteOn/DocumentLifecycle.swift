import Foundation

// M3: one document window's lifecycle, as a pure value-type machine. The controller holds a
// `DocumentState`, feeds it `DocumentEvent`s and carries out the `DocumentEffect`s it gets
// back. Nothing here touches AppKit, WebKit or the disk, so every transition is unit-tested
// (tests/swift/lifecycle_machines_test.swift).
//
// The three parts of the state are the single source of truth:
// - `identity`: what the document is (untitled, recovered, a file). A file problem can only
//   exist for a file, so "no file, but conflicted" cannot be written down.
// - `persistence`: how far the disk has caught up with the page.
// - `lifecycle`: open, closing, closed with writes still queued, closed.

enum DocumentIdentity: Equatable {
    case untitled(hasDraft: Bool)
    case recovered(formerURL: URL?, unexpected: Bool)
    case file(URL)
}

enum FileProblem: String, Equatable {
    case held, missing, conflict, failed
}

enum Persistence: Equatable {
    case clean(revision: Int)
    case pending(revision: Int)
    case writing(generation: Int, revision: Int)
    case held(revision: Int)
    case missing(revision: Int)
    case conflict(revision: Int)
    case failed(revision: Int)

    var problem: FileProblem? {
        switch self {
        case .held: return .held
        case .missing: return .missing
        case .conflict: return .conflict
        case .failed: return .failed
        case .clean, .pending, .writing: return nil
        }
    }

    static func with(_ problem: FileProblem, revision: Int) -> Persistence {
        switch problem {
        case .held: return .held(revision: revision)
        case .missing: return .missing(revision: revision)
        case .conflict: return .conflict(revision: revision)
        case .failed: return .failed(revision: revision)
        }
    }
}

/// Where a close is. A close waits for in-flight CLI requests, then for the page's sealed
/// flush, then for that final write; it never gives up on a late flush answer by itself.
struct CloseState: Equatable {
    /// CLI requests on this window are still running; the page is asked once they drain.
    var drainingCLI = false
    /// The sealed flush has been asked for and not answered.
    var waitingForPage = false
    /// The page took more than 3 s; the person is asked whether to close without it.
    var timedOutPrompting = false
    /// The page answered and its final text is being written.
    var writingFinal = false
    /// The person chose to close without the page's last edits.
    var discarded = false
    /// The close has been carried out (window.close() asked for); nothing else may finish it.
    var completing = false
    var waiters = 0
}

enum Lifecycle: Equatable {
    case open
    case closing(CloseState)
    case closedPendingWrite
    case closed
}

enum WriteOutcome: Equatable {
    case saved
    case draftKept
    case draftDiscarded
    case problem(FileProblem)
}

enum DocumentEvent: Equatable {
    case heard(revision: Int?, dirty: Bool)
    /// A write was queued. Its generation is the state's `writeGeneration` afterward.
    case writeQueued(revision: Int?, closing: Bool)
    case writeFinished(generation: Int, revision: Int?, outcome: WriteOutcome, closing: Bool)
    case savedTo(URL, generation: Int)
    case saveFailed(generation: Int)
    case loaded(DocumentIdentity, Persistence)
    case cliStarted
    case cliFinished
    case cliDrainTimedOut
    case closeRequested
    /// The sealed close flush has not been answered in 3 s.
    case closeFlushTimedOut(pageReady: Bool)
    case closeFlushAnswered(needsWrite: Bool)
    case closeWriteDone
    case unresponsiveAnswered(discard: Bool)
    case pageTerminated
    case closeWaiterAdded
    case windowClosed
}

enum DocumentEffect: Equatable {
    case cancelAI
    case flushPage(seal: Bool)
    case askUnresponsive
    case dismissPrompt
    case writeFinal
    case markDraftClosed
    case completeClose
    case notifyWaiters
    case release
    case reject
    case accept
}

struct DocumentState: Equatable {
    var identity: DocumentIdentity
    var persistence: Persistence
    var lifecycle: Lifecycle = .open
    var latestPageRevision = 0
    var persistedRevision = 0
    var writeGeneration = 0
    var pendingWrites = 0
    var inFlightCLI = 0

    init(identity: DocumentIdentity, persistence: Persistence = .clean(revision: 0)) {
        self.identity = identity
        self.persistence = persistence
    }

    var fileURL: URL? {
        if case .file(let url) = identity { return url }
        return nil
    }

    var formerURL: URL? {
        if case .recovered(let url, _) = identity { return url }
        return nil
    }

    var dirty: Bool {
        if case .clean = persistence { return false }
        return true
    }

    var hasDraft: Bool {
        switch identity {
        case .untitled(let hasDraft): return hasDraft
        case .recovered: return true
        case .file: return persistence.problem != nil
        }
    }

    /// "held", "missing", "conflict" or "failed" when the file could not take the text.
    var autosaveProblem: String? {
        guard case .file = identity else { return nil }
        return persistence.problem?.rawValue
    }

    var isOpen: Bool { lifecycle == .open }

    var isClosing: Bool {
        if case .closing = lifecycle { return true }
        return false
    }

    var isClosed: Bool { lifecycle == .closed || lifecycle == .closedPendingWrite }

    var isPristine: Bool {
        guard isOpen, case .untitled(hasDraft: false) = identity else { return false }
        return !dirty
    }

    var nothingOwed: Bool { persistedRevision >= latestPageRevision && !dirty }

    var closeState: CloseState? {
        if case .closing(let close) = lifecycle { return close }
        return nil
    }

    @discardableResult
    mutating func apply(_ event: DocumentEvent) -> [DocumentEffect] {
        switch event {
        case .heard(let revision, let pageDirty):
            return heard(revision: revision, pageDirty: pageDirty)
        case .writeQueued(let revision, _):
            writeGeneration += 1
            pendingWrites += 1
            if let revision { latestPageRevision = max(latestPageRevision, revision) }
            if persistence.problem == nil {
                persistence = .writing(generation: writeGeneration, revision: revision ?? latestPageRevision)
            }
            return []
        case .writeFinished(let generation, let revision, let outcome, let closing):
            return writeFinished(generation: generation, revision: revision, outcome: outcome, closing: closing)
        case .savedTo(let url, let generation):
            pendingWrites = max(0, pendingWrites - 1)
            identity = .file(url)
            if generation == writeGeneration {
                persistedRevision = max(persistedRevision, latestPageRevision)
                persistence = .clean(revision: latestPageRevision)
            } else {
                persistence = .pending(revision: latestPageRevision)
            }
            return drained()
        case .saveFailed(let generation):
            pendingWrites = max(0, pendingWrites - 1)
            if generation == writeGeneration, case .writing = persistence {
                persistence = .pending(revision: latestPageRevision)
            }
            return drained()
        case .loaded(let nextIdentity, let nextPersistence):
            guard isOpen else { return [.reject] }
            identity = nextIdentity
            persistence = nextPersistence
            writeGeneration += 1
            if case .clean = nextPersistence { persistedRevision = latestPageRevision }
            return []
        case .cliStarted:
            guard isOpen else { return [.reject] }
            inFlightCLI += 1
            return [.accept]
        case .cliFinished:
            inFlightCLI = max(0, inFlightCLI - 1)
            guard inFlightCLI == 0, var close = closeState, close.drainingCLI else { return [] }
            close.drainingCLI = false
            close.waitingForPage = true
            lifecycle = .closing(close)
            return [.flushPage(seal: true)]
        case .cliDrainTimedOut:
            guard var close = closeState, close.drainingCLI else { return [] }
            close.drainingCLI = false
            close.waitingForPage = true
            lifecycle = .closing(close)
            return [.flushPage(seal: true)]
        case .closeRequested:
            guard isOpen else { return [] }
            var close = CloseState()
            if inFlightCLI > 0 {
                close.drainingCLI = true
                lifecycle = .closing(close)
                return [.cancelAI]
            }
            close.waitingForPage = true
            lifecycle = .closing(close)
            return [.cancelAI, .flushPage(seal: true)]
        case .closeFlushTimedOut(let pageReady):
            guard var close = closeState, close.waitingForPage, !close.completing else { return [] }
            if !pageReady || nothingOwed { return complete(&close) }
            guard !close.timedOutPrompting else { return [] }
            close.timedOutPrompting = true
            lifecycle = .closing(close)
            return [.askUnresponsive]
        case .closeFlushAnswered(let needsWrite):
            guard var close = closeState, !close.completing, !close.discarded, !close.writingFinal else { return [] }
            let prompting = close.timedOutPrompting
            close.waitingForPage = false
            close.timedOutPrompting = false
            var effects: [DocumentEffect] = prompting ? [.dismissPrompt] : []
            if needsWrite {
                close.writingFinal = true
                lifecycle = .closing(close)
                effects.append(.writeFinal)
                return effects
            }
            return effects + complete(&close)
        case .closeWriteDone:
            guard var close = closeState, close.writingFinal, !close.completing else { return [] }
            close.writingFinal = false
            return complete(&close, wroteClosedDraft: true)
        case .unresponsiveAnswered(let discard):
            guard var close = closeState, close.timedOutPrompting, !close.completing else { return [] }
            close.timedOutPrompting = false
            guard discard else {
                lifecycle = .closing(close)
                return []
            }
            close.discarded = true
            return complete(&close)
        case .pageTerminated:
            guard var close = closeState, !close.completing, !close.writingFinal else { return [] }
            let prompting = close.timedOutPrompting
            close.timedOutPrompting = false
            return (prompting ? [.dismissPrompt] : []) + complete(&close)
        case .closeWaiterAdded:
            guard var close = closeState else { return isClosed ? [.notifyWaiters] : [] }
            close.waiters += 1
            lifecycle = .closing(close)
            return []
        case .windowClosed:
            guard !isClosed else { return [] }
            inFlightCLI = 0
            if pendingWrites > 0 {
                lifecycle = .closedPendingWrite
                return []
            }
            lifecycle = .closed
            return [.release]
        }
    }

    private mutating func heard(revision: Int?, pageDirty: Bool) -> [DocumentEffect] {
        let rev = revision ?? latestPageRevision
        latestPageRevision = max(latestPageRevision, rev)
        guard persistence.problem == nil else { return [] }
        if pageDirty {
            if case .clean = persistence { persistence = .pending(revision: latestPageRevision) }
            return []
        }
        if case .recovered = identity { return [] }
        if case .pending = persistence, rev >= latestPageRevision {
            persistedRevision = max(persistedRevision, rev)
            persistence = .clean(revision: rev)
        }
        return []
    }

    private mutating func writeFinished(generation: Int, revision: Int?, outcome: WriteOutcome, closing: Bool) -> [DocumentEffect] {
        pendingWrites = max(0, pendingWrites - 1)
        let closeOwns = isClosing && !closing
        guard generation == writeGeneration, !closeOwns, !(isClosed && !closing) else { return drained() }
        let written = revision ?? latestPageRevision
        let caughtUp = written >= latestPageRevision
        let settled: Persistence = caughtUp ? .clean(revision: written) : .pending(revision: latestPageRevision)
        switch outcome {
        case .saved, .draftKept, .draftDiscarded:
            persistedRevision = max(persistedRevision, written)
        case .problem:
            break
        }
        switch outcome {
        case .saved:
            if case .file = identity { persistence = settled }
        case .draftKept:
            switch identity {
            case .untitled, .recovered(formerURL: nil, _):
                identity = .untitled(hasDraft: true)
                persistence = settled
            case .recovered:
                persistence = .pending(revision: latestPageRevision)
            case .file:
                break
            }
        case .draftDiscarded:
            if case .file = identity { break }
            identity = .untitled(hasDraft: false)
            persistence = settled
        case .problem(let problem):
            if case .file = identity { persistence = .with(problem, revision: latestPageRevision) }
        }
        return drained()
    }

    private mutating func complete(_ close: inout CloseState, wroteClosedDraft: Bool = false) -> [DocumentEffect] {
        close.completing = true
        close.waitingForPage = false
        let waiters = close.waiters
        close.waiters = 0
        lifecycle = .closing(close)
        var effects: [DocumentEffect] = wroteClosedDraft ? [] : [.markDraftClosed]
        effects.append(.completeClose)
        if waiters > 0 { effects.append(.notifyWaiters) }
        return effects
    }

    private mutating func drained() -> [DocumentEffect] {
        guard pendingWrites == 0, lifecycle == .closedPendingWrite else { return [] }
        lifecycle = .closed
        return [.release]
    }
}
