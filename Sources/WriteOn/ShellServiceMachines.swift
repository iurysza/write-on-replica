import Foundation

// Shell services: the pure machines behind Check for Updates (M28), the control server's
// request deduplication (M29/M30), the login-shell cache (M14), the settings fan-out
// generation (M31), the keybindings cache (M32), the Shortcuts banner (M33), and the
// Shortcuts search/key-lookup filter (M34). Foundation only, so they are unit-tested
// without AppKit (tests/swift/shell_services_test.swift).

// MARK: - M28 Check for Updates

/// Where Check for Updates is. Everything but `idle` is busy: no second check, by hand or by
/// itself, starts while one runs, while an offer is up, or while an update waits to go in
/// (Finding 23 / B14).
enum UpdateState: Equatable {
    case idle
    case checking(byItself: Bool)
    /// The Install offer is up; the update is downloaded, checked and staged.
    case offering(version: String, byItself: Bool)
    /// Install and Relaunch was chosen: the update waits for the app to quit.
    case staged(version: String)
    /// The app is quitting and the update is going in.
    case installing(version: String)
}

enum UpdateEvent: Equatable {
    case startCheck(byItself: Bool)
    case checkFinishedReady(version: String)
    /// Nothing to offer: up to date, skipped, failed or cancelled.
    case checkFinishedNoUpdate
    case cancelCheck
    case offerAccepted
    case offerDeclined
    case beginInstall
    case installFailed
    case installSucceeded
    /// Quitting for the install did not happen (refused, or the app runs on).
    case terminateAborted
}

enum UpdateEffect: Equatable {
    case runCheck
    case cancelTask
    case presentOffer
    case discardStaged
    case requestTerminate
    case installAndRelaunch
}

struct UpdateMachine: Equatable {
    private(set) var state: UpdateState = .idle

    var isBusy: Bool { state != .idle }

    /// Moves to the next state and says what to do. An event that does not fit the state
    /// changes nothing and asks for nothing.
    mutating func apply(_ event: UpdateEvent) -> [UpdateEffect] {
        switch (state, event) {
        case (.idle, .startCheck(let byItself)):
            state = .checking(byItself: byItself)
            return [.runCheck]
        case (.checking, .cancelCheck):
            // The check ends by itself, as cancelled, with checkFinishedNoUpdate.
            return [.cancelTask]
        case (.checking(let byItself), .checkFinishedReady(let version)):
            state = .offering(version: version, byItself: byItself)
            return [.presentOffer]
        case (.checking, .checkFinishedNoUpdate):
            state = .idle
            return []
        case (.offering, .offerDeclined):
            state = .idle
            return [.discardStaged]
        case (.offering(let version, _), .offerAccepted):
            state = .staged(version: version)
            return [.requestTerminate]
        case (.staged(let version), .beginInstall):
            state = .installing(version: version)
            return [.installAndRelaunch]
        case (.staged, .terminateAborted):
            state = .idle
            return [.discardStaged]
        case (.installing, .installFailed), (.installing, .installSucceeded):
            // Installing removes the staged folder either way.
            state = .idle
            return []
        default:
            return []
        }
    }
}

// MARK: - M29/M30 request deduplication

/// What the control server does with a request, by its id (Finding 23 / B13).
enum DedupDecision<Payload> {
    /// First time: run the handler. The id is now in flight.
    case execute
    /// The same request is running: answer this one when it does.
    case waitInFlight
    /// The same request already ran: give its answer again without running it.
    case replay(Payload)
}

/// A bounded memory of mutating CLI requests by request id, so a retry after a CLI timeout
/// gets the first answer instead of applying the mutation twice. Read-only methods are never
/// remembered.
struct RequestDeduplicator<Payload> {
    enum Entry {
        case inFlight(since: Date)
        case completed(Payload, at: Date)
    }

    static var mutatingMethods: Set<String> {
        ["review.comment", "review.suggest", "review.batch", "review.resolve", "review.delete", "review.clear"]
    }

    /// Error codes that mean nothing was applied, so a retry may run again.
    static var transientCodes: Set<String> {
        ["not_ready", "shutting_down", "timeout", "no_window", "unknown_window", "bridge_error"]
    }

    static func dedups(_ method: String) -> Bool { mutatingMethods.contains(method) }

    let capacity: Int
    let ttl: TimeInterval
    private(set) var entries: [String: Entry] = [:]
    /// Keys, oldest first.
    private(set) var order: [String] = []

    init(capacity: Int = 128, ttl: TimeInterval = 60) {
        self.capacity = max(1, capacity)
        self.ttl = ttl
    }

    var count: Int { entries.count }

    func entry(method: String, id: String) -> Entry? { entries[Self.key(method, id)] }

    mutating func begin(method: String, id: String, now: Date = Date()) -> DedupDecision<Payload> {
        guard Self.dedups(method), !id.isEmpty else { return .execute }
        evict(now: now)
        let key = Self.key(method, id)
        switch entries[key] {
        case .inFlight?:
            return .waitInFlight
        case .completed(let payload, _)?:
            return .replay(payload)
        case nil:
            insert(key, .inFlight(since: now))
            return .execute
        }
    }

    /// The handler answered. A transient failure (`cacheable == false`) forgets the id so a
    /// retry runs again; anything else is kept to be replayed.
    mutating func complete(method: String, id: String, payload: Payload, cacheable: Bool = true, now: Date = Date()) {
        guard Self.dedups(method), !id.isEmpty else { return }
        let key = Self.key(method, id)
        guard case .inFlight? = entries[key] else { return }
        if cacheable {
            entries[key] = .completed(payload, at: now)
        } else {
            remove(key)
        }
        evict(now: now)
    }

    mutating func abandon(method: String, id: String) {
        remove(Self.key(method, id))
    }

    private static func key(_ method: String, _ id: String) -> String { "\(method)\u{1f}\(id)" }

    private mutating func insert(_ key: String, _ entry: Entry) {
        entries[key] = entry
        order.removeAll { $0 == key }
        order.append(key)
        evict(now: nil)
    }

    private mutating func remove(_ key: String) {
        entries[key] = nil
        order.removeAll { $0 == key }
    }

    /// Drops entries older than the TTL, then the oldest completed ones over capacity. One in
    /// flight is only dropped once it is past the TTL.
    private mutating func evict(now: Date?) {
        if let now {
            for key in order {
                let at: Date
                switch entries[key] {
                case .inFlight(let since)?: at = since
                case .completed(_, let when)?: at = when
                case nil: continue
                }
                if now.timeIntervalSince(at) > ttl { entries[key] = nil }
            }
            order.removeAll { entries[$0] == nil }
        }
        while entries.count > capacity {
            guard let oldest = order.first(where: { if case .completed? = entries[$0] { return true } else { return false } }) ?? order.first else { break }
            remove(oldest)
        }
    }
}

// MARK: - M14 login-shell cache

/// What the app knows of the login shell's variables. A failed or timed-out read leaves it
/// `unread`, so the next lookup asks again (Finding 23 / B15).
enum ShellEnvState: Equatable {
    case unread
    case loaded([String: String])
}

struct ShellEnvCache: Equatable {
    private(set) var state: ShellEnvState = .unread

    var needsRead: Bool { state == .unread }

    /// Takes the result of a read (nil: it failed or timed out) and gives what to use now.
    /// Once loaded, the result is ignored and the loaded values are kept.
    mutating func applyRead(_ result: [String: String]?) -> [String: String] {
        if case .loaded(let env) = state { return env }
        guard let result else { return [:] }
        state = .loaded(result)
        return result
    }
}

// MARK: - M31 settings fan-out generation

/// A count of the interface settings' changes, carried on every `settings.changed` broadcast
/// as `_generation` so a page can drop one that arrives after a newer one. It is never
/// stored, and never part of `settings.get` (tests/ui/remembered.js).
struct SettingsGeneration: Equatable {
    static let key = "_generation"
    private(set) var value = 0

    /// One more change was made.
    mutating func advance() { value += 1 }

    /// What a page sent to be kept, without the generation it may have echoed back.
    static func keepable(_ changes: [String: Any]) -> [String: Any] {
        changes.filter { $0.key != key }
    }

    /// A broadcast with the generation it belongs to.
    static func stamped(_ changed: [String: Any], _ generation: Int) -> [String: Any] {
        var payload = changed
        payload[key] = generation
        return payload
    }
}

// MARK: - M32 keybindings cache

/// What the pages were last given of `keybindings.json`, and a revision that goes up every
/// time that changes: a read that finds the file changed, a sync, or an edit from Settings.
/// A read by one window that finds the file changed says so, so every other window can be
/// told too (Finding 16 / B7).
struct KeyBindingsCache: Equatable {
    enum Outcome: Equatable {
        case unchanged(text: String?, revision: Int)
        case diskChanged(text: String?, revision: Int)

        var text: String? {
            switch self {
            case .unchanged(let text, _), .diskChanged(let text, _): return text
            }
        }
        var revision: Int {
            switch self {
            case .unchanged(_, let revision), .diskChanged(_, let revision): return revision
            }
        }
        var changed: Bool {
            if case .diskChanged = self { return true }
            return false
        }
    }

    private(set) var handed: String?
    private(set) var revision = 0
    private(set) var hasReadOnce = false

    func differs(from disk: String?) -> Bool { disk != handed }

    /// A page asks for the file (`keys.get`). The first read of the run is no change to tell
    /// anyone of; a later one that finds the file changed is.
    mutating func read(disk: String?) -> Outcome {
        guard hasReadOnce else {
            hasReadOnce = true
            handed = disk
            revision += 1
            return .unchanged(text: disk, revision: revision)
        }
        return sync(disk: disk)
    }

    /// The shell looks at the file again (coming back to the app, before an edit).
    mutating func sync(disk: String?) -> Outcome {
        guard differs(from: disk) else { return .unchanged(text: disk, revision: revision) }
        hasReadOnce = true
        handed = disk
        revision += 1
        return .diskChanged(text: disk, revision: revision)
    }

    /// Settings wrote the file.
    mutating func wrote(_ text: String) {
        hasReadOnce = true
        handed = text
        revision += 1
    }
}

// MARK: - M33 shortcut recorder & conflict banner

/// Another command in the same mode that already uses a recorded key (or conflicts as a prefix).
struct KeyBindingConflict: Equatable {
    let command: String
    let label: String
    let key: String
}

/// A key recorded for `command` that others already use: Replace or Cancel.
struct ShortcutsConflict: Equatable {
    let mode: String
    let command: String
    let chord: String
    let conflicts: [KeyBindingConflict]
}

/// The one thing Settings ▸ Shortcuts is in the middle of. A broken file outranks
/// everything: it clears a recording or a conflict, and Escape is not taken for a
/// conflict that is no longer shown (Finding 23 / B10).
enum ShortcutsBannerState: Equatable {
    case idle
    case recording(mode: String, command: String)
    case conflict(ShortcutsConflict)
    case notice(String)
    case invalidJSON(String)

    var conflict: ShortcutsConflict? {
        if case .conflict(let conflict) = self { return conflict }
        return nil
    }

    var invalidJSON: String? {
        if case .invalidJSON(let message) = self { return message }
        return nil
    }

    var recordingCommand: (mode: String, command: String)? {
        if case .recording(let mode, let command) = self { return (mode, command) }
        return nil
    }

    /// Moves to the next state and says what to do.
    mutating func apply(_ event: ShortcutsBannerEvent) -> [ShortcutsBannerEffect] {
        switch (self, event) {
        case (.invalidJSON, .setInvalidJSON(nil)):
            self = .idle
            return []
        case (_, .setInvalidJSON(let message?)):
            let stop = recordingCommand.map { [ShortcutsBannerEffect.stopRecorder(mode: $0.mode, command: $0.command)] } ?? []
            self = .invalidJSON(message)
            return stop
        case (_, .setInvalidJSON(nil)):
            return []
        case (.invalidJSON, .startRecording(let mode, let command)):
            // Nothing can be written to a broken file: the recorder stops at once.
            return [.stopRecorder(mode: mode, command: command)]
        case (.invalidJSON, _):
            // Only a file that reads again ends this.
            return []
        case (.recording(let mode, let command), .startRecording(let nextMode, let nextCommand)):
            self = .recording(mode: nextMode, command: nextCommand)
            return mode == nextMode && command == nextCommand ? [] : [.stopRecorder(mode: mode, command: command)]
        case (_, .startRecording(let mode, let command)):
            self = .recording(mode: mode, command: command)
            return []
        case (.recording, .stopRecording):
            self = .idle
            return []
        case (_, .stopRecording):
            return []
        case (_, .recordConflict(let conflict)):
            self = .conflict(conflict)
            return []
        case (_, .showNotice(let message)):
            self = .notice(message)
            return []
        case (.recording(let mode, let command), .applySucceeded), (.recording(let mode, let command), .dismissBanner):
            self = .idle
            return [.stopRecorder(mode: mode, command: command)]
        case (_, .applySucceeded), (_, .dismissBanner):
            self = .idle
            return []
        case (.recording(let mode, let command), .escapePressed):
            self = .idle
            return [.stopRecorder(mode: mode, command: command)]
        case (.conflict(let conflict), .escapePressed):
            self = .idle
            return [.focusCommand(mode: conflict.mode, command: conflict.command)]
        case (_, .escapePressed):
            // Not taken: Settings closes.
            return []
        }
    }
}

enum ShortcutsBannerEvent: Equatable {
    case startRecording(mode: String, command: String)
    case stopRecording
    case recordConflict(ShortcutsConflict)
    case showNotice(String)
    case applySucceeded
    case dismissBanner
    /// What the file's state is now: a message when it is not JSON, nil when it reads.
    case setInvalidJSON(String?)
    case escapePressed
}

enum ShortcutsBannerEffect: Equatable {
    case stopRecorder(mode: String, command: String)
    case focusCommand(mode: String, command: String)
}

// MARK: - M34 shortcuts search & By Key lookup

/// Filter and key-capture state for Settings ▸ Shortcuts.
///
/// Invariant: `.byKey(chord: nil, armed: false)` is never produced (normalized to `.none`),
/// and text search and By Key capture are mutually exclusive by construction.
enum ShortcutsFilterState: Equatable {
    /// No filter active; By Key capture is off.
    case none
    /// Filtering by typed search query (raw string preserved for the search field).
    case text(String)
    /// Filtering by a captured canonical chord (e.g. "Cmd+B") and/or armed waiting for a keypress.
    case byKey(chord: String?, armed: Bool)

    var isCapturingKey: Bool {
        if case .byKey(_, let armed) = self { return armed }
        return false
    }

    var textQuery: String {
        if case .text(let query) = self { return query }
        return ""
    }

    var capturedChord: String? {
        if case .byKey(let chord, _) = self { return chord }
        return nil
    }

    var hasActiveFilter: Bool {
        switch self {
        case .none:
            return false
        case .text(let query):
            return !query.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        case .byKey(let chord, _):
            return chord != nil
        }
    }

    /// Moves to the next filter state and returns side effects for the view.
    mutating func apply(_ event: ShortcutsFilterEvent) -> [ShortcutsFilterEffect] {
        switch (self, event) {
        case (_, .setText(let raw)):
            self = raw.isEmpty ? .none : .text(raw)
            return []
        case (.none, .toggleByKey):
            self = .byKey(chord: nil, armed: true)
            return [.stopRowRecording]
        case (.text, .toggleByKey):
            self = .byKey(chord: nil, armed: true)
            return [.stopRowRecording, .clearSearchField]
        case (.byKey(let chord, armed: true), .toggleByKey):
            self = chord != nil ? .byKey(chord: chord, armed: false) : .none
            return []
        case (.byKey(let chord, armed: false), .toggleByKey):
            self = .byKey(chord: chord, armed: true)
            return [.stopRowRecording]
        case (.byKey(_, armed: true), .capturedChord(let chord)):
            guard !chord.isEmpty else { return [] }
            self = .byKey(chord: chord, armed: true)
            return []
        case (_, .capturedChord):
            return []
        case (.byKey(let chord, armed: true), .disarmByKey):
            self = chord != nil ? .byKey(chord: chord, armed: false) : .none
            return []
        case (_, .disarmByKey):
            return []
        case (.none, .clearFilter):
            return []
        case (.text, .clearFilter):
            self = .none
            return [.clearSearchField]
        case (.byKey, .clearFilter):
            self = .none
            return []
        }
    }
}

enum ShortcutsFilterEvent: Equatable {
    case setText(String)
    case toggleByKey
    case capturedChord(String)
    case disarmByKey
    case clearFilter
}

enum ShortcutsFilterEffect: Equatable {
    case stopRowRecording
    case clearSearchField
}

/// Ordered Escape priority in Settings ▸ Shortcuts:
/// (1) cancel active row recording -> (2) disarm By Key capture -> (3) clear active search/key filter ->
/// (4) cancel conflict banner -> (5) pass through so Settings window closes.
enum ShortcutsEscapeOutcome: Equatable {
    case cancelledRecording(mode: String, command: String)
    case disarmedByKey
    case clearedFilter(clearSearchField: Bool)
    case cancelledConflict(mode: String, command: String)
    case passThrough
}

enum ShortcutsEscape {
    static func handle(banner: inout ShortcutsBannerState, filter: inout ShortcutsFilterState) -> ShortcutsEscapeOutcome {
        if case .recording = banner {
            let effects = banner.apply(.escapePressed)
            if case .stopRecorder(let mode, let command)? = effects.first {
                return .cancelledRecording(mode: mode, command: command)
            }
        }
        if filter.isCapturingKey {
            _ = filter.apply(.disarmByKey)
            return .disarmedByKey
        }
        if filter.hasActiveFilter {
            let effects = filter.apply(.clearFilter)
            return .clearedFilter(clearSearchField: effects.contains(.clearSearchField))
        }
        if case .conflict = banner {
            let effects = banner.apply(.escapePressed)
            if case .focusCommand(let mode, let command)? = effects.first {
                return .cancelledConflict(mode: mode, command: command)
            }
        }
        return .passThrough
    }
}
