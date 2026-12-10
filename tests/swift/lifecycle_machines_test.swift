import Foundation

// Transition tests for the pure lifecycle machines: DocumentLifecycle.swift (M3) and
// AppLifecycle.swift (M4, M5). Built and run by tests/unit/swift-machines.test.js.

var failures: [String] = []
var checks = 0

func expect(_ condition: Bool, _ message: String, line: Int = #line) {
    checks += 1
    if !condition { failures.append("line \(line): \(message)") }
}

func expectEqual<T: Equatable>(_ actual: T, _ expected: T, _ message: String, line: Int = #line) {
    checks += 1
    if actual != expected { failures.append("line \(line): \(message): expected \(expected), got \(actual)") }
}

let fileA = URL(fileURLWithPath: "/tmp/writeon-tests/a.md")
let fileB = URL(fileURLWithPath: "/tmp/writeon-tests/b.md")

func untitled() -> DocumentState { DocumentState(identity: .untitled(hasDraft: false)) }
func onFile(_ url: URL = fileA) -> DocumentState { DocumentState(identity: .file(url)) }

// MARK: - M3 identity and derived state

func testDerivedState() {
    let blank = untitled()
    expect(blank.isPristine, "a blank untitled window is pristine")
    expect(!blank.dirty && !blank.hasDraft && blank.fileURL == nil, "a blank window has nothing")

    var file = onFile()
    expectEqual(file.fileURL, fileA, "file identity gives its URL")
    expect(!file.isPristine, "a file window is never pristine")
    file.persistence = .conflict(revision: 3)
    expectEqual(file.autosaveProblem, "conflict", "a conflict is a file problem")
    expect(file.hasDraft && file.dirty, "a file problem keeps a draft and is dirty")

    let recovered = DocumentState(identity: .recovered(formerURL: fileB, unexpected: false), persistence: .pending(revision: 0))
    expectEqual(recovered.formerURL, fileB, "recovered keeps its former URL")
    expect(recovered.hasDraft, "recovered always has a draft")
    expectEqual(recovered.autosaveProblem, nil, "no file problem without a file")
    expect(!recovered.isPristine, "recovered is not pristine")

    var drafted = untitled()
    drafted.identity = .untitled(hasDraft: true)
    expect(!drafted.isPristine, "an untitled window with a draft is not pristine")

    for problem in [FileProblem.held, .missing, .conflict, .failed] {
        expectEqual(Persistence.with(problem, revision: 2).problem, problem, "persistence round-trips \(problem)")
    }
}

// MARK: - F2 / F20: closing and closed windows are never pristine

func testPristineRequiresOpen() {
    var s = untitled()
    let effects = s.apply(.closeRequested)
    expectEqual(effects, [.cancelAI, .flushPage(seal: true)], "close cancels AI (F7) and asks for a sealed flush")
    expect(s.isClosing && !s.isOpen, "close enters closing")
    expect(!s.isPristine, "a closing window is not pristine (F2)")
    expectEqual(s.apply(.loaded(.file(fileA), .clean(revision: 0))), [.reject], "nothing loads into a closing window (F20)")
    expectEqual(s.fileURL, nil, "the closing window kept its identity")
    _ = s.apply(.closeFlushAnswered(needsWrite: false))
    _ = s.apply(.windowClosed)
    expectEqual(s.lifecycle, .closed, "closed")
    expect(!s.isPristine, "a closed window is not pristine (F2)")
    expectEqual(s.apply(.cliStarted), [.reject], "a closed window takes no CLI request (F20)")
}

// MARK: - F6: revision ordering

func testRevisionOrdering() {
    var s = onFile()
    s.apply(.heard(revision: 1, dirty: true))
    expectEqual(s.persistence, .pending(revision: 1), "an edit makes the file pending")
    s.apply(.writeQueued(revision: 1, closing: false))
    let gen = s.writeGeneration
    expectEqual(s.persistence, .writing(generation: gen, revision: 1), "a queued write is writing")
    s.apply(.heard(revision: 2, dirty: true))
    expectEqual(s.latestPageRevision, 2, "doc.state advances the latest revision")
    s.apply(.writeFinished(generation: gen, revision: 1, outcome: .saved, closing: false))
    expect(s.dirty, "an older write does not make a newer edit look clean (F6)")
    expectEqual(s.persistence, .pending(revision: 2), "still pending at the newer revision")
    expectEqual(s.persistedRevision, 1, "revision 1 reached the disk, though the page is at 2")

    s.apply(.writeQueued(revision: 2, closing: false))
    s.apply(.writeFinished(generation: s.writeGeneration, revision: 2, outcome: .saved, closing: false))
    expectEqual(s.persistence, .clean(revision: 2), "a caught-up write is clean")
    expectEqual(s.persistedRevision, 2, "persisted revision advances")

    // A stale completion after a newer write changes nothing.
    s.apply(.heard(revision: 3, dirty: true))
    s.apply(.writeQueued(revision: 3, closing: false))
    let stale = s.writeGeneration
    s.apply(.writeQueued(revision: 3, closing: false))
    s.apply(.writeFinished(generation: stale, revision: 3, outcome: .problem(.failed), closing: false))
    expectEqual(s.autosaveProblem, nil, "a stale failure is ignored")
    expectEqual(s.pendingWrites, 1, "one write still out")

    // Revisions never go backward.
    s.apply(.heard(revision: 1, dirty: true))
    expectEqual(s.latestPageRevision, 3, "an older doc.state does not lower the revision")
}

func testSaveFailedAndPartialCatchUp() {
    var s = onFile()
    s.apply(.heard(revision: 1, dirty: true))
    s.apply(.writeQueued(revision: 1, closing: false))
    let gen = s.writeGeneration
    expectEqual(s.apply(.saveFailed(generation: gen)), [], "a failed save on an open window does nothing else")
    expectEqual(s.pendingWrites, 0, "a failed save is no longer pending")
    expectEqual(s.persistence, .pending(revision: 1), "a failed save leaves the edit pending")

    // A failed save on a window closed with writes queued still lets it go.
    var c = untitled()
    c.apply(.heard(revision: 1, dirty: true))
    c.apply(.writeQueued(revision: 1, closing: false))
    c.apply(.closeRequested)
    c.apply(.closeFlushAnswered(needsWrite: false))
    expectEqual(c.apply(.windowClosed), [], "closed with a write queued")
    expectEqual(c.lifecycle, .closedPendingWrite, "kept alive for the write")
    expectEqual(c.apply(.saveFailed(generation: c.writeGeneration)), [.release], "the failed save drains it")

    // Partial catch-up: a draft write of revision 2 while the page is at 3.
    var u = untitled()
    u.apply(.heard(revision: 3, dirty: true))
    u.apply(.writeQueued(revision: 2, closing: false))
    u.apply(.writeFinished(generation: u.writeGeneration, revision: 2, outcome: .draftKept, closing: false))
    expectEqual(u.persistedRevision, 2, "the written revision is persisted")
    expect(u.dirty, "still dirty: revision 3 is not written")
}

func testUndoBackToSaved() {
    var s = onFile()
    s.apply(.heard(revision: 1, dirty: true))
    s.apply(.heard(revision: 2, dirty: false))
    expectEqual(s.persistence, .clean(revision: 2), "undo back to saved text clears dirty (F6)")
    expectEqual(s.persistedRevision, 2, "persisted revision follows")

    var late = onFile()
    late.apply(.heard(revision: 3, dirty: true))
    late.apply(.heard(revision: 2, dirty: false))
    expect(late.dirty, "a not-dirty report older than the latest revision does not clear dirty")

    var problem = onFile()
    problem.persistence = .conflict(revision: 1)
    problem.apply(.heard(revision: 2, dirty: false))
    expectEqual(problem.persistence, .conflict(revision: 1), "a file problem is not cleared by the page")

    var recovered = DocumentState(identity: .recovered(formerURL: fileA, unexpected: true), persistence: .pending(revision: 0))
    recovered.apply(.heard(revision: 1, dirty: false))
    expect(recovered.dirty, "recovered work stays owed to its file")
}

func testWriteOutcomes() {
    var s = onFile()
    for (problem, name) in [(FileProblem.missing, "missing"), (.conflict, "conflict"), (.failed, "failed"), (.held, "held")] {
        s.apply(.heard(revision: s.latestPageRevision + 1, dirty: true))
        s.apply(.writeQueued(revision: s.latestPageRevision, closing: false))
        s.apply(.writeFinished(generation: s.writeGeneration, revision: s.latestPageRevision, outcome: .problem(problem), closing: false))
        expectEqual(s.autosaveProblem, name, "\(name) is recorded")
        expect(s.hasDraft && s.dirty, "\(name) keeps a draft")
        s.persistence = .clean(revision: s.latestPageRevision)
    }

    var u = untitled()
    u.apply(.heard(revision: 1, dirty: true))
    u.apply(.writeQueued(revision: 1, closing: false))
    u.apply(.writeFinished(generation: u.writeGeneration, revision: 1, outcome: .draftKept, closing: false))
    expectEqual(u.identity, .untitled(hasDraft: true), "an untitled draft is kept")
    expect(!u.dirty, "a kept untitled draft is clean")
    u.apply(.heard(revision: 2, dirty: true))
    u.apply(.writeQueued(revision: 2, closing: false))
    u.apply(.writeFinished(generation: u.writeGeneration, revision: 2, outcome: .draftDiscarded, closing: false))
    expectEqual(u.identity, .untitled(hasDraft: false), "an emptied draft is discarded")
    expect(u.isPristine, "and the window is pristine again")

    var r = DocumentState(identity: .recovered(formerURL: fileA, unexpected: true), persistence: .pending(revision: 0))
    r.apply(.writeQueued(revision: 1, closing: false))
    r.apply(.writeFinished(generation: r.writeGeneration, revision: 1, outcome: .draftKept, closing: false))
    expect(r.dirty && r.formerURL == fileA, "recovered work kept as a draft stays dirty")

    var saved = DocumentState(identity: .recovered(formerURL: fileA, unexpected: true), persistence: .pending(revision: 4))
    saved.latestPageRevision = 4
    saved.apply(.writeQueued(revision: 4, closing: false))
    saved.apply(.savedTo(fileB, generation: saved.writeGeneration))
    expectEqual(saved.identity, .file(fileB), "Save As makes it a file")
    expectEqual(saved.persistence, .clean(revision: 4), "and clean")
}

func testLoaded() {
    var s = untitled()
    let before = s.writeGeneration
    s.apply(.loaded(.file(fileA), .clean(revision: 0)))
    expectEqual(s.fileURL, fileA, "a file loads into a pristine window")
    expect(s.writeGeneration > before, "loading bumps the generation so older writes are stale")
    s.apply(.loaded(.recovered(formerURL: fileB, unexpected: false), .pending(revision: 0)))
    expect(s.dirty && s.hasDraft, "a recovered draft loads dirty")
}

// MARK: - F1 / F7: close never drops a late flush answer

func testCloseHappyPath() {
    var s = untitled()
    s.apply(.heard(revision: 1, dirty: true))
    s.apply(.closeRequested)
    expectEqual(s.apply(.closeFlushAnswered(needsWrite: true)), [.writeFinal], "an answered flush is written")
    expect(s.closeState?.writingFinal == true, "writing the final text")
    s.apply(.writeQueued(revision: 1, closing: true))
    s.apply(.writeFinished(generation: s.writeGeneration, revision: 1, outcome: .draftKept, closing: true))
    expectEqual(s.apply(.closeWriteDone), [.completeClose], "the closing write marked the draft closed itself")
    expectEqual(s.apply(.windowClosed), [.release], "nothing queued: released at once")
}

func testCloseNothingToWrite() {
    var s = onFile()
    s.apply(.closeRequested)
    expectEqual(s.apply(.closeFlushAnswered(needsWrite: false)), [.markDraftClosed, .completeClose], "nothing to write: close (F12 mark)")
    expectEqual(s.apply(.closeFlushAnswered(needsWrite: true)), [], "a second answer after completion is ignored")
}

func testCloseTimeoutPaths() {
    var dead = untitled()
    dead.apply(.heard(revision: 1, dirty: true))
    dead.apply(.closeRequested)
    expectEqual(dead.apply(.closeFlushTimedOut(pageReady: false)), [.markDraftClosed, .completeClose], "no page: close and mark draft closed (F12)")

    var owesNothing = untitled()
    owesNothing.apply(.closeRequested)
    expectEqual(owesNothing.apply(.closeFlushTimedOut(pageReady: true)), [.markDraftClosed, .completeClose], "nothing owed: close without asking")

    var slow = untitled()
    slow.apply(.heard(revision: 2, dirty: true))
    slow.apply(.closeRequested)
    expectEqual(slow.apply(.closeFlushTimedOut(pageReady: true)), [.askUnresponsive], "edits owed: ask the person (F1)")
    expectEqual(slow.apply(.closeFlushTimedOut(pageReady: true)), [], "asked only once")
    expectEqual(slow.apply(.closeFlushAnswered(needsWrite: true)), [.dismissPrompt, .writeFinal], "a late answer dismisses the prompt and is written (F1)")
    expectEqual(slow.apply(.unresponsiveAnswered(discard: true)), [], "a discard after the late answer changes nothing")
    expectEqual(slow.closeState?.discarded, false, "not discarded")

    var wait = untitled()
    wait.apply(.heard(revision: 2, dirty: true))
    wait.apply(.closeRequested)
    wait.apply(.closeFlushTimedOut(pageReady: true))
    expectEqual(wait.apply(.unresponsiveAnswered(discard: false)), [], "Keep Waiting stays closing")
    expect(wait.isClosing, "still closing")
    expectEqual(wait.apply(.closeFlushAnswered(needsWrite: true)), [.writeFinal], "the answer that comes after Keep Waiting is written")

    var discard = untitled()
    discard.apply(.heard(revision: 2, dirty: true))
    discard.apply(.closeRequested)
    discard.apply(.closeFlushTimedOut(pageReady: true))
    expectEqual(discard.apply(.unresponsiveAnswered(discard: true)), [.markDraftClosed, .completeClose], "Close Anyway marks the draft closed (F12)")
    expectEqual(discard.closeState?.discarded, true, "discarded")
    expectEqual(discard.apply(.closeFlushAnswered(needsWrite: true)), [], "an answer after discard is ignored")

    var crashed = untitled()
    crashed.apply(.heard(revision: 2, dirty: true))
    crashed.apply(.closeRequested)
    crashed.apply(.closeFlushTimedOut(pageReady: true))
    expectEqual(crashed.apply(.pageTerminated), [.dismissPrompt, .markDraftClosed, .completeClose], "a page crash while asking closes (F12)")

    var open = untitled()
    expectEqual(open.apply(.pageTerminated), [], "a page crash on an open window is the controller's reload, not a close")
    expect(open.isOpen, "still open")
}

func testCloseWaitsForCLI() {
    var s = onFile()
    expectEqual(s.apply(.cliStarted), [.accept], "a CLI request starts")
    expectEqual(s.apply(.closeRequested), [.cancelAI], "close waits for CLI before flushing (F3)")
    expect(s.closeState?.drainingCLI == true, "draining CLI")
    expectEqual(s.apply(.cliStarted), [.reject], "no new CLI request while closing")
    expectEqual(s.apply(.cliFinished), [.flushPage(seal: true)], "the last CLI request lets the flush go")

    var capped = onFile()
    capped.apply(.cliStarted)
    capped.apply(.closeRequested)
    expectEqual(capped.apply(.cliDrainTimedOut), [.flushPage(seal: true)], "the safety cap flushes anyway")
    expectEqual(capped.apply(.cliFinished), [], "a late finish does not flush twice")
    expectEqual(capped.apply(.closeRequested), [], "a second close request is ignored")
}

func testCloseWaiters() {
    var s = untitled()
    s.apply(.closeRequested)
    s.apply(.closeWaiterAdded)
    s.apply(.closeWaiterAdded)
    expectEqual(s.closeState?.waiters, 2, "two flushes wait on the close")
    expectEqual(s.apply(.closeFlushAnswered(needsWrite: false)), [.markDraftClosed, .completeClose, .notifyWaiters], "waiters run on completion")
    s.apply(.windowClosed)
    expectEqual(s.apply(.closeWaiterAdded), [.notifyWaiters], "a waiter after close runs at once")
    var open = untitled()
    expectEqual(open.apply(.closeWaiterAdded), [], "an open window has no close to wait on")
}

// MARK: - F11: the controller outlives its queued writes

func testClosedPendingWrite() {
    var s = untitled()
    s.apply(.heard(revision: 1, dirty: true))
    s.apply(.writeQueued(revision: 1, closing: false))
    s.apply(.closeRequested)
    s.apply(.closeFlushAnswered(needsWrite: true))
    s.apply(.writeQueued(revision: 1, closing: true))
    let gen = s.writeGeneration
    s.apply(.closeWriteDone)
    expectEqual(s.apply(.windowClosed), [], "writes still queued: not released")
    expectEqual(s.lifecycle, .closedPendingWrite, "closed with writes pending (F11)")
    expect(s.isClosed && !s.isOpen && !s.isPristine, "closed-pending is closed, not open, not pristine")
    expectEqual(s.apply(.writeFinished(generation: gen - 1, revision: 1, outcome: .draftKept, closing: false)), [], "one write left")
    expectEqual(s.lifecycle, .closedPendingWrite, "still retained")
    expectEqual(s.apply(.writeFinished(generation: gen, revision: 1, outcome: .draftKept, closing: true)), [.release], "the last write releases it")
    expectEqual(s.lifecycle, .closed, "closed")
    expectEqual(s.apply(.windowClosed), [], "closing twice does nothing")

    var saveAs = untitled()
    saveAs.apply(.writeQueued(revision: 0, closing: false))
    saveAs.apply(.closeRequested)
    saveAs.apply(.closeFlushTimedOut(pageReady: false))
    saveAs.apply(.windowClosed)
    expectEqual(saveAs.apply(.savedTo(fileA, generation: saveAs.writeGeneration)), [.release], "a Save As write also releases")
}

func testWriteDuringClose() {
    var s = onFile()
    s.apply(.heard(revision: 1, dirty: true))
    s.apply(.writeQueued(revision: 1, closing: false))
    let ordinary = s.writeGeneration
    s.apply(.closeRequested)
    s.apply(.writeFinished(generation: ordinary, revision: 1, outcome: .problem(.failed), closing: false))
    expectEqual(s.autosaveProblem, nil, "an ordinary write landing during close does not change state")
    expectEqual(s.pendingWrites, 0, "but it is counted back")
}

// MARK: - M5

func testAppLaunch() {
    var app = AppLifecycle.initial
    expect(!app.isLaunched && !app.acceptsControlRequest, "pre-launch takes nothing")
    expectEqual(app.apply(.openURLs([fileA])), [], "files before launch wait")
    app.apply(.openURLs([fileB]))
    expectEqual(app, .preLaunch(waitingURLs: [fileA, fileB]), "both wait in order")
    expectEqual(app.apply(.didFinishLaunching(scripted: true)), [.openWaiting([fileA, fileB])], "launch opens them")
    expectEqual(app, .running(scripted: true, inFlightCLI: 0), "running, scripted")
    expect(app.scripted && app.isLaunched && !app.isTerminating, "derived state")
    expectEqual(app.apply(.openURLs([fileA])), [.open([fileA])], "files after launch open at once")
    expectEqual(app.apply(.didFinishLaunching(scripted: false)), [], "launch happens once")
}

func testAppQuitWithoutCLI() {
    var app = AppLifecycle.running(scripted: false, inFlightCLI: 0)
    expectEqual(app.apply(.beginTerminate), [.beginFlushForQuit], "no CLI: flush at once")
    expectEqual(app, .flushingQuit(scripted: false), "flushing")
    expect(app.isTerminating && !app.acceptsControlRequest, "no CLI during flush (F3)")
    expectEqual(app.apply(.cliRequestStarted), [.rejectCLI], "a CLI request during flush is refused (F3)")
    expectEqual(app.apply(.beginTerminate), [], "quit twice does nothing")
    expectEqual(app.apply(.quitFlushFinished(mayTerminate: true)), [.terminate], "then terminate")
    expectEqual(app, .terminated, "terminated")
    expectEqual(app.apply(.cliRequestStarted), [.rejectCLI], "terminated refuses CLI")
    expectEqual(app.apply(.openURLs([fileA])), [], "terminated opens nothing")
}

func testAppQuitDrainsCLI() {
    var app = AppLifecycle.running(scripted: true, inFlightCLI: 0)
    expectEqual(app.apply(.cliRequestStarted), [.acceptCLI], "accepted while running")
    app.apply(.cliRequestStarted)
    expectEqual(app.inFlightCLI, 2, "two in flight")
    expectEqual(app.apply(.beginTerminate), [.awaitCLIDrain], "quit waits for CLI (F3)")
    expectEqual(app, .drainingCLI(scripted: true, inFlightCLI: 2), "draining")
    expectEqual(app.apply(.cliRequestStarted), [.rejectCLI], "new CLI refused while draining (F3)")
    expectEqual(app.apply(.cliRequestFinished), [], "one left: still draining")
    expectEqual(app.apply(.cliRequestFinished), [.beginFlushForQuit], "the last one starts the flush, after the mutation (F3)")
    expectEqual(app.apply(.cliRequestFinished), [], "a stray finish does nothing")
    expectEqual(app.apply(.quitFlushFinished(mayTerminate: false)), [.resume], "quit called off: running again")
    expectEqual(app, .running(scripted: true, inFlightCLI: 0), "running")
    expectEqual(app.apply(.cliRequestStarted), [.acceptCLI], "and CLI is taken again")

    var capped = AppLifecycle.running(scripted: false, inFlightCLI: 0)
    capped.apply(.cliRequestStarted)
    capped.apply(.beginTerminate)
    expectEqual(capped.apply(.drainTimedOut), [.beginFlushForQuit], "the safety cap flushes anyway")
    expectEqual(capped.apply(.cliRequestFinished), [], "a late finish does not flush twice")
    expectEqual(capped.apply(.drainTimedOut), [], "the cap fires once")

    var running = AppLifecycle.running(scripted: false, inFlightCLI: 1)
    running.apply(.cliRequestFinished)
    running.apply(.cliRequestFinished)
    expectEqual(running.inFlightCLI, 0, "the count never goes below zero")
    expectEqual(running.apply(.quitFlushFinished(mayTerminate: true)), [], "no flush to finish while running")
    expectEqual(running.apply(.drainTimedOut), [], "no drain while running")
}

// MARK: - M4 / F13

func draft(_ id: String, _ text: String, path: URL? = nil, closed: Bool = false, held: Bool = false) -> Draft {
    Draft(id: id, text: text, name: id, path: path?.path, closed: closed, held: held)
}

func testRestoreClean() {
    let fallback = draft("f1", "edited", path: fileA)
    let session = Session(entries: [SessionEntry(kind: .file, id: "f1", path: fileA.path)], clean: true)
    let plan = planSessionRestore(session: session, drafts: [fallback], readDisk: { _ in "on disk" })
    expectEqual(plan.starts, [.recovered(fallback, unexpected: false)], "after a clean quit a fallback is not 'quit unexpectedly' (F13)")

    let crash = planSessionRestore(session: Session(entries: session.entries, clean: false), drafts: [fallback], readDisk: { _ in "on disk" })
    expectEqual(crash.starts, [.recovered(fallback, unexpected: true)], "after a crash it is (F13)")

    let legacy = planSessionRestore(session: nil, drafts: [fallback], readDisk: { _ in "on disk" })
    expectEqual(legacy.starts, [.recovered(fallback, unexpected: true)], "no session: treated as unexpected")
}

func testRestoreUnlistedUntitled() {
    let ghost = draft("u1", "words")
    let clean = planSessionRestore(session: Session(entries: [], clean: true), drafts: [ghost], readDisk: { _ in nil })
    expectEqual(clean.starts, [], "after a clean quit an unlisted untitled draft does not come back")
    expectEqual(clean.closeDraftIDs, ["u1"], "it is marked closed instead")

    let crash = planSessionRestore(session: Session(entries: [], clean: false), drafts: [ghost], readDisk: { _ in nil })
    expectEqual(crash.starts, [.recovered(ghost, unexpected: true)], "after a crash it is recovered")

    let legacy = planSessionRestore(session: nil, drafts: [ghost, draft("e", "  \n")], readDisk: { _ in nil })
    expectEqual(legacy.starts, [.recovered(ghost, unexpected: true)], "legacy drafts are recovered")
    expectEqual(legacy.discardDraftIDs, ["e"], "empty drafts are discarded")
}

func testRestoreSessionEntries() {
    let untitledDraft = draft("d1", "kept")
    let closedDraft = draft("d2", "gone", closed: true)
    let emptyDraft = draft("d3", " ")
    let sameAsDisk = draft("d4", "same", path: fileB)
    let heldDraft = draft("h1", "held text", path: fileA, held: true)
    let session = Session(entries: [
        SessionEntry(kind: .draft, id: "d1", path: nil),
        SessionEntry(kind: .draft, id: "d2", path: nil),
        SessionEntry(kind: .draft, id: "d3", path: nil),
        SessionEntry(kind: .draft, id: "d4", path: nil),
        SessionEntry(kind: .file, id: "h1", path: fileA.path),
        SessionEntry(kind: .file, id: "x", path: fileA.path),
    ], clean: true)
    let disk = [fileA.standardizedFileURL: "a on disk", fileB.standardizedFileURL: "same"]
    let plan = planSessionRestore(session: session, drafts: [untitledDraft, closedDraft, emptyDraft, sameAsDisk, heldDraft], readDisk: { disk[$0] })
    expectEqual(plan.starts, [
        .draft(untitledDraft),
        .file(fileB.standardizedFileURL, text: "same"),
        .held(fileA.standardizedFileURL, draft: heldDraft, onDisk: "a on disk"),
    ], "drafts, a draft equal to its file, and a held draft; a file is never opened twice")
    expectEqual(plan.discardDraftIDs, ["d3", "d4"], "empty and already-saved drafts are discarded")
    expectEqual(plan.closeDraftIDs, [], "closed drafts stay as they are")

    let plain = planSessionRestore(session: Session(entries: [SessionEntry(kind: .file, id: "z", path: fileB.path)], clean: false), drafts: [], readDisk: { disk[$0] })
    expectEqual(plain.starts, [.file(fileB.standardizedFileURL, text: "same")], "a plain file entry opens the file")

    let missingFile = planSessionRestore(session: Session(entries: [SessionEntry(kind: .file, id: "z", path: fileB.path)], clean: false), drafts: [], readDisk: { _ in nil })
    expectEqual(missingFile.starts, [], "an unreadable file with no draft is skipped")

    let orphan = draft("o1", "orphan", path: fileB)
    let unreadable = planSessionRestore(session: Session(entries: [], clean: true), drafts: [orphan], readDisk: { _ in nil })
    expectEqual(unreadable.starts, [.recovered(orphan, unexpected: false)], "a fallback whose file is gone is recovered, not unexpected after a clean quit")

    let dup = planSessionRestore(session: Session(entries: [SessionEntry(kind: .file, id: "z", path: fileA.path)], clean: false), drafts: [draft("o2", "other", path: fileA)], readDisk: { disk[$0] })
    expectEqual(dup.starts, [.recovered(draft("o2", "other", path: fileA), unexpected: true)], "an unlisted fallback matched by path takes the file's place")
}

@main
struct LifecycleMachinesTest {
    static func main() {
        testDerivedState()
        testPristineRequiresOpen()
        testRevisionOrdering()
        testSaveFailedAndPartialCatchUp()
        testUndoBackToSaved()
        testWriteOutcomes()
        testLoaded()
        testCloseHappyPath()
        testCloseNothingToWrite()
        testCloseTimeoutPaths()
        testCloseWaitsForCLI()
        testCloseWaiters()
        testClosedPendingWrite()
        testWriteDuringClose()
        testAppLaunch()
        testAppQuitWithoutCLI()
        testAppQuitDrainsCLI()
        testRestoreClean()
        testRestoreUnlistedUntitled()
        testRestoreSessionEntries()
        if failures.isEmpty {
            print("PASS \(checks) checks")
            exit(0)
        }
        failures.forEach { print("FAIL \($0)") }
        print("\(failures.count) of \(checks) checks failed")
        exit(1)
    }
}
