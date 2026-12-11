import AppKit

final class AppDelegate: NSObject, NSApplicationDelegate, NSMenuDelegate, NSMenuItemValidation {
    private(set) var controllers: [DocumentWindowController] = []
    private var harness: UITestHarness?
    /// Scripted runs only: told of each window made, before it shows (the harness's scripted AI).
    var onControllerMade: ((DocumentWindowController) -> Void)?
    private var controlServer: ControlServer?
    private var nextControlID = 0
    private var webRoot: URL?
    private(set) var settings = AppSettings.standard
    private(set) var store = FileStore()
    private(set) var keys = KeyBindings()
    private var asking: Asking = Panels()
    private(set) var credentials = Credentials(saved: KeychainSecret(service: Bundle.main.bundleIdentifier ?? "dev.iurysouza.writeon", account: "LunaRoute API key"))
    private lazy var client = AIClient(credentials: credentials, settings: settings)
    private(set) lazy var settingsPanel: SettingsWindowController = {
        let panel = SettingsWindowController(
            settings: settings, credentials: credentials, client: client,
            whyNoUpdates: { [weak self] in self?.updates.whyNot() },
            onSound: { [weak self] on in
                guard let self else { return }
                self.controllers.forEach { $0.bridge.emit("settings.changed", self.settings.broadcast(["sound": on])) }
            },
            onVim: { [weak self] on in
                guard let self else { return }
                self.controllers.forEach { $0.bridge.emit("settings.changed", self.settings.broadcast(["vim": on])) }
            }
        )
        panel.onTextSize = { [weak self] _ in self?.showTextSize() }
        panel.onTextWidth = { [weak self] _ in self?.showTextWidth() }
        panel.onUISize = { [weak self] _ in self?.showUISize() }
        panel.onScanStrength = { [weak self] _ in self?.showScanStrength() }
        panel.onScanSpeed = { [weak self] _ in self?.showScanSpeed() }
        panel.onScanStyle = { [weak self] _ in self?.showScanStyle() }
        panel.onVimVisualLines = { [weak self] _ in self?.showVimVisualLines() }
        panel.onShareThreads = { [weak self] on in
            guard let self else { return }
            self.controllers.forEach { $0.bridge.emit("settings.changed", self.settings.broadcast(["shareThreads": on])) }
        }
        panel.onShareLinkedIn = { [weak self] on in
            guard let self else { return }
            self.controllers.forEach { $0.bridge.emit("settings.changed", self.settings.broadcast(["shareLinkedIn": on])) }
        }
        panel.onLinkedInJoke = { [weak self] on in
            guard let self else { return }
            self.controllers.forEach { $0.bridge.emit("settings.changed", self.settings.broadcast(["linkedInJoke": on])) }
        }
        panel.onFont = { [weak self] name in
            guard let self else { return }
            self.controllers.forEach { $0.bridge.emit("settings.changed", self.settings.broadcast(["font": name])) }
        }
        panel.systemIsDark = { [weak self] in self?.systemIsDark ?? true }
        panel.themes = themes
        panel.onLook = { [weak self] in self?.showLook() }
        panel.keysFile = { [weak self] in self?.keys.fileURL ?? URL(fileURLWithPath: "/") }
        panel.onRevealKeys = { [weak self] in self?.openKeybindings(nil) }
        panel.keysCatalog = { [weak self] in (self?.keys.catalog ?? [], self?.keys.invalidJson) }
        panel.onCheckKeys = { [weak self] in self?.reloadKeysIfChanged() }
        panel.onSyncKeysFromDisk = { [weak self] in self?.syncKeysFromDisk() }
        panel.onSetKey = { [weak self] mode, command, newKeys, conflicts in
            self?.editKeys { try $0.applySet(mode: mode, command: command, keys: newKeys, replacing: conflicts) }
        }
        panel.onClearKey = { [weak self] mode, command in
            self?.editKeys { try $0.applyClear(mode: mode, command: command) }
        }
        panel.onResetKey = { [weak self] mode, command in
            self?.editKeys { try $0.applyReset(mode: mode, command: command) }
        }
        panel.onResetAllKeys = { [weak self] in
            self?.editKeys { try $0.applyResetAll() }
        }
        settingsMade = true
        return panel
    }()
    private(set) lazy var themes = Theme.all(in: webRoot)
    var systemLookOverride: Bool? {
        didSet { showLook() }
    }
    var systemIsDark: Bool { systemLookOverride ?? (NSApp.effectiveAppearance.bestMatch(from: [.aqua, .darkAqua]) == .darkAqua) }
    private var systemLookWatch: NSKeyValueObservation?
    var look: WindowLook { settings.look(among: themes, systemIsDark: systemIsDark) }

    func showLook() {
        let look = look
        for controller in controllers where controller.look != look {
            controller.apply(look: look)
            controller.bridge.emit("settings.changed", settings.broadcast(look.told))
        }
        if settingsMade { settingsPanel.showThemes() }
    }

    /// Whether the Settings window's controls exist yet. They are made when first asked for.
    private var settingsMade = false
    private var appLifecycle: AppLifecycle = .initial
    /// A UI test run: never in front, and nothing shown that waits for a person.
    private var scriptedRun = false
    private var scripted: Bool { scriptedRun }
    /// Whether opening another window creates a real controller (always true in the real app,
    /// opt-in via `--multi-window` or `test.multiWindow` in scripted runs so single-window
    /// tests keep `windowsAskedFor`).
    var allowsMultiWindow = true
    private var isTerminating: Bool { appLifecycle.isTerminating }
    /// Windows closed with writes still queued, kept alive until those land (Finding 11).
    private(set) var closingControllers: [DocumentWindowController] = []
    private var quitContinuation: ((Bool) -> Void)?
    private var cliDrainTimer: DispatchWorkItem?
    /// The Open panel is up. One at a time.
    private var choosing = false
    /// The windows a scripted run was asked for beyond its one. It opens none of them.
    private(set) var windowsAskedFor: [DocumentStart] = []
    private(set) lazy var updates = Updates(scripted: scripted)
    private var waitingUpdate: Updates.Staged?
    private(set) var updateMachine = UpdateMachine()
    private weak var lastActiveController: DocumentWindowController?

    /// Checking and correcting are there to be turned on (Edit ▸ Spelling and Grammar,
    /// Substitutions) and are off until they are, so the page shows what was typed. These
    /// are the settings WebKit keeps them under; unset, some would follow the system's.
    static let typingDefaults: [String: Any] = [
        "WebContinuousSpellCheckingEnabled": false,
        "WebGrammarCheckingEnabled": false,
        "WebAutomaticSpellingCorrectionEnabled": false,
        "WebAutomaticQuoteSubstitutionEnabled": false,
        "WebAutomaticDashSubstitutionEnabled": false,
        "WebAutomaticTextReplacementEnabled": false,
    ]

    func applicationWillFinishLaunching(_ notification: Notification) {
        UserDefaults.standard.register(defaults: Self.typingDefaults)
        NSWindow.allowsAutomaticWindowTabbing = false
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        guard let root = AssetSchemeHandler.locateWebRoot() else {
            FileHandle.standardError.write(Data("Write On cannot find its page (web/index.html).\n".utf8))
            exit(70)
        }
        webRoot = root
        systemLookWatch = NSApp.observe(\.effectiveAppearance) { [weak self] _, _ in
            DispatchQueue.main.async { self?.showLook() }
        }
        NSApp.mainMenu = MainMenu.build(for: self)
        let scriptedTest = UITestOptions.parse(CommandLine.arguments) != nil
        let waiting: [URL]
        if case .openWaiting(let urls) = appLifecycle.apply(.didFinishLaunching(scripted: scriptedTest)).first {
            waiting = urls
        } else {
            waiting = []
        }
        NSWorkspace.shared.notificationCenter.addObserver(
            self, selector: #selector(willSleep(_:)), name: NSWorkspace.willSleepNotification, object: nil
        )

        if let test = UITestOptions.parse(CommandLine.arguments) {
            // A scripted run starts from the settings it names and saves nothing. It is
            // silent unless it asks for sound, keeps its files in a folder of its own,
            // answers its own questions, and types as the app does when new, whatever
            // has been turned on in the Edit menu since.
            scriptedRun = true
            allowsMultiWindow = test.multiWindow
            var initial = test.settings
            if initial["sound"] == nil { initial["sound"] = false }
            settings = AppSettings(defaults: nil, initial: initial)
            store = FileStore(stateDirectory: test.state)
            keys = KeyBindings(directory: test.state)
            let answers = ScriptedAsking(folder: test.output)
            asking = answers
            UserDefaults.standard.setVolatileDomain(Self.typingDefaults, forName: UserDefaults.argumentDomain)
            // The keychain is the person's: a scripted run keeps a saved key in memory. It
            // uses the key and the address in its environment only where they were meant:
            // against the real service when it says it is a live run (`--ai live`),
            // otherwise only if the address is on this Mac. It asks the login shell for a
            // key only when live. And unless it is live, its client asks nothing that is
            // not on this Mac, whatever address and key a scenario gives it.
            var environment = ProcessInfo.processInfo.environment
            let named = Credentials(saved: MemorySecret(), environment: environment, readShell: nil).address()
            let local = named.flatMap(AIWire.web).map(AIClient.isOnThisMac) ?? false
            if !test.aiLive, !local { (Credentials.keyNames + Credentials.addressNames).forEach { environment[$0] = nil } }
            // Which way a service is spoken to and which model is asked are a scenario's
            // to say, not whoever runs it.
            if !test.aiLive { (Credentials.formatNames + Credentials.modelNames).forEach { environment[$0] = nil } }
            credentials = Credentials(saved: MemorySecret(), environment: environment, readShell: test.aiLive ? LoginShell.read : nil)
            client = AIClient(credentials: credentials, settings: settings, idle: test.aiIdle ?? 60, localOnly: !test.aiLive)

            let restored = restoreStarts()
            let start = restored.first ?? untitledStart()
            guard let controller = openWindow(start, pageSize: test.pageSize) else { exit(70) }
            for extra in restored.dropFirst() { openWindow(extra, pageSize: test.pageSize) }
            if !restored.isEmpty { saveSession(clean: false) }
            if let socketPath = ControlServer.explicitSocketPath(from: CommandLine.arguments) {
                startControlServer(at: socketPath)
            }
            harness = UITestHarness(options: test, controller: controller, app: self, answers: answers)
            harness?.start()
            return
        }

        let restored = restoreStarts()
        for start in restored { openWindow(start) }
        waiting.forEach { open($0) }
        if controllers.isEmpty { openWindow(untitledStart()) }
        if !restored.isEmpty || controllers.contains(where: { $0.fileURL != nil || $0.hasDraft }) {
            saveSession(clean: false)
        }
        startControlServer(at: ControlServer.explicitSocketPath(from: CommandLine.arguments) ?? ControlServer.defaultSocketPath)
        // Not brought to the front by force: the system does that for an app opened from
        // Finder or the Dock, and leaves one alone that was asked to open in the background.
        // A check by itself waits until the app is open, and says nothing unless it has an update.
        DispatchQueue.main.asyncAfter(deadline: .now() + 5) { [weak self] in self?.checkAutomatically() }
    }

    func applicationDidBecomeActive(_ notification: Notification) {
        reloadKeysIfChanged()
    }

    func applicationDidResignActive(_ notification: Notification) {
        guard !isTerminating else { return }
        flushAll(then: {})
    }

    @objc func willSleep(_ notification: Notification) {
        guard !isTerminating else { return }
        flushAll(then: {})
    }

    func restoreStarts() -> [DocumentStart] {
        let store = self.store
        let plan = planSessionRestore(session: store.loadSession(), drafts: store.drafts(), readDisk: { try? store.read($0) })
        plan.discardDraftIDs.forEach { store.discardDraft($0) }
        for id in plan.closeDraftIDs {
            if var draft = store.draft(id) {
                draft.closed = true
                store.keep(draft)
            }
        }
        return plan.starts.map { start in
            switch start {
            case .file(let url, let text): return .file(url, text: text)
            case .draft(let draft): return .draft(draft)
            case .held(let url, let draft, let onDisk): return .held(url, draft: draft, onDisk: onDisk)
            case .recovered(let draft, let unexpected): return .recovered(draft, unexpected: unexpected)
            }
        }
    }

    func saveSession(clean: Bool) {
        guard !isTerminating || clean else { return }
        let entries: [SessionEntry] = controllers.filter { $0.isOpen }.compactMap { c in
            if let url = c.fileURL {
                return SessionEntry(kind: .file, id: c.id, path: url.path)
            }
            if c.hasDraft {
                return SessionEntry(kind: .draft, id: c.id, path: nil)
            }
            return nil
        }
        // A clean record is the last word before quitting: on disk before the app goes. Others
        // need not hold the main thread behind slow writes.
        store.saveSession(Session(entries: entries, clean: clean), wait: clean)
    }

    func reloadKeysIfChanged() {
        syncKeysFromDisk()
    }

    func syncKeysFromDisk() {
        let (changed, text) = keys.syncFromDisk()
        guard changed else { return }
        MainMenu.show(keys.menu, in: NSApp.mainMenu)
        if settingsMade { settingsPanel.refreshKeys() }
        controllers.forEach { $0.keysChanged(text) }
    }

    private func keysDiskChanged(_ text: String?, from source: DocumentWindowController) {
        MainMenu.show(keys.menu, in: NSApp.mainMenu)
        if settingsMade { settingsPanel.refreshKeys() }
        for controller in controllers where controller !== source && controller.keysRevision < keys.revision {
            controller.keysChanged(text)
        }
    }

    private func editKeys(_ work: (KeyBindings) throws -> String?) -> String? {
        do {
            let text = try work(keys)
            MainMenu.show(keys.menu, in: NSApp.mainMenu)
            if settingsMade { settingsPanel.refreshKeys() }
            if let text {
                controllers.forEach { $0.keysChanged(text) }
            }
            return nil
        } catch {
            return error.localizedDescription
        }
    }

    /// A click on the Dock icon with no window to show: a new one, which is the app's to
    /// open. AppKit is not to try opening a document of its own, here or at launch.
    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        guard !flag else { return true }
        openWindow(untitledStart())
        return false
    }

    func applicationShouldOpenUntitledFile(_ sender: NSApplication) -> Bool { false }

    func applicationSupportsSecureRestorableState(_ app: NSApplication) -> Bool { true }

    func application(_ application: NSApplication, open urls: [URL]) {
        for effect in appLifecycle.apply(.openURLs(urls)) {
            if case .open(let now) = effect { now.forEach { open($0) } }
        }
    }

    private func untitledStart() -> DocumentStart {
        if settings.welcomed { return .blank }
        settings.welcomed = true
        return .welcome
    }

    private var front: DocumentWindowController? {
        let open = controllers.filter { $0.isOpen }
        // A scripted run's windows all claim to be main (simulatesKeyState), so only a real
        // main window counts here; otherwise the window brought forward last does.
        if let main = open.first(where: { !$0.window.simulatesKeyState && $0.window.isMainWindow }) { return main }
        if let last = lastActiveController, let live = open.first(where: { $0 === last }) { return live }
        return open.last
    }

    @discardableResult
    func openWindow(_ start: DocumentStart, pageSize: NSSize? = nil, force: Bool = false) -> DocumentWindowController? {
        guard let webRoot else { fatalError("openWindow before launch finished") }
        if scripted, !force, !allowsMultiWindow, !controllers.isEmpty {
            windowsAskedFor.append(start)
            return nil
        }
        nextControlID += 1
        let controlID = "w\(nextControlID)"
        let controller = DocumentWindowController(
            webRoot: webRoot, settings: settings, store: store, keys: keys, asking: asking, ai: client,
            start: start, pageSize: pageSize, scripted: scripted, look: look, controlID: controlID
        )
        controller.onClosed = { [weak self] closed in
            guard let self else { return }
            self.controllers.removeAll { $0 === closed }
            if self.lastActiveController === closed { self.lastActiveController = nil }
            if !closed.isClosed, !self.closingControllers.contains(where: { $0 === closed }) {
                self.closingControllers.append(closed)
            }
            if !self.isTerminating { self.saveSession(clean: false) }
        }
        controller.onWriteDrained = { [weak self] done in
            self?.closingControllers.removeAll { $0 === done }
        }
        controller.onSessionChanged = { [weak self] in
            self?.saveSession(clean: false)
        }
        controller.onBecameMain = { [weak self] became in
            guard let self, became.isOpen, self.controllers.contains(where: { $0 === became }) else { return }
            self.lastActiveController = became
        }
        controller.onOpenRequest = { [weak self] from in
            self?.chooseAndOpen(from: from)
        }
        controller.onKeysDiskChanged = { [weak self] text, from in
            self?.keysDiskChanged(text, from: from)
        }
        controller.onKeysResolved = { [weak self] untold, from in
            guard let self else { return }
            MainMenu.show(self.keys.menu, in: NSApp.mainMenu)
            if self.settingsMade { self.settingsPanel.refreshKeys() }
            if !untold.isEmpty {
                self.asking.tell("Some of your keys could not be used.", detail: untold.joined(separator: "\n") + "\n\nThe rest of \(KeyBindings.fileName) is in use. Write On ▸ Open Keybindings File… shows it.", for: from.window)
            }
        }
        controller.onTextSize = { [weak self] from in
            self?.showTextSize(except: from)
        }
        controller.onTextWidth = { [weak self] from in
            self?.showTextWidth(except: from)
        }
        controller.onUISize = { [weak self] from in
            self?.showUISize(except: from)
        }
        controller.onVimVisualLines = { [weak self] from in
            self?.showVimVisualLines(except: from)
        }
        controller.onSettingChanged = { [weak self] changed, from in
            self?.showSharedSettings(changed, except: from)
        }
        controller.onAppCommand = { [weak self] name, from in
            switch name {
            case "new": self?.newDocument(nil)
            case "close": from.window.performClose(nil)
            case "settings": self?.showSettings(nil)
            case "minimize": from.window.performMiniaturize(nil)
            case "quit": NSApp.terminate(nil)
            default: break
            }
        }
        if let before = controllers.last, !scripted {
            let origin = before.window.frame.origin
            controller.window.setFrameOrigin(NSPoint(x: origin.x + 24, y: origin.y - 24))
        }
        controllers.append(controller)
        onControllerMade?(controller)
        lastActiveController = controller
        controller.show()
        if controller.fileURL != nil || controller.hasDraft {
            saveSession(clean: false)
        }
        return controller
    }

    func open(_ url: URL, preferring current: DocumentWindowController? = nil) {
        let url = url.standardizedFileURL
        if let showing = controllers.first(where: { $0.isOpen && $0.fileURL == url }) {
            showing.show()
            return
        }
        let text: String
        do {
            text = try store.read(url)
        } catch {
            asking.tell("The document “\(url.lastPathComponent)” could not be opened.", detail: error.localizedDescription, for: current?.window)
            return
        }
        store.noteRecent(url)
        let unwritten = pristineWindow(preferring: current)
        if let unwritten {
            unwritten.load(url, text: text)
            unwritten.show()
        } else {
            openWindow(.file(url, text: text))
        }
    }

    private func pristineWindow(preferring current: DocumentWindowController?) -> DocumentWindowController? {
        if let current, current.isOpen, current.isPristine, controllers.contains(where: { $0 === current }) { return current }
        return controllers.first { $0.isOpen && $0.isPristine }
    }

    private func chooseAndOpen(from controller: DocumentWindowController?) {
        guard !choosing else { return }
        choosing = true
        asking.whatToOpen(for: controller?.window) { [weak self, weak controller] urls in
            self?.choosing = false
            urls.forEach { self?.open($0, preferring: controller) }
        }
    }

    @objc func showAbout(_ sender: Any?) {
        NSApp.orderFrontStandardAboutPanel(options: Self.aboutOptions(Bundle.main.infoDictionary ?? [:]))
    }

    static func aboutOptions(_ info: [String: Any]) -> [NSApplication.AboutPanelOptionKey: Any] {
        guard let source = info["WriteOnSource"] as? String else { return [:] }
        if source == "v" + (info["CFBundleShortVersionString"] as? String ?? "") {
            guard let commit = info["WriteOnCommit"] as? String else { return [:] }
            return [.version: commit]
        }
        return [.applicationVersion: source.hasPrefix("v") ? String(source.dropFirst()) : source, .version: "development"]
    }

    @objc func checkForUpdates(_ sender: Any?) {
        guard !updateMachine.isBusy else { return }
        if let why = updates.whyNot() {
            return asking.tell("This copy of Write On cannot update itself.", detail: why, for: nil)
        }
        guard updateMachine.apply(.startCheck(byItself: false)).contains(.runCheck) else { return }
        let cancel: () -> Void = { [weak self] in self?.cancelUpdateCheck() }
        asking.working("Checking for updates…", cancel: cancel)
        updates.check(note: { [weak self] note in self?.asking.working(note, cancel: cancel) }) { [weak self] outcome in
            guard let self else { return }
            self.asking.working(nil, cancel: nil)
            switch outcome {
            case .canceled, .skipped:
                _ = self.updateMachine.apply(.checkFinishedNoUpdate)
            case .current(let version):
                _ = self.updateMachine.apply(.checkFinishedNoUpdate)
                self.asking.inform("Write On is up to date.", detail: "You have version \(version), the latest.", for: nil)
            case .failed(let message, let detail):
                _ = self.updateMachine.apply(.checkFinishedNoUpdate)
                self.asking.tell(message, detail: detail, for: nil)
            case .ready(let release, let staged):
                self.offer(release, staged)
            }
        }
    }

    private func cancelUpdateCheck() {
        if updateMachine.apply(.cancelCheck).contains(.cancelTask) { updates.cancel() }
    }

    static let updateInterval: TimeInterval = 24 * 60 * 60

    func checkAutomatically(now: Date = Date()) {
        guard settings.checksForUpdates, !updateMachine.isBusy, updates.whyNot() == nil else { return }
        if let last = settings.updatesCheckedAt, now.timeIntervalSince(last) < Self.updateInterval { return }
        guard updateMachine.apply(.startCheck(byItself: true)).contains(.runCheck) else { return }
        let skipping = settings.skippedUpdate.flatMap(Updates.Version.init)
        updates.check(skipping: skipping, note: { _ in }) { [weak self] outcome in
            guard let self else { return }
            switch outcome {
            case .failed, .canceled:
                _ = self.updateMachine.apply(.checkFinishedNoUpdate)
            case .current, .skipped:
                _ = self.updateMachine.apply(.checkFinishedNoUpdate)
                self.settings.updatesCheckedAt = now
            case .ready(let release, let staged):
                self.settings.updatesCheckedAt = now
                self.offer(release, staged)
            }
        }
    }

    private func offer(_ release: Updates.Release, _ staged: Updates.Staged) {
        guard updateMachine.apply(.checkFinishedReady(version: release.version.description)).contains(.presentOffer),
              case .offering(_, let byItself) = updateMachine.state
        else {
            updates.discard(staged)
            return
        }
        let current = updates.copy.version?.description ?? ""
        asking.whetherToUpdate(to: release.version.description, from: current, notes: release.notes) { [weak self] install in
            guard let self else { return }
            guard install else {
                if self.updateMachine.apply(.offerDeclined).contains(.discardStaged) { self.updates.discard(staged) }
                if byItself { self.settings.skippedUpdate = release.version.description }
                return
            }
            guard self.updateMachine.apply(.offerAccepted).contains(.requestTerminate) else {
                self.updates.discard(staged)
                return
            }
            self.waitingUpdate = staged
            guard self.scripted else {
                NSApp.terminate(nil)
                if self.appLifecycle.isRunning, self.waitingUpdate != nil { self.abandonWaitingUpdate() }
                return
            }
            self.flushForQuit(restoreRunningAfter: true) { _ = self.leaving(true) }
        }
    }

    private func abandonWaitingUpdate() {
        if let staged = waitingUpdate { updates.discard(staged) }
        waitingUpdate = nil
        _ = updateMachine.apply(.terminateAborted)
    }

    @objc func newDocument(_ sender: Any?) {
        openWindow(.blank)
    }

    @objc func openDocument(_ sender: Any?) {
        chooseAndOpen(from: front)
    }

    @objc func openRecent(_ sender: NSMenuItem) {
        if let url = sender.representedObject as? URL { open(url, preferring: front) }
    }

    @objc func openDraft(_ sender: NSMenuItem) {
        if let id = sender.representedObject as? String { openDraft(id: id, preferring: front) }
    }

    func openDraft(id: String, preferring current: DocumentWindowController? = nil) {
        if let showing = controllers.first(where: { $0.isOpen && $0.id == id }) {
            showing.show()
            return
        }
        guard let draft = store.draft(id) else { return }
        let unwritten = pristineWindow(preferring: current)
        if draft.held, let path = draft.path {
            let url = URL(fileURLWithPath: path).standardizedFileURL
            if let onDisk = try? store.read(url) {
                if let unwritten {
                    unwritten.loadHeld(url, draft: draft, onDisk: onDisk)
                    unwritten.show()
                } else {
                    openWindow(.held(url, draft: draft, onDisk: onDisk))
                }
                return
            }
        }
        if let unwritten {
            unwritten.loadDraft(draft)
            unwritten.show()
        } else {
            openWindow(draft.path != nil ? .recovered(draft, unexpected: false) : .draft(draft))
        }
    }

    @objc func clearRecents(_ sender: Any?) {
        store.clearRecents()
    }

    @objc func showWelcome(_ sender: Any?) {
        openWindow(.welcome)
    }

    @objc func showSettings(_ sender: Any?) {
        if !scripted { settingsPanel.show() }
    }

    private func showTextSize(except source: DocumentWindowController? = nil) {
        let size = settings.textSize
        for controller in controllers where controller !== source {
            controller.bridge.emit("settings.changed", settings.broadcast(["textSize": size]))
        }
        if settingsMade { settingsPanel.showTextSize() }
    }

    private func showTextWidth(except source: DocumentWindowController? = nil) {
        let width = settings.textWidth.rawValue
        for controller in controllers where controller !== source {
            controller.bridge.emit("settings.changed", settings.broadcast(["textWidth": width]))
        }
        if settingsMade { settingsPanel.showTextWidth() }
    }

    private func showUISize(except source: DocumentWindowController? = nil) {
        let size = settings.uiSize.rawValue
        for controller in controllers where controller !== source {
            controller.bridge.emit("settings.changed", settings.broadcast(["uiSize": size]))
        }
        if settingsMade { settingsPanel.showUISize() }
    }

    private func showScanStrength(except source: DocumentWindowController? = nil) {
        let strength = settings.scanStrength.rawValue
        for controller in controllers where controller !== source {
            controller.bridge.emit("settings.changed", settings.broadcast(["scanStrength": strength]))
        }
        if settingsMade { settingsPanel.showScanStrength() }
    }

    private func showScanSpeed(except source: DocumentWindowController? = nil) {
        let speed = settings.scanSpeed.rawValue
        for controller in controllers where controller !== source {
            controller.bridge.emit("settings.changed", settings.broadcast(["scanSpeed": speed]))
        }
        if settingsMade { settingsPanel.showScanSpeed() }
    }

    private func showScanStyle(except source: DocumentWindowController? = nil) {
        let style = settings.scanStyle.rawValue
        for controller in controllers where controller !== source {
            controller.bridge.emit("settings.changed", settings.broadcast(["scanStyle": style]))
        }
        if settingsMade { settingsPanel.showScanStyle() }
    }

    private func showVimVisualLines(except source: DocumentWindowController? = nil) {
        let on = settings.vimVisualLines
        for controller in controllers where controller !== source {
            controller.bridge.emit("settings.changed", settings.broadcast(["vimVisualLines": on]))
        }
        if settingsMade { settingsPanel.showVimVisualLines() }
    }

    private func showSharedSettings(_ changed: [String: Bool], except source: DocumentWindowController? = nil) {
        for controller in controllers where controller !== source {
            controller.bridge.emit("settings.changed", settings.broadcast(changed))
        }
        guard settingsMade else { return }
        if changed["vim"] != nil { settingsPanel.showVim() }
        if changed["sound"] != nil { settingsPanel.showSound() }
        if changed["shareThreads"] != nil { settingsPanel.showShareThreads() }
        if changed["shareLinkedIn"] != nil { settingsPanel.showShareLinkedIn() }
        if changed["linkedInJoke"] != nil { settingsPanel.showLinkedInJoke() }
    }

    @objc func openKeybindings(_ sender: Any?) {
        do {
            try keys.make()
        } catch {
            asking.tell("The keybindings file could not be made.", detail: error.localizedDescription, for: front?.window)
            return
        }
        if !scripted { NSWorkspace.shared.activateFileViewerSelecting([keys.fileURL]) }
    }

    @objc func pageCommand(_ sender: NSMenuItem) {
        if let name = sender.representedObject as? String { front?.command(name) }
    }

    @objc func saveDocument(_ sender: Any?) {
        front?.command("save")
    }

    @objc func saveDocumentAs(_ sender: Any?) {
        front?.command("save-as")
    }

    func validateMenuItem(_ item: NSMenuItem) -> Bool {
        switch item.action {
        case #selector(pageCommand(_:)), #selector(saveDocument(_:)), #selector(saveDocumentAs(_:)):
            guard let front, !front.isAsking else { return false }
            if let name = item.representedObject as? String, let on = front.isOn(name) { item.state = on ? .on : .off }
            switch item.representedObject as? String {
            case "view.fontLarger": return settings.textSize < AppSettings.textSizes.last ?? 0
            case "view.fontSmaller": return settings.textSize > AppSettings.textSizes.first ?? 0
            case "view.fontReset": return settings.textSize != AppSettings.usualTextSize
            default: return true
            }
        case #selector(openDocument(_:)):
            return !choosing
        case #selector(checkForUpdates(_:)):
            return !updateMachine.isBusy
        default:
            return true
        }
    }

    func menuNeedsUpdate(_ menu: NSMenu) {
        guard menu.title == MainMenu.openRecentTitle else { return }
        menu.removeAllItems()
        let recents = store.recents
        for url in recents {
            let item = NSMenuItem(title: url.lastPathComponent, action: #selector(openRecent(_:)), keyEquivalent: "")
            item.target = self
            item.representedObject = url
            item.toolTip = url.path
            menu.addItem(item)
        }
        let openIDs = Set(controllers.map(\.id))
        let closedDrafts = store.closedDrafts().filter { !openIDs.contains($0.id) }
        if !closedDrafts.isEmpty {
            if !recents.isEmpty { menu.addItem(.separator()) }
            let header = NSMenuItem(title: "Drafts", action: nil, keyEquivalent: "")
            header.isEnabled = false
            menu.addItem(header)
            for draft in closedDrafts {
                let item = NSMenuItem(title: draft.menuTitle, action: #selector(openDraft(_:)), keyEquivalent: "")
                item.target = self
                item.representedObject = draft.id
                menu.addItem(item)
            }
        }
        if !recents.isEmpty || !closedDrafts.isEmpty { menu.addItem(.separator()) }
        let clear = NSMenuItem(title: "Clear Menu", action: recents.isEmpty ? nil : #selector(clearRecents(_:)), keyEquivalent: "")
        clear.target = self
        menu.addItem(clear)
    }

    /// How long a page has to answer a CLI request: less than the CLI's own 15 s, so the app
    /// answers first. WRITEON_CONTROL_TIMEOUT_MS overrides it (for tests).
    static let controlTimeout: TimeInterval = {
        if let text = ProcessInfo.processInfo.environment["WRITEON_CONTROL_TIMEOUT_MS"], let ms = Double(text), ms > 0 { return ms / 1000 }
        return 10.0
    }()

    private func startControlServer(at path: String) {
        let server = ControlServer(socketPath: path) { [weak self] method, params, reply in
            guard let self else {
                reply(.failure(.init(code: "shutting_down", message: "Write On is shutting down.")))
                return
            }
            self.handleControlRequest(method: method, params: params, reply: reply)
        }
        do {
            try server.start()
            controlServer = server
        } catch {
            FileHandle.standardError.write(Data("[control] failed to start at \(path): \(error.localizedDescription)\n".utf8))
        }
    }

    func stopControlServer() {
        controlServer?.stop()
        controlServer = nil
    }

    private func handleControlRequest(
        method: String,
        params: [String: Any],
        reply rawReply: @escaping (Result<[String: Any], ControlServer.RPCError>) -> Void
    ) {
        guard appLifecycle.apply(.cliRequestStarted).contains(.acceptCLI) else {
            rawReply(.failure(.init(code: "shutting_down", message: "Write On is quitting.")))
            return
        }
        var windowRequest: DocumentWindowController?
        var finished = false
        let reply: (Result<[String: Any], ControlServer.RPCError>) -> Void = { [weak self] result in
            guard !finished else { return }
            finished = true
            windowRequest?.endControlRequest()
            rawReply(result)
            self?.finishControlRequest()
        }
        if method == "windows" {
            let active = controllers.filter { $0.isOpen }
            let frontController = front
            var entries = Array<[String: Any]?>(repeating: nil, count: active.count)
            let group = DispatchGroup()

            for (index, controller) in active.enumerated() {
                var base: [String: Any] = [
                    "id": controller.controlID,
                    "title": controller.displayTitle,
                    "path": controller.fileURL?.path ?? NSNull(),
                    "front": controller === frontController,
                    "words": 0,
                    "chars": 0,
                    "reviewCount": 0,
                ]
                guard controller.pageIsReady else {
                    entries[index] = base
                    continue
                }
                group.enter()
                // A page that never answers leaves with its base stats, not a hung list (B11).
                var done = false
                let fallback = base
                let timeout = DispatchWorkItem {
                    guard !done else { return }
                    done = true
                    entries[index] = fallback
                    group.leave()
                }
                DispatchQueue.main.asyncAfter(deadline: .now() + Self.controlTimeout, execute: timeout)
                controller.bridge.ask("cli.windowInfo", [:]) { result in
                    guard !done else { return }
                    done = true
                    timeout.cancel()
                    if case .success(let raw) = result, let info = raw as? [String: Any] {
                        if let words = info["words"] as? Int { base["words"] = words }
                        if let chars = info["chars"] as? Int { base["chars"] = chars }
                        if let count = info["reviewCount"] as? Int { base["reviewCount"] = count }
                    }
                    entries[index] = base
                    group.leave()
                }
            }

            group.notify(queue: .main) {
                reply(.success(["windows": entries.compactMap { $0 }]))
            }
            return
        }

        let target: DocumentWindowController?
        if let requested = params["window"] as? String, !requested.isEmpty {
            target = controllers.first { $0.isOpen && $0.controlID == requested }
            if target == nil {
                reply(.failure(.init(
                    code: "unknown_window",
                    message: "No open window with id \"\(requested)\". Run `writeon windows` to list open windows."
                )))
                return
            }
        } else {
            target = front
            if target == nil {
                reply(.failure(.init(code: "no_window", message: "No document window is open in Write On.")))
                return
            }
        }

        guard let controller = target else {
            reply(.failure(.init(code: "no_window", message: "No document window is open in Write On.")))
            return
        }
        guard controller.pageIsReady else {
            reply(.failure(.init(code: "not_ready", message: "Window \"\(controller.controlID)\" is still loading.")))
            return
        }
        guard controller.beginControlRequest() else {
            reply(.failure(.init(code: "unknown_window", message: "Window \"\(controller.controlID)\" is closing.")))
            return
        }
        windowRequest = controller

        var forwarded = params
        forwarded.removeValue(forKey: "window")
        // A page that never answers gets a timeout, so the connection is not held open (B11).
        // `reply` answers once: a late answer from the page is ignored.
        let timeout = DispatchWorkItem {
            reply(.failure(.init(code: "timeout", message: "Window \"\(controller.controlID)\" did not respond in time.")))
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + Self.controlTimeout, execute: timeout)
        controller.bridge.ask("cli.\(method)", forwarded) { result in
            timeout.cancel()
            switch result {
            case .failure(let err):
                reply(.failure(.init(code: "bridge_error", message: err.message)))
            case .success(let raw):
                var dict = raw as? [String: Any] ?? [:]
                if let ok = dict["ok"] as? Bool, !ok {
                    let code = dict["code"] as? String ?? "review_error"
                    let message = dict["error"] as? String ?? "Review command failed."
                    var details = dict
                    details.removeValue(forKey: "ok")
                    details.removeValue(forKey: "code")
                    details.removeValue(forKey: "error")
                    reply(.failure(.init(code: code, message: message, details: details)))
                    return
                }
                dict["window"] = controller.controlID
                if method == "doc.read" {
                    dict["title"] = controller.displayTitle
                    dict["path"] = controller.fileURL?.path ?? NSNull()
                }
                reply(.success(dict))
            }
        }
    }

    func applicationWillTerminate(_ notification: Notification) {
        stopControlServer()
    }

    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        guard appLifecycle.isRunning else { return .terminateCancel }
        beginQuit(restoreRunningAfter: false) { [weak self] in
            let may = self?.leaving(true) ?? true
            self?.endQuit(mayTerminate: may)
            sender.reply(toApplicationShouldTerminate: may)
        }
        return .terminateLater
    }

    private func finishControlRequest() {
        carryOut(appLifecycle.apply(.cliRequestFinished))
    }

    /// Starts quitting: no new CLI requests, the running ones drain (3 s at most), then every
    /// window flushes and a clean session is written. `then` runs after that; its caller says
    /// with `endQuit` whether the app goes. Called again while quitting, it does nothing.
    private func beginQuit(restoreRunningAfter: Bool, then done: @escaping () -> Void) {
        let effects = appLifecycle.apply(.beginTerminate)
        guard !effects.isEmpty else {
            store.ioQueue.async { DispatchQueue.main.async(execute: done) }
            return
        }
        quitContinuation = { [weak self] _ in
            guard let self else { return }
            self.flushAll {
                self.saveSession(clean: true)
                if restoreRunningAfter { self.endQuit(mayTerminate: false, keepClean: true) }
                done()
            }
        }
        if effects.contains(.awaitCLIDrain) {
            cliDrainTimer?.cancel()
            let timer = DispatchWorkItem { [weak self] in
                guard let self else { return }
                self.carryOut(self.appLifecycle.apply(.drainTimedOut))
            }
            cliDrainTimer = timer
            DispatchQueue.main.asyncAfter(deadline: .now() + 3, execute: timer)
        }
        carryOut(effects)
    }

    private func endQuit(mayTerminate: Bool, keepClean: Bool = false) {
        for effect in appLifecycle.apply(.quitFlushFinished(mayTerminate: mayTerminate)) where effect == .resume {
            if !keepClean { saveSession(clean: false) }
        }
    }

    private func carryOut(_ effects: [AppEffect]) {
        for effect in effects where effect == .beginFlushForQuit {
            cliDrainTimer?.cancel()
            cliDrainTimer = nil
            let next = quitContinuation
            quitContinuation = nil
            next?(true)
        }
    }

    private func leaving(_ may: Bool) -> Bool {
        guard let staged = waitingUpdate else { return may }
        guard may else {
            abandonWaitingUpdate()
            return false
        }
        waitingUpdate = nil
        guard updateMachine.apply(.beginInstall).contains(.installAndRelaunch) else {
            updates.discard(staged)
            _ = updateMachine.apply(.terminateAborted)
            return may
        }
        do {
            try updates.install(staged)
        } catch {
            _ = updateMachine.apply(.installFailed)
            asking.tell("Write On could not put the new version in its place.", detail: "\(error.localizedDescription) The version you have is as it was.", for: nil)
            return false
        }
        _ = updateMachine.apply(.installSucceeded)
        updates.reopen(with: controllers.compactMap(\.fileURL))
        return true
    }

    func flushAll(then done: @escaping () -> Void) {
        let open = controllers
        guard !open.isEmpty else {
            store.ioQueue.async { DispatchQueue.main.async(execute: done) }
            return
        }
        let group = DispatchGroup()
        for controller in open {
            group.enter()
            if !controller.isOpen {
                controller.whenCloseFlushed { group.leave() }
            } else {
                controller.flush(closing: false) { group.leave() }
            }
        }
        group.notify(queue: .main) {
            self.store.ioQueue.async { DispatchQueue.main.async(execute: done) }
        }
    }

    func flushForQuit(restoreRunningAfter: Bool = false, then done: @escaping () -> Void) {
        beginQuit(restoreRunningAfter: restoreRunningAfter, then: done)
    }
}
