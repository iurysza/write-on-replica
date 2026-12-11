import Foundation

// Shell services A: the pure machines behind Check for Updates (M28), the control server's
// request deduplication (M29/M30) and the login-shell cache (M14). Foundation only, so they
// are unit-tested without AppKit (tests/swift/shell_services_test.swift).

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
