import Foundation
import Darwin

// Tests for shell services: UpdateMachine (M28), RequestDeduplicator and the control
// server's socket lock (M29/M30), Credentials with its login-shell cache (M14), the settings
// generation (M31), the keybindings cache (M32) and the Shortcuts banner (M33). Built
// with the sources tests/unit/swift-machines.test.js lists for it.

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

// MARK: - M28 UpdateMachine

func machine(at events: [UpdateEvent]) -> UpdateMachine {
    var m = UpdateMachine()
    for event in events { _ = m.apply(event) }
    return m
}

func testUpdateHappyPath() {
    var m = UpdateMachine()
    expect(!m.isBusy, "idle is not busy")
    expectEqual(m.apply(.startCheck(byItself: false)), [.runCheck], "a check starts from idle")
    expectEqual(m.state, .checking(byItself: false), "checking by hand")
    expect(m.isBusy, "checking is busy")
    expectEqual(m.apply(.checkFinishedReady(version: "9.0.0")), [.presentOffer], "a ready check offers")
    expectEqual(m.state, .offering(version: "9.0.0", byItself: false), "offering")
    expect(m.isBusy, "offering is busy (B14)")
    expectEqual(m.apply(.offerAccepted), [.requestTerminate], "install asks to quit")
    expectEqual(m.state, .staged(version: "9.0.0"), "staged")
    expect(m.isBusy, "staged is busy")
    expectEqual(m.apply(.beginInstall), [.installAndRelaunch], "quitting installs")
    expectEqual(m.state, .installing(version: "9.0.0"), "installing")
    expect(m.isBusy, "installing is busy")
    expectEqual(m.apply(.installSucceeded), [], "success needs nothing more")
    expectEqual(m.state, .idle, "and is idle")
}

func testUpdateNoUpdateAndCancel() {
    var m = machine(at: [.startCheck(byItself: true)])
    expectEqual(m.state, .checking(byItself: true), "checking by itself")
    expectEqual(m.apply(.checkFinishedNoUpdate), [], "nothing later")
    expectEqual(m.state, .idle, "back to idle")

    m = machine(at: [.startCheck(byItself: false)])
    expectEqual(m.apply(.cancelCheck), [.cancelTask], "cancel cancels the task")
    expectEqual(m.state, .checking(byItself: false), "and waits for the check to end")
    expectEqual(m.apply(.cancelCheck), [.cancelTask], "a second cancel is harmless")
    expectEqual(m.apply(.checkFinishedNoUpdate), [], "the cancelled check ends")
    expectEqual(m.state, .idle, "idle after cancel")
}

func testUpdateDeclineAndAbort() {
    var m = machine(at: [.startCheck(byItself: true), .checkFinishedReady(version: "2.0.0")])
    expectEqual(m.state, .offering(version: "2.0.0", byItself: true), "offer by itself keeps byItself")
    expectEqual(m.apply(.offerDeclined), [.discardStaged], "Not Now discards")
    expectEqual(m.state, .idle, "idle after Not Now")

    m = machine(at: [.startCheck(byItself: false), .checkFinishedReady(version: "2.0.0"), .offerAccepted])
    expectEqual(m.apply(.terminateAborted), [.discardStaged], "a refused quit discards (B14)")
    expectEqual(m.state, .idle, "and frees Check for Updates")

    m = machine(at: [.startCheck(byItself: false), .checkFinishedReady(version: "2.0.0"), .offerAccepted, .beginInstall])
    expectEqual(m.apply(.installFailed), [], "a failed install")
    expectEqual(m.state, .idle, "returns to idle")
}

func testUpdateBlocksOverlap() {
    // B14: an automatic check cannot start while a manual offer is up, nor the other way.
    for busy in [
        machine(at: [.startCheck(byItself: false)]),
        machine(at: [.startCheck(byItself: false), .checkFinishedReady(version: "3.0.0")]),
        machine(at: [.startCheck(byItself: true), .checkFinishedReady(version: "3.0.0")]),
        machine(at: [.startCheck(byItself: false), .checkFinishedReady(version: "3.0.0"), .offerAccepted]),
        machine(at: [.startCheck(byItself: false), .checkFinishedReady(version: "3.0.0"), .offerAccepted, .beginInstall]),
    ] {
        for byItself in [true, false] {
            var m = busy
            expectEqual(m.apply(.startCheck(byItself: byItself)), [], "no check starts in \(busy.state)")
            expectEqual(m.state, busy.state, "and \(busy.state) is unchanged")
        }
    }
}

func testUpdateImpossibleTransitions() {
    let all: [UpdateEvent] = [
        .startCheck(byItself: false), .startCheck(byItself: true), .checkFinishedReady(version: "1.0.0"), .checkFinishedNoUpdate,
        .cancelCheck, .offerAccepted, .offerDeclined, .beginInstall, .installFailed, .installSucceeded, .terminateAborted,
    ]
    let states: [(UpdateMachine, [String])] = [
        (UpdateMachine(), ["startCheck"]),
        (machine(at: [.startCheck(byItself: false)]), ["checkFinishedReady", "checkFinishedNoUpdate", "cancelCheck"]),
        (machine(at: [.startCheck(byItself: false), .checkFinishedReady(version: "1.0.0")]), ["offerAccepted", "offerDeclined"]),
        (machine(at: [.startCheck(byItself: false), .checkFinishedReady(version: "1.0.0"), .offerAccepted]), ["beginInstall", "terminateAborted"]),
        (machine(at: [.startCheck(byItself: false), .checkFinishedReady(version: "1.0.0"), .offerAccepted, .beginInstall]), ["installFailed", "installSucceeded"]),
    ]
    for (start, valid) in states {
        for event in all {
            let name = String(describing: event).components(separatedBy: "(").first ?? ""
            guard !valid.contains(name) else { continue }
            var m = start
            expectEqual(m.apply(event), [], "\(event) is ignored in \(start.state)")
            expectEqual(m.state, start.state, "\(event) leaves \(start.state) as it is")
        }
    }
}

// MARK: - M29/M30 RequestDeduplicator

typealias Dedup = RequestDeduplicator<String>

func isExecute(_ d: DedupDecision<String>) -> Bool { if case .execute = d { return true }; return false }
func isWait(_ d: DedupDecision<String>) -> Bool { if case .waitInFlight = d { return true }; return false }
func replayed(_ d: DedupDecision<String>) -> String? { if case .replay(let p) = d { return p }; return nil }

func testDedupMutating() {
    var d = Dedup()
    let t0 = Date(timeIntervalSince1970: 1000)
    expect(isExecute(d.begin(method: "review.comment", id: "a", now: t0)), "first sight executes")
    expect(isWait(d.begin(method: "review.comment", id: "a", now: t0)), "a duplicate in flight waits")
    d.complete(method: "review.comment", id: "a", payload: "comment-1", now: t0)
    expectEqual(replayed(d.begin(method: "review.comment", id: "a", now: t0.addingTimeInterval(1))), "comment-1", "a completed id replays without running (B13)")
    expect(isExecute(d.begin(method: "review.comment", id: "b", now: t0)), "another id executes")
    expect(isExecute(d.begin(method: "review.suggest", id: "a", now: t0)), "the same id under another method is its own")
    for method in ["review.batch", "review.resolve", "review.delete", "review.clear"] {
        expect(isExecute(d.begin(method: method, id: "m", now: t0)), "\(method) is deduplicated: first executes")
        expect(isWait(d.begin(method: method, id: "m", now: t0)), "\(method) duplicate waits")
    }
}

func testDedupReadOnlyBypass() {
    var d = Dedup()
    for method in ["windows", "doc.read", "review.list", "review.focus", "review.open", "review.close"] {
        expect(isExecute(d.begin(method: method, id: "r")), "\(method) executes")
        expect(isExecute(d.begin(method: method, id: "r")), "\(method) executes again: never deduplicated")
        d.complete(method: method, id: "r", payload: "x")
        expect(isExecute(d.begin(method: method, id: "r")), "\(method) is never replayed")
    }
    expectEqual(d.count, 0, "read-only methods leave nothing behind")
    expect(isExecute(d.begin(method: "review.comment", id: "")), "an empty id is never deduplicated")
    expect(isExecute(d.begin(method: "review.comment", id: "")), "an empty id executes each time")
}

func testDedupTransient() {
    var d = Dedup()
    _ = d.begin(method: "review.comment", id: "t")
    d.complete(method: "review.comment", id: "t", payload: "not_ready", cacheable: false)
    expect(isExecute(d.begin(method: "review.comment", id: "t")), "a transient failure is forgotten, so a retry runs")
    d.complete(method: "review.comment", id: "t", payload: "quote_not_found")
    expectEqual(replayed(d.begin(method: "review.comment", id: "t")), "quote_not_found", "a final failure is replayed")
    for code in ["not_ready", "shutting_down", "timeout"] {
        expect(Dedup.transientCodes.contains(code), "\(code) is transient")
    }
    _ = d.begin(method: "review.delete", id: "x")
    d.abandon(method: "review.delete", id: "x")
    expect(isExecute(d.begin(method: "review.delete", id: "x")), "an abandoned id runs again")
}

func testDedupEviction() {
    var d = Dedup(capacity: 3, ttl: 60)
    let t0 = Date(timeIntervalSince1970: 0)
    for i in 0..<5 {
        _ = d.begin(method: "review.comment", id: "id\(i)", now: t0)
        d.complete(method: "review.comment", id: "id\(i)", payload: "p\(i)", now: t0)
    }
    expectEqual(d.count, 3, "capacity bounds the cache")
    expect(isExecute(d.begin(method: "review.comment", id: "id0", now: t0)), "the oldest was evicted")
    expectEqual(replayed(d.begin(method: "review.comment", id: "id4", now: t0)), "p4", "the newest stays")
    expect(isExecute(d.begin(method: "review.comment", id: "id4", now: t0.addingTimeInterval(61))), "past the TTL, an id runs again")

    var inflight = Dedup(capacity: 2, ttl: 60)
    _ = inflight.begin(method: "review.comment", id: "long", now: t0)
    for i in 0..<3 {
        _ = inflight.begin(method: "review.comment", id: "c\(i)", now: t0)
        inflight.complete(method: "review.comment", id: "c\(i)", payload: "p", now: t0)
    }
    expect(isWait(inflight.begin(method: "review.comment", id: "long", now: t0)), "completed entries are evicted before one in flight")
}

// MARK: - M14 Credentials and the login-shell cache

final class FailingSecret: SecretStore {
    var value: String?
    var fails = false
    init(_ value: String?) { self.value = value }
    func read() -> String? { value }
    func write(_ secret: String?) throws {
        if fails { throw SecretStoreError.saveFailed(-25308) }
        value = secret
    }
}

func testShellEnvCache() {
    var cache = ShellEnvCache()
    expectEqual(cache.state, .unread, "starts unread")
    expectEqual(cache.applyRead(nil), [:], "a failed read gives nothing")
    expectEqual(cache.state, .unread, "and stays unread (B15)")
    expectEqual(cache.applyRead(["A": "1"]), ["A": "1"], "a good read gives its values")
    expectEqual(cache.state, .loaded(["A": "1"]), "and is kept")
    expectEqual(cache.applyRead(["A": "2"]), ["A": "1"], "once loaded, a later read changes nothing")
    expectEqual(cache.applyRead(nil), ["A": "1"], "nor does a failed one")
}

func testCredentialsSaveFailure() {
    let store = FailingSecret("old-key")
    let credentials = Credentials(saved: store, environment: [:], readShell: nil)
    store.fails = true
    var threw: Error?
    do { try credentials.save("new-key") } catch { threw = error }
    expectEqual(threw as? SecretStoreError, .saveFailed(-25308), "a failing store throws (B9)")
    expectEqual(store.value, "old-key", "and keeps the previous key")
    expectEqual(credentials.key(lunaRoutes: false)?.value, "old-key", "which is still the key in use")
    threw = nil
    do { try credentials.save(nil) } catch { threw = error }
    expect(threw != nil, "a failing forget throws")
    expectEqual(store.value, "old-key", "and keeps the key")
    store.fails = false
    do { try credentials.save("  new-key  ") } catch { expect(false, "a working store saves: \(error)") }
    expectEqual(store.value, "new-key", "a working store saves the trimmed key")

    let memory = MemorySecret()
    do { try memory.write("kept") } catch { expect(false, "memory writes") }
    memory.failure = .saveFailed(-1)
    do { try memory.write("other"); expect(false, "a failing MemorySecret throws") } catch {}
    expectEqual(memory.read(), "kept", "a failing MemorySecret keeps its secret")
}

func testCredentialsShellRetry() {
    var calls = 0
    var answers: [[String: String]?] = [nil, ["WRITEON_API_KEY": "from-shell"], ["WRITEON_API_KEY": "changed"]]
    let credentials = Credentials(saved: FailingSecret(nil), environment: [:], readShell: {
        calls += 1
        return answers.isEmpty ? nil : answers.removeFirst()
    })
    expect(credentials.key(lunaRoutes: false) == nil, "a timed-out shell read gives no key")
    expectEqual(calls, 1, "the shell was asked once")
    expectEqual(credentials.key(lunaRoutes: false)?.value, "from-shell", "the next lookup asks again (B15)")
    expectEqual(calls, 2, "the shell was asked a second time")
    expectEqual(credentials.key(lunaRoutes: false)?.value, "from-shell", "a good read is kept")
    expectEqual(calls, 2, "and the shell is not asked again")
}

func testLoginShellFailures() {
    expect(LoginShell.read(from: "/nonexistent/shell", started: [], environment: [:]) == nil, "a shell that cannot start reads nil")
    expect(LoginShell.read(from: "/usr/bin/false", started: [], environment: [:]) == nil, "a shell that fails reads nil")
    let ok = LoginShell.read(from: "/bin/sh", started: [], environment: ["WRITEON_MODEL": "m"])
    expectEqual(ok?["WRITEON_MODEL"], "m", "a shell that succeeds reads its variables")
}

// MARK: - M29 ControlServer socket lock (Finding 19 / B6)

func connects(_ path: String) -> Bool {
    let fd = socket(AF_UNIX, SOCK_STREAM, 0)
    guard fd >= 0 else { return false }
    defer { close(fd) }
    var addr = sockaddr_un()
    addr.sun_family = sa_family_t(AF_UNIX)
    let bytes = Array(path.utf8)
    withUnsafeMutableBytes(of: &addr.sun_path) { buf in
        buf.initializeMemory(as: UInt8.self, repeating: 0)
        for (i, b) in bytes.enumerated() { buf[i] = b }
    }
    let len = socklen_t(MemoryLayout<sa_family_t>.size + bytes.count + 1)
    return withUnsafePointer(to: &addr) { ptr in
        ptr.withMemoryRebound(to: sockaddr.self, capacity: 1) { connect(fd, $0, len) == 0 }
    }
}

func testSocketLock() {
    let dir = "/tmp/wo-lock-\(getpid())"
    try? FileManager.default.removeItem(atPath: dir)
    let path = dir + "/c.sock"
    let noop: ControlServer.Handler = { _, _, reply in reply(.success([:])) }
    let a = ControlServer(socketPath: path, handler: noop)
    do { try a.start() } catch { expect(false, "server A starts: \(error)"); return }
    expect(a.isListening, "A listens")
    expect(connects(path), "A accepts connections")

    let b = ControlServer(socketPath: path, handler: noop)
    var bError: Error?
    do { try b.start() } catch { bError = error }
    expectEqual(bError as? ControlServerError, .alreadyRunning(path), "B on the same path fails with alreadyRunning")
    expect(!b.isListening, "B does not listen")
    expect(FileManager.default.fileExists(atPath: path), "B did not unlink A's socket")
    b.stop()
    expect(FileManager.default.fileExists(atPath: path), "stopping B leaves A's socket")
    expect(connects(path), "A still accepts connections")

    a.stop()
    expect(!FileManager.default.fileExists(atPath: path), "stopping A removes its socket")
    expect(!FileManager.default.fileExists(atPath: path + ".lock"), "and its lock file")
    let c = ControlServer(socketPath: path, handler: noop)
    do { try c.start() } catch { expect(false, "a new server starts once A stopped: \(error)") }
    expect(connects(path), "C accepts connections")
    c.stop()
    try? FileManager.default.removeItem(atPath: dir)
}

/// Two requests with one id to a live server: the handler runs once, both get its answer.
func testServerDedup() {
    let dir = "/tmp/wo-dedup-\(getpid())"
    try? FileManager.default.removeItem(atPath: dir)
    let path = dir + "/c.sock"
    var runs = 0
    let server = ControlServer(socketPath: path) { _, _, reply in
        runs += 1
        let n = runs
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) { reply(.success(["n": n])) }
    }
    do { try server.start() } catch { expect(false, "server starts: \(error)"); return }
    func call(_ id: String, _ method: String = "review.comment") -> [String: Any]? {
        let fd = socket(AF_UNIX, SOCK_STREAM, 0)
        defer { close(fd) }
        var addr = sockaddr_un()
        addr.sun_family = sa_family_t(AF_UNIX)
        let bytes = Array(path.utf8)
        withUnsafeMutableBytes(of: &addr.sun_path) { buf in
            buf.initializeMemory(as: UInt8.self, repeating: 0)
            for (i, b) in bytes.enumerated() { buf[i] = b }
        }
        let len = socklen_t(MemoryLayout<sa_family_t>.size + bytes.count + 1)
        let ok = withUnsafePointer(to: &addr) { ptr in ptr.withMemoryRebound(to: sockaddr.self, capacity: 1) { connect(fd, $0, len) == 0 } }
        guard ok else { return nil }
        let line = "{\"id\":\"\(id)\",\"method\":\"\(method)\",\"params\":{}}\n"
        _ = line.withCString { write(fd, $0, strlen($0)) }
        var data = Data()
        var chunk = [UInt8](repeating: 0, count: 1024)
        while true {
            let n = read(fd, &chunk, chunk.count)
            if n <= 0 { break }
            data.append(contentsOf: chunk[0..<n])
            if chunk[0..<n].contains(0x0A) { break }
        }
        return (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
    }
    var first: [String: Any]?
    var second: [String: Any]?
    let group = DispatchGroup()
    group.enter()
    DispatchQueue.global().async { first = call("same"); group.leave() }
    group.enter()
    DispatchQueue.global().asyncAfter(deadline: .now() + 0.1) { second = call("same"); group.leave() }
    while group.wait(timeout: .now()) == .timedOut { RunLoop.main.run(until: Date().addingTimeInterval(0.02)) }
    let third = callOnMain { call("same") }
    let readOnce = callOnMain { call("same", "review.list") }
    let readTwice = callOnMain { call("same", "review.list") }
    expectEqual((first?["result"] as? [String: Any])?["n"] as? Int, 1, "the first request ran")
    expectEqual((second?["result"] as? [String: Any])?["n"] as? Int, 1, "the duplicate in flight got the same answer")
    expectEqual((third?["result"] as? [String: Any])?["n"] as? Int, 1, "a completed duplicate is replayed")
    expectEqual(second?["id"] as? String, "same", "a replayed answer carries its own id")
    expectEqual((readOnce?["result"] as? [String: Any])?["n"] as? Int, 2, "a read-only request runs")
    expectEqual((readTwice?["result"] as? [String: Any])?["n"] as? Int, 3, "and runs again with the same id")
    expectEqual(runs, 3, "the mutating handler ran once in all")
    server.stop()
    try? FileManager.default.removeItem(atPath: dir)
}

/// Runs a blocking call off the main thread while the main run loop turns (the server's
/// handler runs on main).
// MARK: - M31 settings generation

func testSettingsGeneration() {
    let settings = AppSettings(defaults: nil)
    expectEqual(settings.generation, 0, "no change yet")
    settings.updateInterface(["read": true])
    expectEqual(settings.generation, 1, "one change")
    settings.updateInterface(["sound": false, "_generation": 99])
    expectEqual(settings.generation, 2, "the generation is the shell's count, not a page's echo")
    settings.textSize = 24
    expectEqual(settings.generation, 3, "a setter is a change too")
    expect(settings.interface["_generation"] == nil, "the generation is never kept in the interface (remembered.js)")
    expectEqual(Set(settings.interface.keys), ["read", "sound", "textSize"], "only what was set is kept")
    let told = settings.broadcast(["read": true])
    expectEqual(told["_generation"] as? Int, 3, "a broadcast carries the generation")
    expectEqual(told["read"] as? Bool, true, "with what changed")
    expectEqual(SettingsGeneration.keepable(["_generation": 4, "vim": true]).keys.sorted(), ["vim"], "keepable drops the generation")
}

// MARK: - M32 keybindings cache

func testKeyBindingsCacheFirstRead() {
    var cache = KeyBindingsCache()
    let first = cache.read(disk: "{}")
    expect(!first.changed, "the first read of the run tells nobody")
    expectEqual(first.revision, 1, "but is a revision")
    let again = cache.read(disk: "{}")
    expect(!again.changed, "the same text again is no change")
    expectEqual(again.revision, 1, "and no new revision")

    var none = KeyBindingsCache()
    expect(!none.read(disk: nil).changed, "no file at the first read is no change")
    expect(!none.sync(disk: nil).changed, "nor at a sync after it")
}

func testKeyBindingsCacheWindowBReadsExternalEdit() {
    // Window A read the file; it is edited on disk; window B opens and reads first (B7).
    var cache = KeyBindingsCache()
    _ = cache.read(disk: "{\"keys\":{}}")
    let b = cache.read(disk: "{\"keys\":{\"italic\":[\"F6\"]}}")
    expect(b.changed, "window B's read finds the file changed, so window A is told (B7)")
    expectEqual(b.revision, 2, "a new revision")
    expectEqual(b.text, "{\"keys\":{\"italic\":[\"F6\"]}}", "with the new text")
    let sync = cache.sync(disk: "{\"keys\":{\"italic\":[\"F6\"]}}")
    expect(!sync.changed, "a sync after it has nothing more to tell")
    cache.wrote("{\"keys\":{\"bold\":[\"F7\"]}}")
    expectEqual(cache.revision, 3, "an edit from Settings is a revision")
    expect(!cache.sync(disk: "{\"keys\":{\"bold\":[\"F7\"]}}").changed, "and what it wrote is what the pages have")
    let removed = cache.sync(disk: nil)
    expect(removed.changed, "the file taken away is a change")
    expectEqual(removed.revision, 4, "with its own revision")
}

func testKeyBindingsReadAndDetectChange() {
    let folder = FileManager.default.temporaryDirectory.appendingPathComponent("keys-\(UUID().uuidString)")
    try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: folder) }
    let keys = KeyBindings(directory: folder)
    let a = keys.readAndDetectChange()
    expect(!a.changed, "window A's first read (no file) tells nobody")
    try? Data("{ \"keys\": { \"italic\": [\"Cmd+Shift+I\"] } }".utf8).write(to: keys.fileURL)
    let b = keys.readAndDetectChange()
    expect(b.changed, "window B's read sees the external edit and says so (B7)")
    expectEqual(keys.revision, b.revision, "the revision is the cache's")
    expect(!keys.syncFromDisk().changed, "the sync after it finds nothing new, but A was told already")
    expect(!keys.hasChanged, "nothing is pending")
}

// MARK: - M33 Shortcuts banner

let sampleConflict = ShortcutsConflict(mode: "global", command: "lab", chord: "Ctrl+Shift+R", conflicts: [KeyBindingConflict(command: "read", label: "Read Mode", key: "Ctrl+Shift+R")])

func testBannerRecordingAndConflict() {
    var m = ShortcutsBannerState.idle
    expectEqual(m.apply(.startRecording(mode: "global", command: "lab")), [], "recording starts")
    expectEqual(m, .recording(mode: "global", command: "lab"), "recording")
    expectEqual(m.apply(.startRecording(mode: "global", command: "bold")), [.stopRecorder(mode: "global", command: "lab")], "another recorder stops the first")
    expectEqual(m.apply(.escapePressed), [.stopRecorder(mode: "global", command: "bold")], "Escape in recording is taken")
    expectEqual(m, .idle, "and ends it")

    m = .recording(mode: "global", command: "lab")
    _ = m.apply(.recordConflict(sampleConflict))
    expectEqual(m, .conflict(sampleConflict), "a conflict is shown")
    expectEqual(m.apply(.escapePressed), [.focusCommand(mode: "global", command: "lab")], "Escape in a conflict is taken")
    expectEqual(m, .idle, "and cancels it")

    m = .idle
    expectEqual(m.apply(.escapePressed), [], "Escape when idle is not taken: Settings closes")
    _ = m.apply(.showNotice("refused"))
    expectEqual(m.apply(.escapePressed), [], "nor with a notice")
    expectEqual(m, .notice("refused"), "the notice stays")
    _ = m.apply(.dismissBanner)
    expectEqual(m, .idle, "dismissed")
    _ = m.apply(.startRecording(mode: "global", command: "bold"))
    _ = m.apply(.stopRecording)
    expectEqual(m, .idle, "a recording that stops is idle")
}

func testBannerInvalidJSONClearsConflict() {
    var m = ShortcutsBannerState.conflict(sampleConflict)
    expectEqual(m.apply(.setInvalidJSON("bad")), [], "a broken file arrives during a conflict")
    expectEqual(m, .invalidJSON("bad"), "the conflict is cleared (B10)")
    expect(m.conflict == nil, "no conflict left behind")
    expectEqual(m.apply(.escapePressed), [], "Escape is not swallowed by a stale conflict (B10)")
    expectEqual(m.apply(.startRecording(mode: "global", command: "bold")), [.stopRecorder(mode: "global", command: "bold")], "a broken file takes no keys")
    expectEqual(m, .invalidJSON("bad"), "still broken")
    _ = m.apply(.dismissBanner)
    expectEqual(m, .invalidJSON("bad"), "dismiss does not hide a broken file")
    _ = m.apply(.setInvalidJSON(nil))
    expectEqual(m, .idle, "a mended file ends it")

    m = .recording(mode: "global", command: "lab")
    expectEqual(m.apply(.setInvalidJSON("bad")), [.stopRecorder(mode: "global", command: "lab")], "a broken file stops a recording")
    m = .notice("kept")
    _ = m.apply(.setInvalidJSON(nil))
    expectEqual(m, .notice("kept"), "a file that reads leaves other notices alone")
}

// MARK: - M34 Shortcuts search & By Key lookup

func testShortcutsFilterStateTransitions() {
    var f = ShortcutsFilterState.none
    expect(!f.isCapturingKey, "starts disarmed")
    expect(!f.hasActiveFilter, "starts with no active filter")
    expectEqual(f.textQuery, "", "empty text query")
    expectEqual(f.capturedChord, nil, "no captured chord")

    expectEqual(f.apply(.setText("bold")), [], "typing text sets text filter")
    expectEqual(f, .text("bold"), "text state holds query")
    expect(f.hasActiveFilter, "non-empty query is active filter")
    expect(!f.isCapturingKey, "text filter is not capturing key")

    expectEqual(f.apply(.setText("   ")), [], "whitespace-only text")
    expect(!f.hasActiveFilter, "whitespace-only query is not an active filter")
    expectEqual(f.apply(.setText("")), [], "clearing text returns to none")
    expectEqual(f, .none, "none after empty text")

    // Arm By Key from text filter clears search field and stops row recording.
    _ = f.apply(.setText("read"))
    expectEqual(f.apply(.toggleByKey), [.stopRowRecording, .clearSearchField], "toggleByKey from text clears search and stops recording")
    expectEqual(f, .byKey(chord: nil, armed: true), "armed waiting for chord")
    expect(f.isCapturingKey, "capturing key")
    expect(!f.hasActiveFilter, "no chord captured yet")

    // Pressing keys stays armed for repeat lookups.
    expectEqual(f.apply(.capturedChord("Cmd+B")), [], "capture Cmd+B")
    expectEqual(f, .byKey(chord: "Cmd+B", armed: true), "chord set and stays armed")
    expect(f.hasActiveFilter, "captured chord is an active filter")
    expectEqual(f.apply(.capturedChord("Cmd+W")), [], "repeat lookup replaces chord")
    expectEqual(f, .byKey(chord: "Cmd+W", armed: true), "updated chord while staying armed")
    expectEqual(f.apply(.capturedChord("")), [], "empty chord ignored")
    expectEqual(f, .byKey(chord: "Cmd+W", armed: true), "empty chord leaves state unchanged")

    // Disarming keeps captured chord; re-arming preserves chord and stops row recording.
    expectEqual(f.apply(.disarmByKey), [], "disarm keeps chord")
    expectEqual(f, .byKey(chord: "Cmd+W", armed: false), "disarmed with chord kept")
    expect(!f.isCapturingKey && f.hasActiveFilter, "disarmed but chord filter still active")
    expectEqual(f.apply(.capturedChord("Cmd+Q")), [], "chords ignored when disarmed")
    expectEqual(f, .byKey(chord: "Cmd+W", armed: false), "disarmed ignores chord")
    expectEqual(f.apply(.toggleByKey), [.stopRowRecording], "toggleByKey re-arms")
    expectEqual(f, .byKey(chord: "Cmd+W", armed: true), "re-armed with chord kept")

    // Disarming with no chord normalizes to .none.
    f = .none
    expectEqual(f.apply(.toggleByKey), [.stopRowRecording], "arm from none")
    expectEqual(f.apply(.disarmByKey), [], "disarm with no chord")
    expectEqual(f, .none, "disarming with nil chord normalizes to .none")

    // Clicking By Key again while armed with nil chord also normalizes to .none.
    _ = f.apply(.toggleByKey)
    expectEqual(f.apply(.toggleByKey), [], "second click disarms")
    expectEqual(f, .none, "back to .none")

    // Typing while armed disarms and switches to text search.
    _ = f.apply(.toggleByKey)
    _ = f.apply(.capturedChord("Cmd+K"))
    expectEqual(f.apply(.setText("lab")), [], "typing disarms By Key")
    expectEqual(f, .text("lab"), "now filtering by text")
    expectEqual(f.apply(.clearFilter), [.clearSearchField], "clearFilter clears text search")
    expectEqual(f, .none, "cleared to none")

    // Clear filter from armed By Key resets cleanly to .none.
    _ = f.apply(.toggleByKey)
    _ = f.apply(.capturedChord("Ctrl+/"))
    expectEqual(f.apply(.clearFilter), [], "clearFilter from byKey")
    expectEqual(f, .none, "byKey cleared to none")
}

func testShortcutsEscapePriorityLadder() {
    // Full ladder: (1) recording -> (2) By Key -> (3) active filter -> (4) conflict -> (5) close.
    var banner = ShortcutsBannerState.recording(mode: "global", command: "bold")
    var filter = ShortcutsFilterState.byKey(chord: "Cmd+B", armed: false)
    expectEqual(
        ShortcutsEscape.handle(banner: &banner, filter: &filter),
        .cancelledRecording(mode: "global", command: "bold"),
        "priority 1: Escape cancels active row recording first"
    )
    expectEqual(banner, .idle, "recording ended")
    expectEqual(filter, .byKey(chord: "Cmd+B", armed: false), "filter stays intact after cancelling recording")

    // (2) By Key armed -> (3) chord filter -> (4) conflict -> (5) pass through.
    banner = .conflict(sampleConflict)
    filter = .byKey(chord: "Cmd+B", armed: true)
    expectEqual(ShortcutsEscape.handle(banner: &banner, filter: &filter), .disarmedByKey, "priority 2: disarms By Key")
    expectEqual(filter, .byKey(chord: "Cmd+B", armed: false), "chord filter kept when By Key disarmed")
    expectEqual(banner, .conflict(sampleConflict), "conflict banner untouched while disarming By Key")

    expectEqual(ShortcutsEscape.handle(banner: &banner, filter: &filter), .clearedFilter(clearSearchField: false), "priority 3: clears active key filter")
    expectEqual(filter, .none, "filter cleared")
    expectEqual(banner, .conflict(sampleConflict), "conflict banner still up until next Escape")

    expectEqual(ShortcutsEscape.handle(banner: &banner, filter: &filter), .cancelledConflict(mode: "global", command: "lab"), "priority 4: cancels conflict banner")
    expectEqual(banner, .idle, "conflict cleared")

    expectEqual(ShortcutsEscape.handle(banner: &banner, filter: &filter), .passThrough, "priority 5: closes Settings")

    // Text filter + conflict: Escape clears text filter (and requests search field clear), then conflict, then closes.
    banner = .conflict(sampleConflict)
    filter = .text("read")
    expectEqual(ShortcutsEscape.handle(banner: &banner, filter: &filter), .clearedFilter(clearSearchField: true), "text filter clears before conflict")
    expectEqual(filter, .none, "text filter cleared")
    expectEqual(ShortcutsEscape.handle(banner: &banner, filter: &filter), .cancelledConflict(mode: "global", command: "lab"), "then conflict")
    expectEqual(ShortcutsEscape.handle(banner: &banner, filter: &filter), .passThrough, "then closes")

    // Armed By Key with no chord skips step 3 and goes straight to step 4 / step 5.
    banner = .idle
    filter = .byKey(chord: nil, armed: true)
    expectEqual(ShortcutsEscape.handle(banner: &banner, filter: &filter), .disarmedByKey, "disarms armed empty By Key")
    expectEqual(filter, .none, "normalized to none")
    expectEqual(ShortcutsEscape.handle(banner: &banner, filter: &filter), .passThrough, "next Escape closes Settings")

    // Broken JSON still lets active filter clear on Escape, then closes Settings (never swallowed by invalidJSON).
    banner = .invalidJSON("broken")
    filter = .text("bold")
    expectEqual(ShortcutsEscape.handle(banner: &banner, filter: &filter), .clearedFilter(clearSearchField: true), "clears search even with invalid JSON")
    expectEqual(ShortcutsEscape.handle(banner: &banner, filter: &filter), .passThrough, "invalid JSON does not swallow Escape")
}

func testShortcutsMatchingAndFiltering() {
    let entries: [KeyBindingEntry] = [
        KeyBindingEntry(mode: "global", group: "Format", command: "bold", label: "Bold", defaults: ["Ctrl+B", "Cmd+B"], keys: ["Ctrl+B", "Cmd+B"], custom: false, native: false, yields: false),
        KeyBindingEntry(mode: "global", group: "Tools", command: "ghost", label: "Ghost or Revive", defaults: ["Ctrl+/"], keys: ["Ctrl+/"], custom: false, native: false, yields: false),
        KeyBindingEntry(mode: "global", group: "File", command: "close", label: "Close", defaults: ["Cmd+W"], keys: ["Cmd+W"], custom: false, native: true, yields: false),
        KeyBindingEntry(mode: "global", group: "Text", command: "text.untab", label: "Outdent", defaults: ["Shift+Tab"], keys: ["Shift+Tab"], custom: false, native: false, yields: true),
        KeyBindingEntry(mode: "global", group: "The Lab", command: "lab.walk", label: "Review Next", defaults: [], keys: [], custom: false, native: false, yields: false),
    ]
    func ids(_ filter: ShortcutsFilterState) -> [String] {
        KeyBindingsRules.filterEntries(entries, with: filter).map(\.command)
    }

    expectEqual(ids(.none), ["bold", "ghost", "close", "text.untab", "lab.walk"], "none returns all entries")
    expectEqual(ids(.text("   ")), ["bold", "ghost", "close", "text.untab", "lab.walk"], "whitespace returns all entries")
    expectEqual(ids(.text("BOLD")), ["bold"], "matches label case-insensitively")
    expectEqual(ids(.text("the lab")), ["lab.walk"], "matches group name case-insensitively")
    expectEqual(ids(.text("text.untab")), ["text.untab"], "matches command ID")
    expectEqual(ids(.text("cmd+b")), ["bold"], "matches canonical Cmd+B")
    expectEqual(ids(.text("⌘b")), ["bold"], "matches macOS symbol ⌘B")
    expectEqual(ids(.text("ctrl+/")), ["ghost"], "matches canonical Ctrl+/")
    expectEqual(ids(.text("⌃/")), ["ghost"], "matches macOS symbol ⌃/")
    expectEqual(ids(.text("shift+tab")), ["text.untab"], "matches canonical Shift+Tab")
    expectEqual(ids(.text("⇧⇥")), ["text.untab"], "matches macOS symbol ⇧⇥")
    expectEqual(ids(.text("command+w")), ["close"], "matches alias via canonical parser")
    expectEqual(ids(.text("zzznomatch")), [], "no match returns empty")

    // By Key exact chord lookup including multi-binding rows.
    expectEqual(ids(.byKey(chord: nil, armed: true)), ["bold", "ghost", "close", "text.untab", "lab.walk"], "armed with no chord shows all")
    expectEqual(ids(.byKey(chord: "Cmd+B", armed: true)), ["bold"], "By Key Cmd+B matches multi-binding Bold")
    expectEqual(ids(.byKey(chord: "Ctrl+B", armed: true)), ["bold"], "By Key Ctrl+B also matches multi-binding Bold")
    expectEqual(ids(.byKey(chord: "Cmd+Shift+B", armed: true)), [], "By Key is exact chord match")
    expectEqual(ids(.byKey(chord: "Ctrl+/", armed: true)), ["ghost"], "By Key Ctrl+/ matches Ghost or Revive")
    expectEqual(ids(.byKey(chord: "Shift+Tab", armed: true)), ["text.untab"], "By Key Shift+Tab matches Outdent")
    expectEqual(ids(.byKey(chord: "Cmd+W", armed: true)), ["close"], "By Key Cmd+W matches Close")

    // Empty state copy.
    expectEqual(KeyBindingsRules.emptyMessage(catalogEmpty: true, filter: .none), "Loading commands…", "loading message when catalog empty")
    expectEqual(KeyBindingsRules.emptyMessage(catalogEmpty: false, filter: .text("nope")), "No matching shortcuts.", "text empty state")
    expectEqual(KeyBindingsRules.emptyMessage(catalogEmpty: false, filter: .byKey(chord: "Cmd+Shift+9", armed: true)), "No command bound to ⇧⌘9.", "unbound chord empty state")
    expectEqual(KeyBindingsRules.emptyMessage(catalogEmpty: false, filter: .byKey(chord: "Ctrl+/", armed: false)), "No command bound to ⌃/.", "unbound Ctrl+/ format")
}

func callOnMain<T>(_ work: @escaping () -> T) -> T {
    var result: T?
    let done = DispatchSemaphore(value: 0)
    DispatchQueue.global().async { result = work(); done.signal() }
    while done.wait(timeout: .now()) == .timedOut { RunLoop.main.run(until: Date().addingTimeInterval(0.02)) }
    return result!
}

@main
struct ShellServicesTests {
    static func main() {
        testUpdateHappyPath()
        testUpdateNoUpdateAndCancel()
        testUpdateDeclineAndAbort()
        testUpdateBlocksOverlap()
        testUpdateImpossibleTransitions()
        testDedupMutating()
        testDedupReadOnlyBypass()
        testDedupTransient()
        testDedupEviction()
        testShellEnvCache()
        testCredentialsSaveFailure()
        testCredentialsShellRetry()
        testLoginShellFailures()
        testSocketLock()
        testServerDedup()
        testSettingsGeneration()
        testKeyBindingsCacheFirstRead()
        testKeyBindingsCacheWindowBReadsExternalEdit()
        testKeyBindingsReadAndDetectChange()
        testBannerRecordingAndConflict()
        testBannerInvalidJSONClearsConflict()
        testShortcutsFilterStateTransitions()
        testShortcutsEscapePriorityLadder()
        testShortcutsMatchingAndFiltering()
        if failures.isEmpty {
            print("PASS \(checks) checks")
            exit(0)
        }
        failures.forEach { print("FAIL \($0)") }
        print("\(failures.count) of \(checks) checks failed")
        exit(1)
    }
}
