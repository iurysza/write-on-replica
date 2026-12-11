import AppKit
import WebKit

/// Options for a scripted UI run:
/// `--ui-test <scenario.js> --out <dir> [--size WxH] [--zoom N] [--timeout S] [--ai mock] [--setting name=value]…`
struct UITestOptions {
    let scenario: URL
    let output: URL
    var pageSize = DocumentWindowController.referencePageSize
    var zoom: Double = 1
    var timeout: TimeInterval = 60
    var aiMock = false
    /// `--ai live`: the run asks the real AI service, with the real key.
    var aiLive = false
    /// `--ai-idle <seconds>`: how long the AI client waits on a silent stream, in place of its minute.
    var aiIdle: TimeInterval?
    /// Interface settings the run starts with, as if left that way by an earlier launch.
    var settings: [String: Any] = [:]
    /// Where the run keeps what the app keeps between launches (its drafts). Its own
    /// folder unless it is given another's, to start where that run left off.
    var state: URL
    /// Allow more than one real window in a scripted run (for multi-window scenarios).
    var multiWindow = false

    static func parse(_ arguments: [String]) -> UITestOptions? {
        func value(after flag: String) -> String? {
            guard let i = arguments.firstIndex(of: flag), i + 1 < arguments.count else { return nil }
            return arguments[i + 1]
        }
        guard let scenario = value(after: "--ui-test"), let output = value(after: "--out") else { return nil }
        let folder = URL(fileURLWithPath: output, isDirectory: true)
        var options = UITestOptions(scenario: URL(fileURLWithPath: scenario), output: folder, state: folder.appendingPathComponent("state", isDirectory: true))
        if let state = value(after: "--state") { options.state = URL(fileURLWithPath: state, isDirectory: true) }
        options.multiWindow = arguments.contains("--multi-window")
        if let size = value(after: "--size") {
            let parts = size.lowercased().split(separator: "x").compactMap { Double($0) }
            if parts.count == 2 { options.pageSize = NSSize(width: parts[0], height: parts[1]) }
        }
        if let zoom = value(after: "--zoom").flatMap(Double.init) { options.zoom = zoom }
        if let timeout = value(after: "--timeout").flatMap(Double.init) { options.timeout = timeout }
        options.aiMock = value(after: "--ai") == "mock"
        options.aiLive = value(after: "--ai") == "live"
        options.aiIdle = value(after: "--ai-idle").flatMap(Double.init)
        for (index, argument) in arguments.enumerated() where argument == "--setting" && index + 1 < arguments.count {
            let pair = arguments[index + 1].split(separator: "=", maxSplits: 1).map(String.init)
            guard pair.count == 2 else { continue }
            switch pair[1] {
            case "true": options.settings[pair[0]] = true
            case "false": options.settings[pair[0]] = false
            default: options.settings[pair[0]] = Double(pair[1]).map { $0 as Any } ?? pair[1]
            }
        }
        return options
    }
}

/// Runs one scenario from `tests/ui` inside the real web view and exits with its result.
///
/// The scenario is JavaScript evaluated in the page. Through the bridge it can take
/// snapshots and ask for native mouse and key events, which travel the same path as
/// events from a person: AppKit, WebKit's event handling, then the DOM.
final class UITestHarness {
    private let options: UITestOptions
    private let controller: DocumentWindowController
    private unowned let app: AppDelegate
    private let answers: ScriptedAsking
    private let started = Date()
    private var snapshots: [String] = []
    private var pageErrors: [String] = []
    private var eventNumber = 0
    private var finished = false
    private var rendersAtZoom = false
    /// Times the run came to the front or took the keyboard. It never should; a run that
    /// did has failed, whatever its scenario says.
    private var activations = 0
    private var keyGrabs = 0
    /// The app's saved settings as the run found them. It is to leave them as they were.
    private let savedSettings = UITestHarness.savedSettingsNow()

    private static func savedSettingsNow() -> NSDictionary {
        (Bundle.main.bundleIdentifier.flatMap { UserDefaults.standard.persistentDomain(forName: $0) } ?? [:]) as NSDictionary
    }

    /// The kinds of Mac the app's executable is built for, by the names `lipo` gives them.
    private static var builtFor: [String] {
        let names = [NSBundleExecutableArchitectureARM64: "arm64", NSBundleExecutableArchitectureX86_64: "x86_64"]
        return (Bundle.main.executableArchitectures ?? []).compactMap { names[$0.intValue] }.sorted()
    }

    private var nativeMenus = 0
    /// Optional second headless document window opened by a scenario (test.secondWindow).
    private var extraWindow: DocumentWindowController?
    // The scripted AI provider (`--ai mock`): what to answer next, and what was asked.
    private var aiScript: [String: Any] = [:]
    private var aiRequests: [[String: Any]] = []
    private var aiCanceled: Set<String> = []
    /// Answers that wait for `test.ai { release: true }`.
    private var aiHeld: [() -> Void] = []
    /// Optional semaphore holding `FileStore.ioQueue` for deterministic overlap scenarios.
    private var ioHold: DispatchSemaphore?

    init(options: UITestOptions, controller: DocumentWindowController, app: AppDelegate, answers: ScriptedAsking) {
        self.options = options
        self.controller = controller
        self.app = app
        self.answers = answers
    }

    func start() {
        try? FileManager.default.createDirectory(at: options.output, withIntermediateDirectories: true)
        // The run is set up never to come to the front. If it is brought there anyway, it
        // steps back at once, so the keyboard returns to whatever had it, and the run fails.
        NotificationCenter.default.addObserver(forName: NSApplication.didBecomeActiveNotification, object: nil, queue: .main) { [weak self] _ in
            self?.activations += 1
            NSApp.hide(nil)
            DispatchQueue.main.async { NSApp.unhideWithoutActivation() }
        }
        NSWorkspace.shared.notificationCenter.addObserver(forName: NSWorkspace.didActivateApplicationNotification, object: nil, queue: .main) { [weak self] note in
            let app = note.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication
            if app?.processIdentifier == ProcessInfo.processInfo.processIdentifier { self?.activations += 1 }
        }
        controller.webView.onSuppressedMenu = { [weak self] in self?.nativeMenus += 1 }
        controller.onPageLog = { [weak self] level, message in
            if level == "error" { self?.pageErrors.append(message) }
        }
        registerHandlers()
        if options.zoom != 1 { rendersAtZoom = overrideScale(CGFloat(options.zoom)) }
        if controller.pageIsReady {
            run()
        } else {
            controller.onPageReady = { [weak self] in self?.run() }
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + options.timeout) { [weak self] in
            guard let self else { return }
            self.finish(ok: false, failures: ["timed out after \(Int(self.options.timeout)) s"], logs: [])
        }
    }

    private func run() {
        controller.show()
        let support = options.scenario.deletingLastPathComponent().appendingPathComponent("_harness.js")
        do {
            let prelude = try String(contentsOf: support, encoding: .utf8)
            let source = try String(contentsOf: options.scenario, encoding: .utf8)
            let script = """
            \(prelude)
            void (async () => {
              const t = window.__t;
              try {
                await (async () => {
            \(source)
                })();
                await window.__tFinish();
              } catch (error) {
                await window.__tFinish(error);
              }
            })();
            """
            controller.webView.evaluateJavaScript(script) { [weak self] _, error in
                guard let self, let error else { return }
                let info = (error as NSError).userInfo
                let message = info["WKJavaScriptExceptionMessage"] as? String ?? error.localizedDescription
                let line = (info["WKJavaScriptExceptionLineNumber"] as? Int).map { " (line \($0) of the injected script)" } ?? ""
                self.finish(ok: false, failures: ["the scenario could not start: \(message)\(line)"], logs: [])
            }
        } catch {
            finish(ok: false, failures: ["cannot read the scenario: \(error.localizedDescription)"], logs: [])
        }
    }

    // MARK: Bridge handlers

    private func registerHandlers() {
        let bridge = controller.bridge
        bridge.on("test.snap") { [weak self] params, reply in
            self?.snapshot(named: params["name"] as? String ?? "snapshot", reply: reply)
        }
        // test.pixels { x, y, w, h, near?, within? } -> { ground: [r, g, b], ink: [r, g, b], matching? }
        // The colors painted in a part of the page: `ground` is what most of it shows (what
        // lies behind the text), `ink` the brightest fiftieth of it (the text itself). Given a
        // color as `near`, `matching` counts the pixels no further than `within` from it.
        bridge.on("test.pixels") { [weak self] params, reply in
            self?.pixels(params, reply: reply)
        }
        bridge.on("test.mouse", sync: { [weak self] params in
            try self?.sendMouse(params)
            return nil
        })
        bridge.on("test.key", sync: { [weak self] params in
            try self?.sendKey(params)
            return nil
        })
        // test.timed { key, … } or { type, x, y, … } -> { ms }: sends the key or mouse event
        // and answers when WebKit has presented the frame that shows what it did, with how
        // long that took, by this process's clock. For measuring, not for checking.
        bridge.on("test.timed") { [weak self] params, reply in
            guard let self else { return }
            let began = CACurrentMediaTime()
            do {
                if params["key"] != nil { try self.sendKey(params) } else { try self.sendMouse(params) }
            } catch {
                return reply(.failure(error as? Bridge.Failure ?? Bridge.Failure(error.localizedDescription)))
            }
            self.afterPresentation { reply(.success(["ms": (CACurrentMediaTime() - began) * 1000] as [String: Any])) }
        }
        // test.presented -> {}: answers once WebKit has presented the page as it is now.
        bridge.on("test.presented") { [weak self] _, reply in
            self?.afterPresentation { reply(.success([:] as [String: Any])) }
        }
        // test.metrics -> { app, web?, gpu?, network?, sinceLaunchMs, readyMs }: memory and
        // processor time of this process and of WebKit's processes working for it.
        bridge.on("test.metrics", sync: { [weak self] _ in
            self?.metrics()
        })
        bridge.on("test.writeFile", sync: { [weak self] params in
            guard let self, let name = params["name"] as? String, let base64 = params["base64"] as? String,
                  let data = Data(base64Encoded: base64), !name.contains("/")
            else { throw Bridge.Failure("test.writeFile needs a plain file name and base64 data") }
            try data.write(to: self.options.output.appendingPathComponent(name))
            return nil
        })
        bridge.on("test.options", sync: { [weak self] _ in
            guard let self else { return nil }
            return ["zoom": self.options.zoom, "rendersAtZoom": self.rendersAtZoom, "aiMock": self.options.aiMock, "aiLive": self.options.aiLive] as [String: Any]
        })
        // test.look -> how the window itself is: the theme it is in, whether it is opaque,
        // its ground (#rrggbb, none if it is clear), whether the blur behind the page is
        // in use, and how solid the theme's ground is over it (0 to 1).
        bridge.on("test.look", sync: { [weak self] _ in
            guard let self else { return nil }
            let window = self.controller.window, look = self.controller.look
            let ground = window.backgroundColor.usingColorSpace(.sRGB)
            let hex = ground.map { String(format: "#%02x%02x%02x", Int(($0.redComponent * 255).rounded()), Int(($0.greenComponent * 255).rounded()), Int(($0.blueComponent * 255).rounded())) } ?? ""
            return [
                "theme": look.theme.id, "kind": look.theme.kind.rawValue, "dark": window.appearance?.name == .darkAqua,
                "opaque": window.isOpaque, "ground": (ground?.alphaComponent ?? 0) < 0.01 ? "" : hex,
                "blur": !self.controller.blur.isHidden, "solid": Double(self.controller.tint.layer?.backgroundColor?.alpha ?? 0),
                "fullSize": window.styleMask.contains(.fullSizeContentView),
            ] as [String: Any]
        })
        if options.aiMock { registerScriptedAI() }
        // test.clipboard -> { text }: what the page last copied, read from the run's own pasteboard.
        bridge.on("test.clipboard", sync: { [weak self] _ in
            ["text": self?.controller.pasteboard.string(forType: .string) ?? ""] as [String: Any]
        })
        // test.opened -> { urls }: the pages the document asked the browser for. None was opened.
        bridge.on("test.opened", sync: { [weak self] _ in
            ["urls": self?.controller.askedToOpen.map(\.absoluteString) ?? []] as [String: Any]
        })
        registerFiles()
        registerMenus()
        registerSettings()
        registerUpdates()
        registerAskShell()
        if options.aiLive { registerLoginShell() }
        // What the run looks like from outside, for the scenario that checks it stays out
        // of the way. These are the real states, not the ones simulated for the page.
        bridge.on("test.environment", sync: { [weak self] _ in
            guard let self else { return nil }
            let window = self.controller.window
            let onADisplay = NSScreen.screens.contains { $0.frame.intersects(window.frame) }
            let info = Bundle.main.infoDictionary ?? [:]
            let about = AppDelegate.aboutOptions(info)
            let shown = about[.applicationVersion] as? String ?? info["CFBundleShortVersionString"] as? String ?? ""
            let build = about[.version] as? String ?? info["CFBundleVersion"] as? String ?? ""
            return [
                "active": NSApp.isActive,
                "activations": self.activations,
                "inDock": NSApp.activationPolicy() == .regular,
                "key": NSApp.keyWindow != nil,
                "canBecomeKey": window.canBecomeKey,
                "onADisplay": onADisplay,
                "alpha": Double(window.alphaValue),
                "ignoresMouse": window.ignoresMouseEvents,
                "ownPasteboard": self.controller.pasteboard.name != NSPasteboard.general.name,
                // The home folder the run sees, and where it would keep files under ~/Library.
                // scripts/ui-test.sh gives each run a home of its own. (Saved settings are not
                // files to the app: macOS keeps them for it, by its identifier, home or no home.)
                "home": NSHomeDirectory(),
                "support": FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first?.path ?? NSNull(),
                // The kinds of Mac the app is built for.
                "architectures": Self.builtFor,
                // Where the build came from, as git named it, and its commit (scripts/build-app.sh),
                // and the version line About shows.
                "source": info["WriteOnSource"] as? String ?? NSNull(),
                "commit": info["WriteOnCommit"] as? String ?? NSNull(),
                "about": "Version \(shown) (\(build))",
                // The name macOS gives the app: in the app switcher and the Dock, and in Finder.
                "name": NSRunningApplication.current.localizedName ?? NSNull(),
                "finderName": FileManager.default.displayName(atPath: Bundle.main.bundlePath),
                // And the short name, which the menu bar and About give.
                "shortName": Bundle.main.object(forInfoDictionaryKey: "CFBundleName") as? String ?? NSNull(),
            ] as [String: Any]
        })
        bridge.on("test.done", sync: { [weak self] params in
            let failures = params["failures"] as? [String] ?? []
            let logs = params["logs"] as? [String] ?? []
            // Answer the page first, then leave.
            DispatchQueue.main.async { self?.finish(ok: params["ok"] as? Bool ?? false, failures: failures, logs: logs) }
            return nil
        })
    }

    // MARK: Settings

    /// test.settings { keychainFails?, key?, forget?, address?, format?, model?, pick?, sound?, textSize?, updates?, test?, environment?, picture? } -> what the
    /// Settings window shows afterward. Each change is made the way a person makes it: the
    /// control is given its value and sends its action. The window itself is never put up.
    private func registerSettings() {
        controller.bridge.on("test.settings") { [weak self] params, reply in
            guard let self else { return }
            let panel = self.app.settingsPanel
            let send = { (control: NSControl) in
                if let action = control.action { NSApp.sendAction(action, to: control.target, from: control) }
            }
            if let environment = params["environment"] as? [String: String] {
                self.app.credentials.environment = environment
                panel.refresh()
                panel.showModels()
            }
            // { keychainFails: true } has saving and forgetting a key fail, as a locked keychain would.
            if let fails = params["keychainFails"] as? Bool, let memory = self.app.credentials.saved as? MemorySecret {
                memory.failure = fails ? .saveFailed(-25308) : nil
            }
            if let key = params["key"] as? String {
                panel.keyField.stringValue = key
                send(panel.keyField)
            }
            if params["forget"] as? Bool == true { send(panel.forgetButton) }
            if let address = params["address"] as? String {
                panel.addressField.stringValue = address
                send(panel.addressField)
            }
            if let format = params["format"] as? String {
                // "auto" is the first choice; the others go by the name of the way.
                let index = format == "auto" ? 0 : panel.formatPopup.indexOfItem(withRepresentedObject: format)
                guard index >= 0 else { return reply(.failure(Bridge.Failure("test.settings knows no format called \(format)"))) }
                panel.formatPopup.selectItem(at: index)
                send(panel.formatPopup)
            }
            if let model = params["model"] as? String {
                panel.modelField.stringValue = model
                send(panel.modelField)
            }
            // A model chosen from the list, as a person chooses one.
            if let pick = params["pick"] as? String { panel.modelField.selectItem(withObjectValue: pick) }
            if let sound = params["sound"] as? Bool {
                panel.soundSwitch.state = sound ? .on : .off
                send(panel.soundSwitch)
            }
            if let vim = params["vim"] as? Bool {
                panel.vimSwitch.state = vim ? .on : .off
                send(panel.vimSwitch)
            }
            if let visualLines = params["vimVisualLines"] as? Bool {
                panel.vimVisualLinesSwitch.state = visualLines ? .on : .off
                send(panel.vimVisualLinesSwitch)
            }
            if let name = params["section"] as? String {
                guard let section = SettingsWindowController.Section(rawValue: name) else { return reply(.failure(Bridge.Failure("test.settings knows no section called \(name)"))) }
                panel.show(section: section)
            }
            // A font from the list in Settings, by the name it is listed under.
            if let font = params["font"] as? String {
                let index = panel.fontPopup.indexOfItem(withRepresentedObject: font)
                guard index >= 0 else { return reply(.failure(Bridge.Failure("test.settings lists no font called \(font)"))) }
                panel.fontPopup.selectItem(at: index)
                send(panel.fontPopup)
            }
            // "Other…", and then in the chooser: what is typed in its field, the row taken,
            // and Choose or Cancel.
            if params["otherFont"] as? Bool == true {
                panel.fontPopup.selectItem(withTitle: "Other…")
                send(panel.fontPopup)
            }
            if let typed = params["fontSearch"] as? String {
                panel.fontChooser.searchField.stringValue = typed
                send(panel.fontChooser.searchField)
            }
            // The keyboard in the chooser's field, as a person's keys reach it: through the
            // field's own editor. `fontKeys` is typed, `fontReturn` is the Return key.
            if params["fontKeys"] != nil || params["fontReturn"] as? Bool == true {
                let chooser = panel.fontChooser
                chooser.window.makeFirstResponder(chooser.searchField)
                guard let editor = chooser.searchField.currentEditor() as? NSTextView else { return reply(.failure(Bridge.Failure("the font chooser's field has no editor to type in"))) }
                if let keys = params["fontKeys"] as? String {
                    editor.selectAll(nil)
                    editor.insertText(keys, replacementRange: editor.selectedRange())
                }
                if params["fontReturn"] as? Bool == true { editor.doCommand(by: #selector(NSResponder.insertNewline(_:))) }
            }
            if let name = params["fontRow"] as? String {
                guard let row = panel.fontChooser.listed.firstIndex(of: name) else { return reply(.failure(Bridge.Failure("the font chooser lists no font called \(name)"))) }
                panel.fontChooser.table.selectRowIndexes([row], byExtendingSelection: false)
            }
            if let name = params["chooserPicture"] as? String, let png = panel.chooserPicture(dark: params["dark"] as? Bool) {
                let file = name + ".png"
                try? png.write(to: self.options.output.appendingPathComponent(file))
                self.snapshots.append(file)
            }
            if params["fontChoose"] as? Bool == true { send(panel.fontChooser.chooseButton) }
            if params["fontCancel"] as? Bool == true { send(panel.fontChooser.cancelButton) }
            if params["revealKeys"] as? Bool == true { send(panel.revealButton) }
            // The look the system is in, said by the run instead of asked of the Mac.
            if let dark = params["systemDark"] as? Bool { self.app.systemLookOverride = dark }
            if let mode = params["themeMode"] as? String {
                guard let index = ThemeMode.allCases.firstIndex(where: { $0.rawValue == mode }) else { return reply(.failure(Bridge.Failure("test.settings knows no theme mode called \(mode)"))) }
                panel.themeModeControl.selectedSegment = index
                send(panel.themeModeControl)
            }
            if let list = params["themeList"] as? String {
                guard ["light", "dark"].contains(list) else { return reply(.failure(Bridge.Failure("test.settings knows no list of themes called \(list)"))) }
                panel.themeListControl.selectedSegment = list == "light" ? 0 : 1
                send(panel.themeListControl)
            }
            // A theme in the grid, clicked where it is drawn.
            if let theme = params["theme"] as? String {
                let grid = panel.themeGrid
                guard let index = grid.themes.firstIndex(where: { $0.id == theme }) else { return reply(.failure(Bridge.Failure("the grid shows no theme called \(theme)"))) }
                panel.window?.contentView?.layoutSubtreeIfNeeded()
                let tile = grid.frame(of: index)
                let at = grid.convert(NSPoint(x: tile.midX, y: tile.midY), to: nil)
                if let click = NSEvent.mouseEvent(with: .leftMouseDown, location: at, modifierFlags: [], timestamp: 0, windowNumber: panel.window?.windowNumber ?? 0, context: nil, eventNumber: 0, clickCount: 1, pressure: 1) {
                    grid.mouseDown(with: click)
                }
            }
            // An arrow or Home or End, the grid having the keyboard.
            if let key = params["themeKey"] as? String {
                let keys: [String: Int] = ["left": NSLeftArrowFunctionKey, "right": NSRightArrowFunctionKey, "up": NSUpArrowFunctionKey, "down": NSDownArrowFunctionKey, "home": NSHomeFunctionKey, "end": NSEndFunctionKey]
                guard let code = keys[key], let scalar = UnicodeScalar(code) else { return reply(.failure(Bridge.Failure("test.settings knows no key called \(key)"))) }
                let typed = String(Character(scalar))
                panel.window?.makeFirstResponder(panel.themeGrid)
                if let press = NSEvent.keyEvent(with: .keyDown, location: .zero, modifierFlags: [.function], timestamp: 0, windowNumber: panel.window?.windowNumber ?? 0, context: nil, characters: typed, charactersIgnoringModifiers: typed, isARepeat: false, keyCode: 0) {
                    panel.themeGrid.keyDown(with: press)
                }
            }
            if let through = params["translucent"] as? Bool {
                panel.translucentSwitch.state = through ? .on : .off
                send(panel.translucentSwitch)
            }
            if let strength = params["strength"] as? Int {
                panel.strengthSlider.integerValue = strength
                send(panel.strengthSlider)
            }
            // Keys editor controls in Settings ▸ Shortcuts (Global app shortcuts only).
            let keysEditor = panel.shortcutsEditor
            if let scopeName = params["keysScope"] as? String {
                guard scopeName == KeyBindingsRules.globalMode else {
                    return reply(.failure(Bridge.Failure("test.settings only exposes global shortcuts in Settings (not \(scopeName))")))
                }
            }
            if let query = params["keysSearch"] as? String {
                _ = panel.ensureWindow()
                keysEditor.setSearchText(query)
            }
            if params["keysFocusSearch"] as? Bool == true {
                _ = panel.ensureWindow()
                _ = keysEditor.focusSearchField()
            }
            if params["keysToggleByKey"] as? Bool == true {
                _ = panel.ensureWindow()
                send(keysEditor.byKeyButton)
            }
            if let armed = params["keysByKey"] as? Bool {
                _ = panel.ensureWindow()
                if keysEditor.isCapturingKey != armed {
                    send(keysEditor.byKeyButton)
                }
            }
            if params["keysClearChord"] as? Bool == true {
                _ = panel.ensureWindow()
                keysEditor.clearChordFilterClicked(nil)
            }
            if params["keysResignKey"] as? Bool == true {
                let win = panel.ensureWindow()
                win.resignKey()
            }
            if let cmd = params["keysFocus"] as? String {
                let win = panel.ensureWindow()
                guard let row = keysEditor.row(for: cmd) else {
                    return reply(.failure(Bridge.Failure("keys editor has no row called \(cmd) in \(keysEditor.scope)")))
                }
                win.makeFirstResponder(row.recorder)
            }
            if let cmd = params["keysStartRecord"] as? String {
                let win = panel.ensureWindow()
                guard let row = keysEditor.row(for: cmd) else {
                    return reply(.failure(Bridge.Failure("keys editor has no row called \(cmd) in \(keysEditor.scope)")))
                }
                win.makeFirstResponder(row.recorder)
                row.recorder.startRecording()
            }
            if let press = params["keysPress"] as? [String: Any] {
                let win = panel.ensureWindow()
                do {
                    let (down, _) = try self.buildKeyEvents(press, windowNumber: win.windowNumber)
                    if win.isCapturingKey {
                        if down.modifierFlags.contains(.command) {
                            _ = win.performKeyEquivalent(with: down)
                        } else {
                            win.sendEvent(down)
                        }
                    } else if !win.performKeyEquivalent(with: down) {
                        if let responder = win.firstResponder {
                            responder.keyDown(with: down)
                        } else {
                            return reply(.failure(Bridge.Failure("keysPress: Settings window has no firstResponder")))
                        }
                    }
                } catch {
                    return reply(.failure(error as? Bridge.Failure ?? Bridge.Failure(error.localizedDescription)))
                }
            }
            if params["keysConflictReplace"] as? Bool == true { send(keysEditor.conflictReplaceButton) }
            if params["keysConflictCancel"] as? Bool == true { send(keysEditor.conflictCancelButton) }
            if params["keysDismissNotice"] as? Bool == true { send(keysEditor.dismissNoticeButton) }
            if let cmd = params["keysClear"] as? String {
                guard let row = keysEditor.row(for: cmd) else {
                    return reply(.failure(Bridge.Failure("keys editor has no row called \(cmd)")))
                }
                send(row.clearButton)
            }
            if let cmd = params["keysReset"] as? String {
                guard let row = keysEditor.row(for: cmd) else {
                    return reply(.failure(Bridge.Failure("keys editor has no row called \(cmd)")))
                }
                send(row.resetButton)
            }
            if params["keysResetAll"] as? Bool == true { send(keysEditor.resetAllButton) }
            if let size = params["textSize"] as? Int {
                guard panel.textSizePopup.selectItem(withTag: size) else { return reply(.failure(Bridge.Failure("test.settings knows no text size \(size)"))) }
                send(panel.textSizePopup)
            }
            if let width = params["textWidth"] as? String {
                let index = panel.textWidthPopup.indexOfItem(withRepresentedObject: width)
                guard index >= 0 else { return reply(.failure(Bridge.Failure("test.settings knows no text width called \(width)"))) }
                panel.textWidthPopup.selectItem(at: index)
                send(panel.textWidthPopup)
            }
            if let uiSize = params["uiSize"] as? String {
                guard let size = AppSettings.UISize(rawValue: uiSize),
                      let index = AppSettings.UISize.allCases.firstIndex(of: size)
                else { return reply(.failure(Bridge.Failure("test.settings knows no uiSize called \(uiSize)"))) }
                panel.uiSizeControl.selectedSegment = index
                send(panel.uiSizeControl)
            }
            if let updates = params["updates"] as? Bool {
                panel.updatesSwitch.state = updates ? .on : .off
                send(panel.updatesSwitch)
            }
            if params.isEmpty {
                panel.refresh()
                panel.showModels()
            }
            if params["test"] as? Bool == true { send(panel.testButton) }
            // The notes are filled in when the lookups and the test have come back.
            func answer() {
                guard panel.pending == 0 else { return DispatchQueue.main.asyncAfter(deadline: .now() + 0.02, execute: answer) }
                let size = (params["size"] as? [NSNumber]).flatMap { $0.count == 2 ? NSSize(width: $0[0].doubleValue, height: $0[1].doubleValue) : nil }
                if let name = params["picture"] as? String, let png = panel.picture(dark: params["dark"] as? Bool, size: size) {
                    let file = name + ".png"
                    try? png.write(to: self.options.output.appendingPathComponent(file))
                    self.snapshots.append(file)
                }
                let conflictDefault = keysEditor.conflictCancelButton.keyEquivalent == "\r"
                    ? "cancel"
                    : (keysEditor.conflictReplaceButton.keyEquivalent == "\r" ? "replace" : "")
                let focusedButtonName: String? = panel.window?.firstResponder === keysEditor.conflictCancelButton
                    ? "cancel"
                    : (panel.window?.firstResponder === keysEditor.conflictReplaceButton ? "replace" : nil)
                let focusedButton: Any = focusedButtonName ?? NSNull()
                let focusedRecorder: Any = (panel.window?.firstResponder as? KeyRecorderControl)?.command ?? NSNull()
                let keysRows: [[String: Any]] = keysEditor.rows.map { row in
                    [
                        "command": row.entry.command,
                        "label": row.entry.label,
                        "group": row.entry.group,
                        "keys": row.recorder.keys,
                        "display": row.recorder.displayedText,
                        "custom": row.recorder.isCustom,
                        "inFile": row.entry.inFile,
                        "problem": row.entry.problem ?? NSNull(),
                        "problemVisible": !row.problemLabel.isHidden,
                        "canClear": row.clearButton.isEnabled,
                        "canReset": row.resetButton.isEnabled,
                        "canFocus": row.recorder.canBecomeKeyView,
                        "visible": !row.view.isHidden,
                    ]
                }
                reply(.success([
                    "closeRequests": panel.closeRequests,
                    "keyNote": panel.keyNote.stringValue,
                    "keyField": panel.keyField.stringValue,
                    "forgettable": !panel.forgetButton.isHidden,
                    "address": panel.addressField.stringValue,
                    "addressHint": panel.addressField.placeholderString ?? "",
                    "format": panel.formatPopup.selectedItem?.representedObject as? String ?? "auto",
                    "formatHint": panel.formatPopup.item(at: 0)?.title ?? "",
                    "model": panel.modelField.stringValue,
                    "modelHint": panel.modelField.placeholderString ?? "",
                    "models": panel.modelField.objectValues.compactMap { $0 as? String },
                    "sound": panel.soundSwitch.state == .on,
                    "vim": panel.vimSwitch.state == .on,
                    "vimVisualLines": panel.vimVisualLinesSwitch.state == .on,
                    "section": panel.section.rawValue,
                    "sections": SettingsWindowController.Section.allCases.map(\.title),
                    "font": panel.fontPopup.selectedItem?.representedObject as? String ?? "",
                    "fonts": panel.fontPopup.itemArray.filter { !$0.isSeparatorItem }.map(\.title),
                    "fontNote": panel.fontNote.stringValue,
                    "chooserFonts": panel.fontChooser.listed.count,
                    "chooserFirst": Array(panel.fontChooser.listed.prefix(5)),
                    "chooserPicked": panel.fontChooser.listed.indices.contains(panel.fontChooser.table.selectedRow) ? panel.fontChooser.listed[panel.fontChooser.table.selectedRow] : "",
                    "chooserCanChoose": panel.fontChooser.chooseButton.isEnabled,
                    "keysPath": panel.keysPath.stringValue,
                    "themeMode": ThemeMode.allCases.indices.contains(panel.themeModeControl.selectedSegment) ? ThemeMode.allCases[panel.themeModeControl.selectedSegment].rawValue : "",
                    "themeModes": ThemeMode.allCases.map(\.title),
                    "themeList": panel.themeListControl.selectedSegment == 0 ? "light" : "dark",
                    "themes": panel.themeGrid.themes.map(\.id),
                    "themeNames": panel.themeGrid.themes.map(\.name),
                    "theme": panel.themeGrid.chosen,
                    "themeNote": panel.themeNote.stringValue,
                    "translucent": panel.translucentSwitch.state == .on,
                    "strength": panel.strengthSlider.integerValue,
                    "strengthEnabled": panel.strengthSlider.isEnabled,
                    "keyReachable": panel.keyReachable(),
                    "keysScope": keysEditor.scope,
                    "keysHasModeTabs": false,
                    "keysSearch": keysEditor.searchQuery,
                    "keysSearchFocused": keysEditor.isSearchFieldFocused,
                    "keysByKey": keysEditor.isCapturingKey,
                    "keysFilterChord": keysEditor.capturedChord ?? NSNull(),
                    "keysFilterChordDisplay": keysEditor.capturedChordDisplay,
                    "keysVisibleRows": keysEditor.visibleRows.map(\.entry.command),
                    "keysVisibleGroups": keysEditor.visibleGroupTitles,
                    "keysEmptyMessage": keysEditor.visibleEmptyMessage,
                    "keysRecording": keysEditor.recordingCommand ?? NSNull(),
                    "keysNotice": keysEditor.noticeMessage,
                    "keysHasConflict": keysEditor.pendingConflict != nil,
                    "keysConflictDefault": conflictDefault,
                    "keysFocusedButton": focusedButton,
                    "keysCanResetAll": keysEditor.resetAllButton.isEnabled,
                    "keysFocused": focusedRecorder,
                    "keysRows": keysRows,
                    "clipped": panel.clipped(),
                    "textSize": panel.textSizePopup.selectedItem?.tag ?? 0,
                    "textSizes": panel.textSizePopup.itemArray.map(\.title),
                    "textWidth": panel.textWidthPopup.selectedItem?.representedObject as? String ?? "",
                    "textWidths": panel.textWidthPopup.itemArray.map(\.title),
                    "uiSize": AppSettings.UISize.allCases.indices.contains(panel.uiSizeControl.selectedSegment) ? AppSettings.UISize.allCases[panel.uiSizeControl.selectedSegment].rawValue : "",
                    "uiSizes": AppSettings.UISize.allCases.map(\.title),
                    "updates": panel.updatesSwitch.state == .on,
                    "updatesEnabled": panel.updatesSwitch.isEnabled,
                    "updatesNote": panel.updatesNote.stringValue,
                    "testNote": panel.testNote.stringValue,
                    "shown": panel.isShown,
                ] as [String: Any]))
            }
            answer()
        }
    }

    // MARK: Updates

    /// test.updates { feed?, source?, adHoc?, automatic?, later? } -> { feed, whyNot, busy, reopened, bundle, version, source, signed, checkedAt, skipped }:
    /// what Check for Updates goes by, having first, if they are given, said where it asks
    /// (only this Mac, in a run) and what it takes this copy to be; whether it is at work;
    /// what it would have opened again; and the copy on disk now, as its Info.plist says,
    /// and whether it is signed as this copy was when it started. `automatic` has the app
    /// check by itself, as when it opens, with the clock `later` hours on; `checkedAt` (in
    /// seconds) and `skipped` are what it keeps of its checks by itself.
    private func registerUpdates() {
        controller.bridge.on("test.updates", sync: { [weak self] params in
            guard let self else { return nil }
            let updates = self.app.updates
            if let feed = params["feed"] as? String { updates.feed = URL(string: feed) }
            if let source = params["source"] as? String { updates.copy.source = source }
            if let adHoc = params["adHoc"] as? Bool { updates.copy.adHoc = adHoc }
            if params["automatic"] as? Bool == true {
                let hours = (params["later"] as? NSNumber)?.doubleValue ?? 0
                self.app.checkAutomatically(now: Date().addingTimeInterval(hours * 3600))
            }
            let bundle = updates.copy.bundle
            let info = NSDictionary(contentsOf: bundle.appendingPathComponent("Contents/Info.plist")) as? [String: Any] ?? [:]
            return [
                "feed": updates.feed?.absoluteString ?? NSNull(),
                "whyNot": updates.whyNot() ?? NSNull(),
                "busy": updates.busy || self.app.updateMachine.isBusy,
                "reopened": updates.reopened ?? NSNull(),
                "bundle": bundle.path,
                "version": info["CFBundleShortVersionString"] ?? NSNull(),
                "source": info["WriteOnSource"] ?? NSNull(),
                "signed": updates.copy.requirement.map { Updates.problem(signing: bundle, against: $0) == nil } ?? false,
                "checkedAt": self.app.settings.updatesCheckedAt.map { $0.timeIntervalSince1970 as Any } ?? NSNull(),
                "skipped": self.app.settings.skippedUpdate ?? NSNull(),
            ] as [String: Any]
        })
    }

    // MARK: The login shell

    /// test.loginShell -> { hasKey, hasAddress, ms }: whether the person's login shell has the
    /// key, as the app would find out when started from Finder. Never the key itself.
    private func registerLoginShell() {
        controller.bridge.on("test.loginShell") { _, reply in
            DispatchQueue.global(qos: .userInitiated).async {
                let began = Date()
                let found = LoginShell.read() ?? [:]
                let took = Int(Date().timeIntervalSince(began) * 1000)
                DispatchQueue.main.async {
                    reply(.success([
                        "hasKey": Credentials.keyNames.contains { !(found[$0] ?? "").isEmpty },
                        "hasAddress": Credentials.addressNames.contains { !(found[$0] ?? "").isEmpty },
                        "ms": took,
                    ] as [String: Any]))
                }
            }
        }
    }

    /// test.askShell { shell, started, environment } -> { has }: which of the variables the
    /// app looks for a command shell says are set, asked the way the login shell is asked.
    /// The scenario gives that shell its whole environment and starts it without a profile,
    /// so nothing of the person's is in it; and only the names come back, as from
    /// test.loginShell. (Not test.shell, which is what this app's own shell knows.)
    private func registerAskShell() {
        controller.bridge.on("test.askShell") { params, reply in
            guard let shell = params["shell"] as? String, let started = params["started"] as? [String] else {
                return reply(.failure(Bridge.Failure("test.askShell needs a shell and what to start it with")))
            }
            let environment = params["environment"] as? [String: String] ?? [:]
            DispatchQueue.global(qos: .userInitiated).async {
                let found = LoginShell.read(from: shell, started: started, environment: environment) ?? [:]
                DispatchQueue.main.async {
                    reply(.success(["has": found.filter { !$0.value.isEmpty }.keys.sorted()] as [String: Any]))
                }
            }
        }
    }

    // MARK: The menu bar

    /// A scripted run is never in front, so its menus are never on screen. A scenario reads
    /// them and picks from them here, by the titles on the way: ["File", "Open Recent"].
    private func registerMenus() {
        let bridge = controller.bridge
        // test.menu { path } -> { items }: the menu there as it would open now.
        bridge.on("test.menu", sync: { [weak self] params in
            guard let self, let menu = self.menu(at: params["path"] as? [String] ?? []) else { throw Bridge.Failure("there is no such menu") }
            menu.delegate?.menuNeedsUpdate?(menu)
            return ["items": menu.items.map { self.describe($0) }] as [String: Any]
        })
        // test.pick { path } -> { picked }: chooses the item there as a click on it would.
        bridge.on("test.pick", sync: { [weak self] params in
            guard let self, let path = params["path"] as? [String], let title = path.last, let menu = self.menu(at: Array(path.dropLast())) else {
                throw Bridge.Failure("there is no such menu")
            }
            menu.delegate?.menuNeedsUpdate?(menu)
            guard let item = menu.items.first(where: { $0.title == title }) else { throw Bridge.Failure("there is no item “\(title)”") }
            return ["picked": self.choose(item)] as [String: Any]
        })
    }

    private func menu(at path: [String]) -> NSMenu? {
        path.reduce(NSApp.mainMenu) { menu, title in menu?.items.first { $0.title == title }?.submenu }
    }

    /// Who would get the item's action: its own target, or the first to answer along the
    /// way AppKit takes from the page out to the app. (AppKit's own lookup starts at the
    /// key window, and a scripted run has none.)
    private func target(of item: NSMenuItem) -> NSObject? {
        guard let action = item.action else { return nil }
        if let own = item.target as? NSObject { return own }
        let active = app.controllers.last ?? controller
        let chain: [NSObject] = [active.webView, active.window, active, NSApp, app]
        return chain.first { $0.responds(to: action) }
    }

    private func allows(_ item: NSMenuItem, target: NSObject) -> Bool {
        if let asks = target as? NSMenuItemValidation { return asks.validateMenuItem(item) }
        // The web view is asked only what the app answers for itself: Undo and Redo. WebKit's
        // own answers for the rest reach into the system (asked about the spelling items, it
        // makes the spelling panels, whose places AppKit then saves in the app's settings).
        let ours = [#selector(EditorWebView.undo(_:)), #selector(EditorWebView.redo(_:))]
        if target === controller.webView, let action = item.action, ours.contains(action) {
            return controller.webView.validateUserInterfaceItem(item)
        }
        return true
    }

    private func choose(_ item: NSMenuItem) -> Bool {
        guard let action = item.action, let target = target(of: item), allows(item, target: target) else { return false }
        _ = target.perform(action, with: item)
        return true
    }

    private static let menuKeyNames: [String: String] = {
        var map: [String: String] = [
            "\r": "↩", "\u{1b}": "⎋", "\t": "⇥", " ": "Space",
            "\u{08}": "⌫", "\u{f728}": "⌦",
            "\u{f700}": "↑", "\u{f701}": "↓", "\u{f702}": "←", "\u{f703}": "→",
            "\u{f729}": "↖", "\u{f72b}": "↘", "\u{f72c}": "⇞", "\u{f72d}": "⇟",
        ]
        for n in 1...12 { map[String(UnicodeScalar(UInt32(0xf703 + n))!)] = "F\(n)" }
        return map
    }()

    private func describe(_ item: NSMenuItem) -> [String: Any] {
        var key = ""
        if !item.keyEquivalent.isEmpty {
            let held = item.keyEquivalentModifierMask
            for (flag, sign) in [(NSEvent.ModifierFlags.function, "fn"), (.control, "⌃"), (.option, "⌥"), (.shift, "⇧"), (.command, "⌘")] where held.contains(flag) { key += sign }
            key += Self.menuKeyNames[item.keyEquivalent] ?? item.keyEquivalent.uppercased()
        }
        let target = target(of: item)
        return [
            "title": item.title,
            "key": key,
            "separator": item.isSeparatorItem,
            "alternate": item.isAlternate,
            "submenu": item.hasSubmenu,
            "enabled": item.hasSubmenu || (target.map { allows(item, target: $0) } ?? false),
            "on": item.state == .on,
        ]
    }

    /// Files, and the questions that go with them. A scenario's files live in the run's own
    /// folder and are named without it.
    private func registerFiles() {
        let bridge = controller.bridge
        let folder = options.output
        // test.dialogs { answers? } -> { asked }: what the shell has asked or told the person
        // so far, having first, if `answers` is given, said how to answer what comes next:
        // { save: "name.md" | null }, { open: ["name.md"] }, { unsaved: "save" | "discard" | "cancel" },
        // { changed: "save" | "cancel" } (the file is not as the window left it),
        // any of them with `after`, the milliseconds the answer takes to come.
        bridge.on("test.dialogs", sync: { [weak self] params in
            guard let self else { return nil }
            if let next = params["answers"] as? [[String: Any]] { self.answers.answers = next }
            return ["asked": self.answers.asked] as [String: Any]
        })
        // test.openable { names, markdown? } -> [Bool]: for each of the run's files, whether the
        // Open panel would let it be chosen, by the type this Mac gives it. `markdown` names the
        // endings to treat as Markdown's in place of the app's own, so that a run can stand in
        // for a Mac where nothing says what a Markdown file is.
        bridge.on("test.openable", sync: { params in
            guard let names = params["names"] as? [String] else { throw Bridge.Failure("test.openable needs names") }
            let types = FileStore.openableTypes(markdown: params["markdown"] as? [String] ?? FileStore.markdownExtensions)
            return names.map { name -> Bool in
                let found = (try? folder.appendingPathComponent(name).resourceValues(forKeys: [.contentTypeKey]))?.contentType
                return found.map { type in types.contains { type.conforms(to: $0) } } ?? false
            }
        })
        // test.keys { text? } -> { path, text, problems }: the person's file of keys. With `text`
        // it is first written (null takes it away) and read again, as on coming back to the app.
        bridge.on("test.keys", sync: { [weak self] params in
            guard let self else { return nil }
            let keys = self.app.keys
            if let text = params["text"] as? String {
                try? FileManager.default.createDirectory(at: keys.fileURL.deletingLastPathComponent(), withIntermediateDirectories: true)
                try Data(text.utf8).write(to: keys.fileURL)
            } else if params["text"] is NSNull {
                try? FileManager.default.removeItem(at: keys.fileURL)
            }
            if params["text"] != nil, params["silent"] as? Bool != true { self.app.reloadKeysIfChanged() }
            return [
                "path": keys.fileURL.path,
                "text": KeyBindings.readTextPreservingBOM(at: keys.fileURL) ?? NSNull(),
                "problems": keys.problems,
            ] as [String: Any]
        })
        // test.keysEdit { op, text?, mode?, command?, keys?, knownByMode?, chord?, yields? } -> result:
        // exercises Swift's JSONCEditor and KeyBindingsRules directly for scenario assertions.
        bridge.on("test.keysEdit", sync: { params in
            guard let op = params["op"] as? String else { throw Bridge.Failure("test.keysEdit needs op") }
            switch op {
            case "set":
                let text = params["text"] as? String
                let mode = params["mode"] as? String ?? KeyBindingsRules.globalMode
                let command = params["command"] as? String ?? ""
                let keys = params["keys"] as? [String] ?? []
                do {
                    return ["text": try JSONCEditor.setBinding(text, mode: mode, command: command, keys: keys)] as [String: Any]
                } catch {
                    return ["error": error.localizedDescription] as [String: Any]
                }
            case "remove":
                let text = params["text"] as? String
                let mode = params["mode"] as? String ?? KeyBindingsRules.globalMode
                let command = params["command"] as? String ?? ""
                do {
                    return ["text": try JSONCEditor.removeBinding(text, mode: mode, command: command) ?? NSNull()] as [String: Any]
                } catch {
                    return ["error": error.localizedDescription] as [String: Any]
                }
            case "resetAll":
                let text = params["text"] as? String
                let rawKnown = params["knownByMode"] as? [String: [String]] ?? [:]
                do {
                    return ["text": try JSONCEditor.resetAllBindings(text, knownByMode: rawKnown) ?? NSNull()] as [String: Any]
                } catch {
                    return ["error": error.localizedDescription] as [String: Any]
                }
            case "reserved":
                let chord = params["chord"] as? String ?? ""
                let mode = params["mode"] as? String ?? KeyBindingsRules.globalMode
                let command = params["command"] as? String
                let yields = params["yields"] as? Bool ?? false
                return ["reason": KeyBindingsRules.reservedReason(for: chord, mode: mode, command: command, yields: yields) ?? NSNull()] as [String: Any]
            case "parseKeys":
                let text = params["text"] as? String ?? ""
                return ["parsed": KeyBindingsRules.parseKeys(text) ?? NSNull()] as [String: Any]
            default:
                throw Bridge.Failure("unknown test.keysEdit op: \(op)")
            }
        })
        // test.secondWindow { action: "open" | "eval" | "key" | "close", ... }: opens a real
        // second headless DocumentWindowController so scenarios can prove changes apply across
        // every open window at once.
        bridge.on("test.secondWindow") { [weak self] params, reply in
            guard let self, let action = params["action"] as? String else {
                return reply(.failure(Bridge.Failure("test.secondWindow needs action")))
            }
            switch action {
            case "open":
                if let existing = self.extraWindow {
                    existing.pasteboard.releaseGlobally()
                    existing.window.close()
                    self.extraWindow = nil
                }
                guard let second = self.app.openWindow(.blank, pageSize: self.options.pageSize, force: true) else {
                    return reply(.failure(Bridge.Failure("could not open second window")))
                }
                self.extraWindow = second
                second.onPageLog = { [weak self] level, message in
                    if level == "error" { self?.pageErrors.append("window2: \(message)") }
                }
                if second.pageIsReady {
                    reply(.success(["open": true] as [String: Any]))
                } else {
                    second.onPageReady = { reply(.success(["open": true] as [String: Any])) }
                }
            case "eval":
                guard let second = self.extraWindow, let script = params["script"] as? String else {
                    return reply(.failure(Bridge.Failure("secondWindow eval needs an open window and script")))
                }
                second.webView.evaluateJavaScript(script) { value, error in
                    if let error {
                        reply(.failure(Bridge.Failure(error.localizedDescription)))
                    } else {
                        reply(.success(["value": value ?? NSNull()] as [String: Any]))
                    }
                }
            case "key":
                guard let second = self.extraWindow else {
                    return reply(.failure(Bridge.Failure("secondWindow key needs an open window")))
                }
                do {
                    try self.sendKey(params, to: second.window)
                    reply(.success(["sent": true] as [String: Any]))
                } catch {
                    reply(.failure(error as? Bridge.Failure ?? Bridge.Failure(error.localizedDescription)))
                }
            case "close":
                if let second = self.extraWindow {
                    second.pasteboard.releaseGlobally()
                    second.window.close()
                    self.extraWindow = nil
                }
                reply(.success(["open": false] as [String: Any]))
            default:
                reply(.failure(Bridge.Failure("unknown secondWindow action: \(action)")))
            }
        }
        // test.textSize { kept } -> { size }: the size the shell makes of a kept value, which
        // has to be the size the page makes of it (sizeFrom in web/src/textsize.js).
        bridge.on("test.textSize", sync: { params in
            ["size": AppSettings.textSize(from: params["kept"])] as [String: Any]
        })
        // test.textWidth { kept } -> { width }: the column width the shell makes of a kept value,
        // which has to be the width the page makes of it (widthFrom in web/src/textwidth.js).
        bridge.on("test.textWidth", sync: { params in
            ["width": AppSettings.textWidth(from: params["kept"]).rawValue] as [String: Any]
        })
        // test.uiSize { kept } -> { size }: the UI size the shell makes of a kept value,
        // which has to be the size the page makes of it (uiSizeFrom in web/src/uisize.js).
        bridge.on("test.uiSize", sync: { params in
            ["size": AppSettings.uiSize(from: params["kept"]).rawValue] as [String: Any]
        })
        // test.theme { holding } -> { theme }: whether the shell takes what a file holds for a
        // theme, which has to be as the page does (themeFrom in web/src/theme.js).
        bridge.on("test.theme", sync: { params in
            ["theme": Theme(id: "x", holding: params["holding"]) != nil] as [String: Any]
        })
        // test.font { kept } -> { name }: the font the shell makes of a kept value, which has
        // to be the font the page makes of it (nameFrom in web/src/font.js).
        bridge.on("test.font", sync: { params in
            ["name": AppSettings.fontName(from: params["kept"])] as [String: Any]
        })
        // test.shell -> what the shell knows of the document and keeps about it.
        // `light: true` leaves out what is read on the I/O queue (drafts, session), so a scenario
        // can look while `test.holdIO` holds that queue.
        bridge.on("test.shell", sync: { [weak self] params in
            guard let self else { return nil }
            let light = params["light"] as? Bool == true
            let name = { (path: String?) -> Any in path.map { URL(fileURLWithPath: $0).lastPathComponent } ?? NSNull() }
            let windows: [[String: Any]] = self.app.windowsAskedFor.map { start in
                switch start {
                case .welcome: return ["kind": "welcome"]
                case .blank: return ["kind": "blank"]
                case .file(let url, _): return ["kind": "file", "file": url.lastPathComponent]
                case .draft(let draft): return ["kind": "draft", "name": draft.name]
                case .held(let url, _, _): return ["kind": "held", "file": url.lastPathComponent]
                case .recovered(let draft, _): return ["kind": "recovered", "name": draft.name]
                }
            }
            let openWindows: [[String: Any]] = self.app.controllers.map { c in
                [
                    "id": c.id,
                    "file": name(c.fileURL?.path),
                    "title": c.window.title,
                    "dirty": c.dirty,
                    "edited": c.window.isDocumentEdited,
                    "hasDraft": c.hasDraft,
                    "ready": c.pageIsReady,
                    "open": c.isOpen,
                    "closing": c.isClosing,
                ]
            }
            let lifecycleName = { (c: DocumentWindowController) -> String in
                switch c.lifecycle {
                case .open: return "open"
                case .closing: return "closing"
                case .closedPendingWrite: return "closedPendingWrite"
                case .closed: return "closed"
                }
            }
            let closingWindows: [[String: Any]] = self.app.closingControllers.map { c in
                ["id": c.id, "file": name(c.fileURL?.path), "lifecycle": lifecycleName(c), "visible": c.window.isVisible]
            }
            let session: Any = light ? NSNull() : self.app.store.loadSession().map { s in
                [
                    "clean": s.clean,
                    "windows": s.entries.map { ["kind": $0.kind.rawValue, "id": $0.id, "file": name($0.path)] as [String: Any] },
                ] as [String: Any]
            } ?? NSNull()
            return [
                "file": name(self.controller.fileURL?.path),
                "dirty": self.controller.dirty,
                "edited": self.controller.window.isDocumentEdited,
                "hasDraft": self.controller.hasDraft,
                "problem": self.controller.autosaveProblem ?? NSNull(),
                // How far the page and the disk are (M3): the newest revision told of, and on disk.
                "revision": self.controller.latestPageRevision,
                "persistedRevision": self.controller.persistedRevision,
                "title": self.controller.window.title,
                "drafts": light ? [] : self.app.store.drafts().map { ["id": $0.id, "name": $0.name, "file": name($0.path), "text": $0.text, "closed": $0.closed] as [String: Any] },
                "recents": self.app.store.recents.map { $0.lastPathComponent },
                "session": session,
                "openWindows": openWindows,
                // Windows closed with writes still queued, kept alive until those land (Finding 11).
                "closingWindows": closingWindows,
                // The kinds of file the app tells the system it opens, and how it ranks itself for them.
                "opens": (Bundle.main.object(forInfoDictionaryKey: "CFBundleDocumentTypes") as? [[String: Any]] ?? []).map { type in
                    ["types": type["LSItemContentTypes"] ?? [String](), "role": type["CFBundleTypeRole"] ?? "", "rank": type["LSHandlerRank"] ?? ""]
                },
                "windows": windows,
            ] as [String: Any]
        })
        // test.readFile { name, asTheAppDoes? } -> { text }: a file of the run's, as UTF-8, or
        // as the app reads a document it is opening. null if it cannot be read.
        bridge.on("test.readFile", sync: { [weak self] params in
            guard let self, let name = params["name"] as? String else { throw Bridge.Failure("test.readFile needs a name") }
            let url = folder.appendingPathComponent(name)
            let text = params["asTheAppDoes"] as? Bool == true ? try? self.app.store.read(url) : try? String(contentsOf: url, encoding: .utf8)
            return ["text": text ?? NSNull()] as [String: Any]
        })
        // test.file { name, linkTo?, mode?, attribute? } -> { link, mode, attributes, text }: makes
        // `name` a link to another of the run's files, sets its permissions (as "600") or
        // attaches an extended attribute to it, and says how the file stands: whether it is a
        // link, and the permissions, attributes and text of the file it is or points at.
        bridge.on("test.file", sync: { params in
            guard let name = params["name"] as? String else { throw Bridge.Failure("test.file needs a name") }
            let url = folder.appendingPathComponent(name)
            let files = FileManager.default
            if let to = params["linkTo"] as? String {
                try? files.removeItem(at: url)
                try files.createSymbolicLink(atPath: url.path, withDestinationPath: to)
            }
            let target = url.resolvingSymlinksInPath()
            if let mode = (params["mode"] as? String).flatMap({ Int($0, radix: 8) }) {
                try files.setAttributes([.posixPermissions: mode], ofItemAtPath: target.path)
            }
            if let attribute = params["attribute"] as? String {
                let value = Array("kept".utf8)
                guard setxattr(target.path, attribute, value, value.count, 0, 0) == 0 else { throw Bridge.Failure("could not attach \(attribute)") }
            }
            let isLink = (try? files.destinationOfSymbolicLink(atPath: url.path)) != nil
            let mode = (try? files.attributesOfItem(atPath: target.path)[.posixPermissions] as? Int).flatMap { $0 }.map { String($0, radix: 8) }
            var names: [String] = []
            let size = listxattr(target.path, nil, 0, 0)
            if size > 0 {
                var buffer = [CChar](repeating: 0, count: size)
                if listxattr(target.path, &buffer, size, 0) > 0 {
                    names = buffer.split(separator: 0).map { String(cString: Array($0) + [0]) }
                }
            }
            return [
                "link": isLink,
                "mode": mode ?? NSNull(),
                "attributes": names,
                "text": (try? String(contentsOf: target, encoding: .utf8)) ?? NSNull(),
            ] as [String: Any]
        })
        // As Finder hands files over.
        bridge.on("test.openFiles", sync: { [weak self] params in
            guard let self, let names = params["names"] as? [String] else { throw Bridge.Failure("test.openFiles needs names") }
            self.app.application(NSApp, open: names.map { folder.appendingPathComponent($0) })
            return nil
        })
        // Removes a file in the run's output folder (to test files deleted underneath).
        bridge.on("test.removeFile", sync: { params in
            guard let name = params["name"] as? String, !name.contains("/") else {
                throw Bridge.Failure("test.removeFile needs a plain file name")
            }
            try FileManager.default.removeItem(at: folder.appendingPathComponent(name))
            return nil
        })
        // Writes a draft JSON file directly into the run's state/Drafts folder (e.g. old v1 format).
        bridge.on("test.writeDraft", sync: { [weak self] params in
            guard let self, let id = params["id"] as? String, !id.contains("/"),
                  let text = params["text"] as? String
            else { throw Bridge.Failure("test.writeDraft needs id and text") }
            var record: [String: Any] = ["version": 1, "name": params["name"] as? String ?? "", "text": text]
            if let fileName = params["file"] as? String {
                record["path"] = folder.appendingPathComponent(fileName).path
            } else if let path = params["path"] as? String {
                record["path"] = path
            }
            if let closed = params["closed"] as? Bool { record["closed"] = closed }
            let draftsDir = self.options.state.appendingPathComponent("Drafts", isDirectory: true)
            try FileManager.default.createDirectory(at: draftsDir, withIntermediateDirectories: true)
            let data = try JSONSerialization.data(withJSONObject: record)
            try data.write(to: draftsDir.appendingPathComponent(id).appendingPathExtension("json"), options: .atomic)
            return nil
        })
        // Toggles real multi-window creation mid-scenario (e.g. so menubar.js can test File ▸ Close on a real window).
        bridge.on("test.multiWindow", sync: { [weak self] params in
            guard let self, let enabled = params["enabled"] as? Bool else {
                throw Bridge.Failure("test.multiWindow needs enabled: true | false")
            }
            self.app.allowsMultiWindow = enabled
            return nil
        })
        // Pauses or resumes FileStore.ioQueue so a scenario can deterministically hold a write in flight.
        bridge.on("test.holdIO", sync: { [weak self] params in
            guard let self, let hold = params["hold"] as? Bool else {
                throw Bridge.Failure("test.holdIO needs hold: true | false")
            }
            if hold {
                guard self.ioHold == nil else { return nil }
                let sem = DispatchSemaphore(value: 0)
                self.ioHold = sem
                self.app.store.ioQueue.async {
                    _ = sem.wait(timeout: .now() + 10)
                }
            } else if let sem = self.ioHold {
                self.ioHold = nil
                sem.signal()
            }
            return nil
        })
        // Triggers real AppDelegate lifecycle events (focus loss, Mac sleep) for flush tests.
        bridge.on("test.appEvent", sync: { [weak self] params in
            guard let self, let name = params["name"] as? String else { throw Bridge.Failure("test.appEvent needs a name") }
            let note = Notification(name: Notification.Name(name))
            switch name {
            case "resignActive": self.app.applicationDidResignActive(note)
            case "sleep": self.app.willSleep(note)
            default: throw Bridge.Failure("unknown app event: \(name)")
            }
            return nil
        })
        // Drives secondary windows in `--multi-window` scenarios.
        bridge.on("test.window") { [weak self] params, reply in
            guard let self, let action = params["action"] as? String else {
                return reply(.failure(Bridge.Failure("test.window needs an action")))
            }
            let index = params["index"] as? Int ?? 0
            guard index >= 0, index < self.app.controllers.count else {
                return reply(.failure(Bridge.Failure("no window at index \(index)")))
            }
            let target = self.app.controllers[index]
            switch action {
            case "eval":
                guard let js = params["js"] as? String else { return reply(.failure(Bridge.Failure("test.window eval needs js"))) }
                target.webView.callAsyncJavaScript(js, arguments: [:], in: nil, in: .page) { result in
                    switch result {
                    case .success(let value): reply(.success(["value": value] as [String: Any]))
                    case .failure(let error): reply(.failure(Bridge.Failure(error.localizedDescription)))
                    }
                }
            case "front":
                target.show()
                reply(.success(["front": target.controlID] as [String: Any]))
            case "close":
                target.window.performClose(nil)
                reply(.success(["closed": true] as [String: Any]))
            default:
                reply(.failure(Bridge.Failure("unknown test.window action: \(action)")))
            }
        }
        // Closing the window and quitting: both flush immediately and never prompt.
        // In a single-window run `test.close` flushes as close does (and updates session.json
        // without this window) while keeping the harness window alive so assertions can finish.
        bridge.on("test.close") { [weak self] _, reply in
            guard let self else { return }
            self.controller.flush(closing: true) {
                let remaining: [SessionEntry] = self.app.controllers.filter { $0 !== self.controller }.compactMap { c in
                    if let url = c.fileURL { return SessionEntry(kind: .file, id: c.id, path: url.path) }
                    if c.hasDraft { return SessionEntry(kind: .draft, id: c.id, path: nil) }
                    return nil
                }
                self.app.store.saveSession(Session(entries: remaining, clean: false))
                reply(.success(["closes": true] as [String: Any]))
            }
        }
        // test.quit { stayTerminating? }: flushes as quitting does (CLI requests drain first).
        // The app runs on afterward unless `stayTerminating`, which leaves it quitting so a
        // scenario can see new CLI requests refused.
        bridge.on("test.quit") { [weak self] params, reply in
            guard let self else { return }
            let stay = params["stayTerminating"] as? Bool ?? false
            self.app.flushForQuit(restoreRunningAfter: !stay) { reply(.success(["quits": true] as [String: Any])) }
        }
        // What the page would be given if it had to start over now.
        bridge.on("test.restart", sync: { [weak self] _ in
            self?.controller.takeStart()
        })
    }

    /// Makes the page lay out and paint as it would on a display with `scale` pixels per
    /// point, whatever display the Mac has. The clips were recorded at 2x, where WebKit
    /// places things on half points; on a 1x display it rounds them to whole ones. Test-only
    /// SPI, as used by WebKit's own runner. Returns false if this WebKit does not have it.
    private func overrideScale(_ scale: CGFloat) -> Bool {
        let webView = controller.webView
        let selector = NSSelectorFromString("_setOverrideDeviceScaleFactor:")
        guard webView.responds(to: selector), let method = webView.method(for: selector) else { return false }
        typealias Setter = @convention(c) (AnyObject, Selector, CGFloat) -> Void
        unsafeBitCast(method, to: Setter.self)(webView, selector, scale)
        return true
    }

    /// Stands in for the AI provider. A scenario says what the next requests get with
    /// `test.ai { set: { chunks, firstMs, everyMs } }` or `{ set: { error, firstMs } }`;
    /// `ai.start` then plays that back as the real client would, as `ai.delta` events and
    /// an `ai.done`, or an `ai.error`. With both `chunks` and `error`, the answer breaks off
    /// with the error after the chunks; `cutShort: true` says it ran out of room. With `hold: true` in the set, an answer does not start
    /// until `test.ai { release: true }`: a scenario can then look at the page while it waits,
    /// however slow the Mac is. `test.ai` answers with every request received and the ids
    /// of those called off.
    private func registerScriptedAI() {
        let bridge = controller.bridge
        bridge.on("test.ai", sync: { [weak self] params in
            guard let self else { return nil }
            if let script = params["set"] as? [String: Any] { self.aiScript = script }
            if params["release"] as? Bool == true {
                let held = self.aiHeld
                self.aiHeld = []
                held.forEach { $0() }
            }
            return ["requests": self.aiRequests, "canceled": Array(self.aiCanceled)] as [String: Any]
        })
        scriptAI(on: controller)
        // Every other window a scripted run opens asks the same scripted provider.
        app.onControllerMade = { [weak self] made in self?.scriptAI(on: made) }
    }

    /// Answers `ai.start` and `ai.cancel` from `target`'s page with the scripted provider.
    private func scriptAI(on target: DocumentWindowController) {
        target.bridge.on("ai.start", sync: { [weak self] params in
            guard let self, let id = params["id"] as? String else { throw Bridge.Failure("ai.start needs an id") }
            self.aiRequests.append(params)
            let script = self.aiScript
            let first = ((script["firstMs"] as? NSNumber)?.doubleValue ?? 0) / 1000
            let every = ((script["everyMs"] as? NSNumber)?.doubleValue ?? 0) / 1000
            let send: (TimeInterval, String, [String: Any]) -> Void = { [weak self, weak target] delay, event, payload in
                DispatchQueue.main.asyncAfter(deadline: .now() + delay) {
                    guard let self, !self.aiCanceled.contains(id) else { return }
                    target?.bridge.emit(event, payload)
                }
            }
            let answer = {
                let chunks = script["chunks"] as? [String] ?? []
                for (index, chunk) in chunks.enumerated() {
                    send(first + every * Double(index), "ai.delta", ["id": id, "text": chunk])
                }
                let end = first + every * Double(chunks.count)
                if let message = script["error"] as? String {
                    send(end, "ai.error", ["id": id, "message": message, "cutShort": script["cutShort"] as? Bool ?? false])
                } else {
                    send(end, "ai.done", ["id": id])
                }
            }
            if script["hold"] as? Bool == true { self.aiHeld.append(answer) } else { answer() }
            return nil
        })
        target.bridge.on("ai.cancel", sync: { [weak self] params in
            if let id = params["id"] as? String { self?.aiCanceled.insert(id) }
            return nil
        })
    }

    private func snapshot(named name: String, reply: @escaping Bridge.Reply) {
        let webView = controller.webView
        let configuration = WKSnapshotConfiguration()
        configuration.afterScreenUpdates = true
        if options.zoom != 1, !rendersAtZoom {
            // Without the scale override the best available is the 1x page drawn larger.
            configuration.snapshotWidth = NSNumber(value: Double(webView.bounds.width) * options.zoom)
        }
        webView.takeSnapshot(with: configuration) { [weak self] image, error in
            guard let self else { return }
            guard let image, let tiff = self.underlaid(image).tiffRepresentation, let bitmap = NSBitmapImageRep(data: tiff),
                  let png = bitmap.representation(using: .png, properties: [:])
            else {
                return reply(.failure(Bridge.Failure("snapshot failed: \(error?.localizedDescription ?? "no image")")))
            }
            let file = name.replacingOccurrences(of: "/", with: "-") + ".png"
            do {
                try png.write(to: self.options.output.appendingPathComponent(file))
                self.snapshots.append(file)
                reply(.success(["file": file, "width": bitmap.pixelsWide, "height": bitmap.pixelsHigh] as [String: Any]))
            } catch {
                reply(.failure(Bridge.Failure("cannot write \(file): \(error.localizedDescription)")))
            }
        }
    }

    /// A snapshot is of the page alone, and in a translucent window the page has no ground.
    /// So that such a picture can be judged, the theme's ground is put under it as thin as
    /// the window has it, over a stand-in for what is behind the window: white, grey and
    /// black bands, the lightest and darkest there could be. The blur itself is the
    /// system's, and is not in the picture.
    private func underlaid(_ page: NSImage) -> NSImage {
        let look = controller.look
        guard look.translucent else { return page }
        let size = page.size
        return NSImage(size: size, flipped: false) { whole in
            let bands: [NSColor] = [.white, NSColor(white: 0.5, alpha: 1), .black]
            for (place, band) in bands.enumerated() {
                band.setFill()
                NSRect(x: whole.width * CGFloat(place) / CGFloat(bands.count), y: 0, width: whole.width / CGFloat(bands.count) + 1, height: whole.height).fill()
            }
            look.theme.ground.color(alpha: look.ground).setFill()
            whole.fill(using: .sourceOver)
            page.draw(in: whole, from: .zero, operation: .sourceOver, fraction: 1)
            return true
        }
    }

    private func pixels(_ params: [String: Any], reply: @escaping Bridge.Reply) {
        let configuration = WKSnapshotConfiguration()
        configuration.afterScreenUpdates = true
        configuration.rect = CGRect(x: number(params["x"]), y: number(params["y"]), width: number(params["w"]), height: number(params["h"]))
        controller.webView.takeSnapshot(with: configuration) { image, error in
            guard let image = image?.cgImage(forProposedRect: nil, context: nil, hints: nil), image.width > 0, image.height > 0 else {
                return reply(.failure(Bridge.Failure("cannot read pixels: \(error?.localizedDescription ?? "no image")")))
            }
            // Drawn into the image's own color space, so the values are those a snapshot file holds.
            let width = image.width, height = image.height
            var bytes = [UInt8](repeating: 0, count: width * height * 4)
            let space = image.colorSpace ?? CGColorSpaceCreateDeviceRGB()
            let drawn = bytes.withUnsafeMutableBytes { buffer -> Bool in
                guard let context = CGContext(
                    data: buffer.baseAddress, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4,
                    space: space, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
                ) else { return false }
                context.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
                return true
            }
            guard drawn else { return reply(.failure(Bridge.Failure("cannot read pixels: no bitmap"))) }

            let count = width * height
            var channels = [[UInt8]](repeating: [], count: 3)
            for channel in 0..<3 {
                channels[channel] = stride(from: channel, to: count * 4, by: 4).map { bytes[$0] }.sorted()
            }
            let ground = channels.map { Double($0[count / 2]) }
            let luma = { (i: Int) in 0.299 * Double(bytes[i * 4]) + 0.587 * Double(bytes[i * 4 + 1]) + 0.114 * Double(bytes[i * 4 + 2]) }
            let brightest = (0..<count).sorted { luma($0) > luma($1) }.prefix(max(1, count / 50))
            let ink = (0..<3).map { channel in
                brightest.reduce(0.0) { $0 + Double(bytes[$1 * 4 + channel]) } / Double(brightest.count)
            }
            var found: [String: Any] = ["ground": ground, "ink": ink, "width": width, "height": height]
            if let near = (params["near"] as? [NSNumber])?.map(\.doubleValue), near.count == 3 {
                let within = (params["within"] as? NSNumber)?.doubleValue ?? 0
                found["matching"] = (0..<count).filter { i in
                    (0..<3).reduce(0.0) { $0 + pow(Double(bytes[i * 4 + $1]) - near[$1], 2) } <= within * within
                }.count
            }
            reply(.success(found))
        }
    }

    // MARK: Measuring

    /// Runs `done` when the web process has drawn the page as it now is and this process
    /// has taken that drawing in: the last step that is WebKit's before the window server.
    private func afterPresentation(_ done: @escaping () -> Void) {
        let selector = NSSelectorFromString("_doAfterNextPresentationUpdate:")
        guard controller.webView.responds(to: selector) else { return DispatchQueue.main.async(execute: done) }
        let block: @convention(block) () -> Void = done
        controller.webView.perform(selector, with: unsafeBitCast(block, to: AnyObject.self))
    }

    private func usage(of pid: pid_t) -> [String: Any]? {
        guard pid > 0 else { return nil }
        var info = rusage_info_v4()
        let result = withUnsafeMutablePointer(to: &info) { pointer in
            pointer.withMemoryRebound(to: rusage_info_t?.self, capacity: 1) { proc_pid_rusage(pid, RUSAGE_INFO_V4, $0) }
        }
        guard result == 0 else { return nil }
        var timebase = mach_timebase_info_data_t()
        mach_timebase_info(&timebase)
        let nanoseconds = Double(info.ri_user_time + info.ri_system_time) * Double(timebase.numer) / Double(timebase.denom)
        return ["pid": Int(pid), "footprintMB": Double(info.ri_phys_footprint) / 1_048_576, "cpuMs": nanoseconds / 1_000_000]
    }

    private func metrics() -> [String: Any] {
        func pid(_ object: NSObject, _ name: String) -> pid_t {
            guard object.responds(to: NSSelectorFromString(name)) else { return 0 }
            return (object.value(forKey: name) as? NSNumber)?.int32Value ?? 0
        }
        let webView = controller.webView
        var found: [String: Any] = [
            "sinceLaunchMs": Date().timeIntervalSince(Self.launched) * 1000,
            "readyMs": (controller.readyAt ?? Date()).timeIntervalSince(Self.launched) * 1000,
        ]
        found["app"] = usage(of: ProcessInfo.processInfo.processIdentifier)
        found["web"] = usage(of: pid(webView, "_webProcessIdentifier"))
        found["gpu"] = usage(of: pid(webView, "_gpuProcessIdentifier"))
        found["network"] = usage(of: pid(webView.configuration.websiteDataStore, "_networkProcessIdentifier"))
        return found
    }

    /// When this process started, as nearly as it can tell.
    static let launched: Date = {
        var info = kinfo_proc()
        var size = MemoryLayout<kinfo_proc>.stride
        var name: [Int32] = [CTL_KERN, KERN_PROC, KERN_PROC_PID, ProcessInfo.processInfo.processIdentifier]
        guard sysctl(&name, 4, &info, &size, nil, 0) == 0 else { return Date() }
        let began = info.kp_proc.p_starttime
        return Date(timeIntervalSince1970: Double(began.tv_sec) + Double(began.tv_usec) / 1_000_000)
    }()

    // MARK: Native input

    private func modifiers(_ params: [String: Any]) -> NSEvent.ModifierFlags {
        var flags: NSEvent.ModifierFlags = []
        if params["ctrl"] as? Bool == true { flags.insert(.control) }
        if params["shift"] as? Bool == true { flags.insert(.shift) }
        if params["alt"] as? Bool == true { flags.insert(.option) }
        if params["meta"] as? Bool == true { flags.insert(.command) }
        return flags
    }

    private func number(_ value: Any?) -> Double {
        (value as? NSNumber)?.doubleValue ?? 0
    }

    private func sendMouse(_ params: [String: Any]) throws {
        if NSApp.keyWindow != nil { keyGrabs += 1 }
        let webView = controller.webView
        guard let window = webView.window else { throw Bridge.Failure("the web view has no window") }
        let type = params["type"] as? String ?? "move"
        let button = params["button"] as? String ?? "left"
        let x = number(params["x"]), y = number(params["y"])
        let inView = NSPoint(x: x, y: webView.isFlipped ? y : Double(webView.bounds.height) - y)
        let location = webView.convert(inView, to: nil)

        if type == "wheel" {
            // A turn of the wheel by `dy` px (positive scrolls the page down), with the
            // pointer at x, y. An event made this way belongs to no window, and AppKit then
            // reads its place as one on the first screen, counted from the top: so that is
            // where the place in the window is written. WebKit's own test runner does the same.
            guard let made = CGEvent(scrollWheelEvent2Source: nil, units: .pixel, wheelCount: 1, wheel1: Int32(-number(params["dy"])), wheel2: 0, wheel3: 0) else {
                throw Bridge.Failure("could not build the wheel event")
            }
            let screenHeight = NSScreen.screens.first?.frame.height ?? 0
            made.location = CGPoint(x: location.x, y: screenHeight - location.y)
            guard let event = NSEvent(cgEvent: made) else { throw Bridge.Failure("could not build the wheel event") }
            webView.scrollWheel(with: event)
            return
        }

        let eventType: NSEvent.EventType
        switch (type, button) {
        case ("move", _): eventType = .mouseMoved
        case ("drag", _): eventType = .leftMouseDragged
        case ("down", "right"): eventType = .rightMouseDown
        case ("up", "right"): eventType = .rightMouseUp
        case ("down", _): eventType = .leftMouseDown
        case ("up", _): eventType = .leftMouseUp
        default: throw Bridge.Failure("unknown mouse event: \(type)")
        }
        eventNumber += 1
        let pressed = type == "down" || type == "drag"
        guard let event = NSEvent.mouseEvent(
            with: eventType,
            location: location,
            modifierFlags: modifiers(params),
            timestamp: ProcessInfo.processInfo.systemUptime,
            windowNumber: window.windowNumber,
            context: nil,
            eventNumber: eventNumber,
            clickCount: eventType == .mouseMoved ? 0 : max(1, Int(number(params["count"]))),
            pressure: pressed ? 1 : 0
        ) else { throw Bridge.Failure("could not build the mouse event") }

        // Handed straight to the web view: a locked Mac has no key window for events to go
        // through. Presses, releases and drags arrive in the page this way. A plain move
        // does not: WebKit drops it unless the pointer really is over the view. Its own
        // test runner's way in does deliver it, and from there on it is a real move: WebKit
        // finds what is under it, keeps :hover and the cursor, and remembers where the
        // pointer is for the moves it repeats when the page changes beneath it.
        switch eventType {
        case .mouseMoved:
            let simulate = NSSelectorFromString("_simulateMouseMove:")
            guard webView.responds(to: simulate) else { throw Bridge.Failure("this WebKit cannot be sent a pointer move") }
            webView.perform(simulate, with: event)
        case .leftMouseDragged: webView.mouseDragged(with: event)
        case .leftMouseDown: webView.mouseDown(with: event)
        case .leftMouseUp: webView.mouseUp(with: event)
        case .rightMouseDown: webView.rightMouseDown(with: event)
        case .rightMouseUp: webView.rightMouseUp(with: event)
        default: window.sendEvent(event)
        }
    }

    private func buildKeyEvents(_ params: [String: Any], windowNumber: Int) throws -> (down: NSEvent, up: NSEvent) {
        guard let name = params["key"] as? String, let key = KeyMap.lookup(name) else {
            throw Bridge.Failure("unknown key: \(params["key"] ?? "nil")")
        }
        var flags = modifiers(params).union(key.flags)
        if key.needsShift { flags.insert(.shift) }
        let control = flags.contains(.control)

        var characters = key.characters
        var ignoring = key.charactersIgnoringModifiers
        if flags.contains(.shift), !key.needsShift, key.isLetter {
            characters = characters.uppercased()
            ignoring = ignoring.uppercased()
        }
        if control, key.isLetter, let scalar = key.charactersIgnoringModifiers.lowercased().unicodeScalars.first {
            // Control turns a letter into its control character, as the keyboard does.
            characters = String(UnicodeScalar(UInt8(scalar.value & 0x1f)))
        }

        func make(_ type: NSEvent.EventType) throws -> NSEvent {
            guard let event = NSEvent.keyEvent(
                with: type,
                location: .zero,
                modifierFlags: flags,
                timestamp: ProcessInfo.processInfo.systemUptime,
                windowNumber: windowNumber,
                context: nil,
                characters: characters,
                charactersIgnoringModifiers: ignoring,
                isARepeat: false,
                keyCode: key.code
            ) else { throw Bridge.Failure("could not build the key event") }
            return event
        }
        return (try make(.keyDown), try make(.keyUp))
    }

    private func sendKey(_ params: [String: Any], to targetWindow: NSWindow? = nil) throws {
        if NSApp.keyWindow != nil { keyGrabs += 1 }
        guard let window = targetWindow ?? controller.webView.window else { throw Bridge.Failure("the web view has no window") }
        let (down, up) = try buildKeyEvents(params, windowNumber: window.windowNumber)
        deliver(down, in: window)
        deliver(up, in: window)
    }

    /// Follows AppKit's order for a key press: with Command down it is a key equivalent,
    /// offered to the view hierarchy, where WebKit gives the page the first say and sends
    /// what the page leaves alone on to the menu bar; otherwise it goes to the first
    /// responder. Sent by hand because `NSApp.sendEvent` needs a real key window, which a
    /// locked Mac cannot give.
    private func deliver(_ event: NSEvent, in window: NSWindow) {
        if event.type == .keyDown, event.modifierFlags.contains(.command) {
            if window.performKeyEquivalent(with: event) { return }
        }
        guard let responder = window.firstResponder else { return }
        if event.type == .keyDown {
            responder.keyDown(with: event)
        } else {
            responder.keyUp(with: event)
        }
    }

    // MARK: Finish

    private func finish(ok: Bool, failures: [String], logs: [String]) {
        guard !finished else { return }
        finished = true
        ioHold?.signal()
        ioHold = nil
        // Whatever the scenario found, a run that came to the front or took the keyboard
        // has disturbed someone, and that is a failure of the run.
        var intrusions: [String] = []
        if NSApp.keyWindow != nil { keyGrabs += 1 }
        if activations > 0 || NSApp.isActive { intrusions.append("the run came to the front (\(max(activations, 1)) time(s)); it must stay in the background") }
        if keyGrabs > 0 { intrusions.append("the run's window took the keyboard; it must never be the key window") }
        let settingsNow = Self.savedSettingsNow()
        if settingsNow != savedSettings {
            let changed = Set((settingsNow.allKeys + savedSettings.allKeys).compactMap { $0 as? String }).filter { !(settingsNow[$0] as AnyObject).isEqual(savedSettings[$0]) }
            intrusions.append("the run changed the app's saved settings (\(changed.sorted().joined(separator: ", "))); a scripted run keeps its settings in memory")
        }
        if !answers.offMain.isEmpty {
            intrusions.append("the shell asked or told the person something off the main thread (\(answers.offMain.joined(separator: ", "))); in the real app, AppKit stops it there")
        }
        if nativeMenus > 0 {
            intrusions.append("the scenario right-clicked where the page leaves the menu to the system; WebKit drops every mouse event after that in a scripted run, so ask the page with a 'contextmenu' event instead")
        }
        let allFailures = failures + pageErrors.map { "page error: \($0)" } + intrusions
        let passed = ok && pageErrors.isEmpty && intrusions.isEmpty
        let result: [String: Any] = [
            "scenario": options.scenario.deletingPathExtension().lastPathComponent,
            "ok": passed,
            "failures": allFailures,
            "logs": logs,
            "snapshots": snapshots,
            "durationMs": Int(Date().timeIntervalSince(started) * 1000),
        ]
        if let data = try? JSONSerialization.data(withJSONObject: result, options: [.prettyPrinted, .sortedKeys]) {
            try? data.write(to: options.output.appendingPathComponent("result.json"))
        }
        if let second = extraWindow {
            second.pasteboard.releaseGlobally()
            second.window.close()
            extraWindow = nil
        }
        controller.pasteboard.releaseGlobally() // the run's own, made for it
        app.stopControlServer()
        exit(passed ? 0 : 1)
    }
}

/// US-layout key codes for the keys scenarios use.
private struct KeyMap {
    let code: UInt16
    let characters: String
    let charactersIgnoringModifiers: String
    var needsShift = false
    var isLetter = false
    var flags: NSEvent.ModifierFlags = []

    private static let letters: [Character: UInt16] = [
        "a": 0, "s": 1, "d": 2, "f": 3, "h": 4, "g": 5, "z": 6, "x": 7, "c": 8, "v": 9, "b": 11, "q": 12,
        "w": 13, "e": 14, "r": 15, "y": 16, "t": 17, "o": 31, "u": 32, "i": 34, "p": 35, "l": 37, "j": 38,
        "k": 40, "n": 45, "m": 46,
    ]
    private static let plain: [Character: UInt16] = [
        "1": 18, "2": 19, "3": 20, "4": 21, "6": 22, "5": 23, "=": 24, "9": 25, "7": 26, "-": 27, "8": 28,
        "0": 29, "]": 30, "[": 33, "'": 39, ";": 41, "\\": 42, ",": 43, "/": 44, ".": 47, "`": 50, " ": 49,
    ]
    private static let shifted: [Character: Character] = [
        "!": "1", "@": "2", "#": "3", "$": "4", "%": "5", "^": "6", "&": "7", "*": "8", "(": "9", ")": "0",
        "_": "-", "+": "=", "{": "[", "}": "]", "|": "\\", ":": ";", "\"": "'", "<": ",", ">": ".", "?": "/",
        "~": "`",
    ]
    private static let named: [String: (UInt16, String, NSEvent.ModifierFlags)] = [
        "Enter": (36, "\r", []), "Tab": (48, "\t", []), "Backspace": (51, "\u{7f}", []), "Escape": (53, "\u{1b}", []),
        "Delete": (117, "\u{f728}", .function),
        "ArrowLeft": (123, "\u{f702}", [.numericPad, .function]), "ArrowRight": (124, "\u{f703}", [.numericPad, .function]),
        "ArrowDown": (125, "\u{f701}", [.numericPad, .function]), "ArrowUp": (126, "\u{f700}", [.numericPad, .function]),
        "Home": (115, "\u{f729}", .function), "End": (119, "\u{f72b}", .function),
        "PageUp": (116, "\u{f72c}", .function), "PageDown": (121, "\u{f72d}", .function),
        "F1": (122, "\u{f704}", .function), "F2": (120, "\u{f705}", .function), "F3": (99, "\u{f706}", .function),
        "F4": (118, "\u{f707}", .function), "F5": (96, "\u{f708}", .function), "F6": (97, "\u{f709}", .function),
        "F7": (98, "\u{f70a}", .function), "F8": (100, "\u{f70b}", .function), "F9": (101, "\u{f70c}", .function),
        "F10": (109, "\u{f70d}", .function), "F11": (103, "\u{f70e}", .function), "F12": (111, "\u{f70f}", .function),
    ]

    static func lookup(_ name: String) -> KeyMap? {
        if let (code, chars, flags) = named[name] {
            return KeyMap(code: code, characters: chars, charactersIgnoringModifiers: chars, flags: flags)
        }
        guard name.count == 1, let ch = name.first else { return nil }
        let lower = Character(ch.lowercased())
        if let code = letters[lower] {
            return KeyMap(code: code, characters: String(ch), charactersIgnoringModifiers: String(ch), needsShift: ch != lower, isLetter: true)
        }
        if let code = plain[ch] {
            return KeyMap(code: code, characters: String(ch), charactersIgnoringModifiers: String(ch))
        }
        if let base = shifted[ch], let code = plain[base] {
            return KeyMap(code: code, characters: String(ch), charactersIgnoringModifiers: String(ch), needsShift: true)
        }
        return nil
    }
}

/// Answers the shell's questions in a scripted run, as its scenario said to (`test.dialogs`),
/// and keeps a list of what was asked. Nothing is ever shown. An answer is used for the
/// next question of its kind; a question with no answer waiting is called off.
final class ScriptedAsking: Asking {
    private let folder: URL
    private(set) var asked: [[String: Any]] = [] {
        // Panels and alerts are AppKit's, which is to be used on the main thread only. A
        // question asked from anywhere else would bring the real app down.
        didSet { if !Thread.isMainThread { offMain.append(asked.last?["kind"] as? String ?? "?") } }
    }
    /// The kinds of the questions asked off the main thread. The run fails if there are any.
    private(set) var offMain: [String] = []
    var answers: [[String: Any]] = []

    init(folder: URL) {
        self.folder = folder
    }

    /// How long the answer just taken is to be in coming: `after` milliseconds, if it said so.
    private var wait: TimeInterval = 0

    private func take(_ kind: String) -> Any? {
        wait = 0
        guard let answer = answers.first, let value = answer[kind] else { return nil }
        answers.removeFirst()
        wait = ((answer["after"] as? NSNumber)?.doubleValue ?? 0) / 1000
        return value
    }

    // A person takes a moment to answer, and so does this: never before the question returns.
    private func later(_ reply: @escaping () -> Void) {
        DispatchQueue.main.asyncAfter(deadline: .now() + wait, execute: reply)
    }

    func whereToSave(suggested: String, in directory: URL?, for window: NSWindow?, then reply: @escaping (URL?) -> Void) {
        var question: [String: Any] = ["kind": "save", "name": suggested]
        if let directory { question["folder"] = directory.lastPathComponent }
        asked.append(question)
        let url = (take("save") as? String).map { folder.appendingPathComponent($0) }
        later { reply(url) }
    }

    func whatToOpen(for window: NSWindow?, then reply: @escaping ([URL]) -> Void) {
        asked.append(["kind": "open"])
        let urls = (take("open") as? [String] ?? []).map { folder.appendingPathComponent($0) }
        later { reply(urls) }
    }

    func whetherToReplace(_ name: String, for window: NSWindow?, then reply: @escaping (Bool) -> Void) {
        asked.append(["kind": "changed", "name": name])
        let replace = take("changed") as? String == "save"
        later { reply(replace) }
    }

    /// { unresponsive: "discard" } closes without the page's last edits; "wait", or no
    /// answer, keeps waiting for them.
    func whetherToCloseUnresponsive(_ name: String, for window: NSWindow?, then reply: @escaping (Bool) -> Void) {
        asked.append(["kind": "unresponsive", "name": name])
        let discard = take("unresponsive") as? String == "discard"
        later { reply(discard) }
    }

    func tell(_ message: String, detail: String, for window: NSWindow?) {
        asked.append(["kind": "tell", "message": message, "detail": detail])
    }

    func inform(_ message: String, detail: String, for window: NSWindow?) {
        asked.append(["kind": "inform", "message": message, "detail": detail])
    }

    /// { working: "cancel" } calls off what is under way, `after` milliseconds after it says so.
    func working(_ note: String?, cancel: (() -> Void)?) {
        guard let note else { return }
        asked.append(["kind": "working", "message": note])
        if take("working") as? String == "cancel", let cancel { later(cancel) }
    }

    /// { update: "install" } installs; any other answer, or none, is Not Now.
    func whetherToUpdate(to version: String, from current: String, notes: [String], then reply: @escaping (Bool) -> Void) {
        asked.append(["kind": "update", "version": version, "current": current, "notes": notes])
        let install = take("update") as? String == "install"
        later { reply(install) }
    }
}
