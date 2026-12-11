import AppKit
import WebKit

final class EditorWindow: NSWindow {
    /// Lets the UI test harness give the page its exact reference size on a smaller screen.
    var allowsFrameBeyondScreen = false

    /// Scripted runs often happen on a locked or unattended Mac, where no window can become
    /// key. The harness sets this so WebKit treats the page as focused anyway, the same
    /// device WebKit's own test runner uses.
    var simulatesKeyState = false

    override var isKeyWindow: Bool { simulatesKeyState || super.isKeyWindow }
    override var isMainWindow: Bool { simulatesKeyState || super.isMainWindow }

    override var canBecomeKey: Bool { !simulatesKeyState && super.canBecomeKey }
    override var canBecomeMain: Bool { !simulatesKeyState && super.canBecomeMain }

    override func constrainFrameRect(_ frameRect: NSRect, to screen: NSScreen?) -> NSRect {
        allowsFrameBeyondScreen ? frameRect : super.constrainFrameRect(frameRect, to: screen)
    }
}

final class EditorWebView: WKWebView {
    var suppressesNativeMenus = false
    var onSuppressedMenu: (() -> Void)?

    private var document: DocumentWindowController? { window?.delegate as? DocumentWindowController }

    @objc func undo(_ sender: Any?) {
        document?.command("undo")
    }

    @objc func redo(_ sender: Any?) {
        document?.command("redo")
    }

    override func validateUserInterfaceItem(_ item: NSValidatedUserInterfaceItem) -> Bool {
        switch item.action {
        case #selector(undo(_:)): return document?.can("undo") ?? false
        case #selector(redo(_:)): return document?.can("redo") ?? false
        default: return super.validateUserInterfaceItem(item)
        }
    }

    override func willOpenMenu(_ menu: NSMenu, with event: NSEvent) {
        if suppressesNativeMenus {
            menu.removeAllItems()
            onSuppressedMenu?()
        } else {
            super.willOpenMenu(menu, with: event)
        }
    }
}

enum DocumentStart {
    case welcome
    case blank
    case file(URL, text: String)
    case draft(Draft)
    case held(URL, draft: Draft, onDisk: String)
    case recovered(Draft, unexpected: Bool = true)
}

final class DocumentWindowController: NSObject, NSWindowDelegate, WKNavigationDelegate, WKUIDelegate {
    static let referencePageSize = NSSize(width: 1548, height: 976)
    static let minimumPageSize = NSSize(width: 720, height: 480)
    static let offscreenOrigin = NSPoint(x: -30000, y: -30000)

    let window: EditorWindow
    let webView: EditorWebView
    let bridge = Bridge()
    private let assets: AssetSchemeHandler

    private(set) var pageIsReady = false
    private(set) var readyAt: Date?
    var onPageReady: (() -> Void)?
    var onPageLog: ((_ level: String, _ message: String) -> Void)?
    var onClosed: ((DocumentWindowController) -> Void)?
    var onWriteDrained: ((DocumentWindowController) -> Void)?

    var onOpenRequest: ((DocumentWindowController) -> Void)?
    var onKeysResolved: ((_ untold: [String], DocumentWindowController) -> Void)?
    var onKeysDiskChanged: ((_ text: String?, DocumentWindowController) -> Void)?
    private(set) var keysRevision = 0
    private(set) var look: WindowLook
    let blur = NSVisualEffectView()
    let tint = NSView()
    var onTextSize: ((DocumentWindowController) -> Void)?
    var onTextWidth: ((DocumentWindowController) -> Void)?
    var onUISize: ((DocumentWindowController) -> Void)?
    var onVimVisualLines: ((DocumentWindowController) -> Void)?
    var onSettingChanged: ((_ changed: [String: Bool], DocumentWindowController) -> Void)?
    /// A key in this window asked for something that is the shell's to do: "new", "close", "settings", "minimize", "quit".
    var onAppCommand: ((_ name: String, DocumentWindowController) -> Void)?
    var onSessionChanged: (() -> Void)?
    var onBecameMain: ((DocumentWindowController) -> Void)?

    /// Under which this document's draft or fallback copy is kept.
    private(set) var id: String
    /// Short stable handle used by the local control socket and `writeon` CLI (e.g. "w1").
    let controlID: String
    private var docState: DocumentState
    var fileURL: URL? { docState.fileURL }
    private var formerURL: URL? { docState.formerURL }
    var dirty: Bool { docState.dirty }
    var hasDraft: Bool { docState.hasDraft }
    /// Non-nil when auto-saving to `fileURL` hit a problem ("held", "conflict", "missing", "failed").
    var autosaveProblem: String? { docState.autosaveProblem }
    var lifecycle: Lifecycle { docState.lifecycle }
    var isOpen: Bool { docState.isOpen }
    var isClosing: Bool { docState.isClosing }
    var isClosed: Bool { docState.isClosed }
    var latestPageRevision: Int { docState.latestPageRevision }
    var persistedRevision: Int { docState.persistedRevision }

    var displayTitle: String {
        if let url = fileURL { return url.lastPathComponent }
        if !heading.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { return heading }
        let title = window.title.trimmingCharacters(in: .whitespacesAndNewlines)
        return title.isEmpty ? "Untitled" : title
    }
    private var heading = ""
    private var flags: [String: Bool] = [:]
    /// Whether there is anything to undo or redo, for the menu.
    private var able: [String: Bool] = [:]
    /// The file's text as this window last read or wrote it, keyed by standardized URL.
    /// Owned strictly by `store.ioQueue` so consecutive autosaves, flushes and explicit
    /// saves always compare against the text written by the immediately preceding queued
    /// write, never a stale main-thread snapshot.
    private var diskKnownText: [URL: String] = [:]
    private var start: DocumentStart
    private var startTaken = false
    private var closeFlushWaiters: [() -> Void] = []
    private var closeFlushPayload: [String: Any]?
    private var cliDrainTimer: DispatchWorkItem?
    private var closeFlushTimer: DispatchWorkItem?
    private(set) var isAsking = false

    private let scripted: Bool
    private let settings: AppSettings
    private let store: FileStore
    private let keys: KeyBindings
    private let asking: Asking
    private let ai: AIClient
    let pasteboard: NSPasteboard
    /// The pages a scripted run was asked to open in the browser. It opens none of them,
    /// and keeps the list for its scenario to read.
    private(set) var askedToOpen: [URL] = []

    init(
        webRoot: URL, settings: AppSettings, store: FileStore, keys: KeyBindings, asking: Asking, ai: AIClient,
        start: DocumentStart = .blank, pageSize: NSSize? = nil, scripted: Bool = false, look: WindowLook = WindowLook(),
        controlID: String = "w1"
    ) {
        self.controlID = controlID
        self.look = look
        self.scripted = scripted
        self.settings = settings
        self.store = store
        self.keys = keys
        self.asking = asking
        self.ai = ai
        self.start = start
        switch start {
        case .file(let url, let text):
            id = UUID().uuidString
            let standardized = url.standardizedFileURL
            docState = DocumentState(identity: .file(standardized))
            diskKnownText[standardized] = text
        case .draft(let draft):
            id = draft.id
            docState = DocumentState(identity: .untitled(hasDraft: true))
            heading = draft.name
            if draft.closed {
                var reopened = draft
                reopened.closed = false
                store.keep(reopened)
            }
        case .held(let url, let draft, let onDisk):
            id = draft.id
            let standardized = url.standardizedFileURL
            docState = DocumentState(identity: .file(standardized), persistence: .held(revision: 0))
            diskKnownText[standardized] = onDisk
            heading = draft.name
            if draft.closed {
                var reopened = draft
                reopened.closed = false
                store.keep(reopened)
            }
        case .recovered(let draft, let unexpected):
            id = draft.id
            let former = draft.path.map { URL(fileURLWithPath: $0) }
            docState = DocumentState(identity: .recovered(formerURL: former, unexpected: unexpected), persistence: .pending(revision: 0))
            heading = draft.name
            if draft.closed {
                var reopened = draft
                reopened.closed = false
                store.keep(reopened)
            }
        case .welcome, .blank:
            id = UUID().uuidString
            docState = DocumentState(identity: .untitled(hasDraft: false))
        }
        pasteboard = scripted ? NSPasteboard.withUniqueName() : NSPasteboard.general
        let exactSize = scripted
        let configuration = WKWebViewConfiguration()
        assets = AssetSchemeHandler(root: webRoot)
        configuration.setURLSchemeHandler(assets, forURLScheme: AssetSchemeHandler.scheme)
        configuration.websiteDataStore = .nonPersistent()
        configuration.mediaTypesRequiringUserActionForPlayback = []
        configuration.userContentController.addUserScript(
            WKUserScript(source: Self.pageLogScript, injectionTime: .atDocumentStart, forMainFrameOnly: true)
        )

        let size = pageSize ?? Self.referencePageSize
        webView = EditorWebView(frame: NSRect(origin: .zero, size: size), configuration: configuration)
        webView.setValue(false, forKey: "drawsBackground")
        webView.allowsBackForwardNavigationGestures = false
        webView.allowsMagnification = false
        webView.allowsLinkPreview = false
        if #available(macOS 13.3, *) {
            webView.isInspectable = true
        }
        if scripted {
            webView.suppressesNativeMenus = true
            // WebKit pauses a page whose window the window server reports as covered, which
            // is every window on a locked Mac. Test-only SPI, as used by WebKit's own runner.
            let selector = NSSelectorFromString("_setWindowOcclusionDetectionEnabled:")
            if webView.responds(to: selector) { webView.perform(selector, with: nil) }
        }

        window = EditorWindow(
            contentRect: NSRect(origin: .zero, size: size),
            styleMask: [.titled, .closable, .miniaturizable, .resizable],
            backing: .buffered,
            defer: false
        )
        super.init()

        bridge.webView = webView
        configuration.userContentController.addScriptMessageHandler(bridge, contentWorld: .page, name: Bridge.name)
        registerBridgeHandlers()

        window.titlebarAppearsTransparent = true
        window.titleVisibility = .hidden
        window.isReleasedWhenClosed = false
        window.tabbingMode = .disallowed
        window.contentMinSize = Self.minimumPageSize
        window.allowsFrameBeyondScreen = exactSize
        window.simulatesKeyState = scripted
        if scripted {
            window.alphaValue = 0
            window.ignoresMouseEvents = true
            window.hasShadow = false
            window.isExcludedFromWindowsMenu = true
            window.collectionBehavior = [.transient, .ignoresCycle, .stationary]
        }
        let content = NSView(frame: NSRect(origin: .zero, size: size))
        blur.blendingMode = .behindWindow
        blur.material = .underWindowBackground
        blur.state = .active
        tint.wantsLayer = true
        for view in [blur, tint, webView] as [NSView] {
            view.translatesAutoresizingMaskIntoConstraints = false
            content.addSubview(view)
        }
        window.contentView = content
        let room = window.contentLayoutGuide as? NSLayoutGuide
        NSLayoutConstraint.activate([
            webView.topAnchor.constraint(equalTo: room?.topAnchor ?? content.topAnchor), webView.bottomAnchor.constraint(equalTo: content.bottomAnchor),
            webView.leadingAnchor.constraint(equalTo: content.leadingAnchor), webView.trailingAnchor.constraint(equalTo: content.trailingAnchor),
        ] + [blur, tint].flatMap { view in [
            view.topAnchor.constraint(equalTo: content.topAnchor), view.bottomAnchor.constraint(equalTo: content.bottomAnchor),
            view.leadingAnchor.constraint(equalTo: content.leadingAnchor), view.trailingAnchor.constraint(equalTo: content.trailingAnchor),
        ] })
        window.setContentSize(exactSize ? size : Self.fit(size, to: NSScreen.main))
        apply(look: look)
        window.delegate = self
        window.center()
        if scripted {
            window.setFrameOrigin(Self.offscreenOrigin)
        }

        webView.navigationDelegate = self
        webView.uiDelegate = self
        reflect()
        webView.load(URLRequest(url: AssetSchemeHandler.indexURL))
    }

    func apply(look next: WindowLook) {
        look = next
        let ground = next.theme.ground
        window.appearance = next.appearance
        let through = next.translucent
        if through != window.styleMask.contains(.fullSizeContentView) {
            let frame = window.frame
            if through { window.styleMask.insert(.fullSizeContentView) } else { window.styleMask.remove(.fullSizeContentView) }
            window.setFrame(frame, display: false)
        }
        window.isOpaque = !through
        window.backgroundColor = through ? .clear : ground.color()
        blur.isHidden = !through
        tint.isHidden = !through
        let tintColor = ground.color(alpha: next.ground).cgColor
        if window.isVisible && !scripted {
            CATransaction.begin()
            CATransaction.setAnimationDuration(0.2)
            CATransaction.setAnimationTimingFunction(CAMediaTimingFunction(name: .easeInEaseOut))
            tint.layer?.backgroundColor = tintColor
            CATransaction.commit()
        } else {
            CATransaction.begin()
            CATransaction.setDisableActions(true)
            tint.layer?.backgroundColor = tintColor
            CATransaction.commit()
        }
        // A window that is not opaque has its shadow worked out from what it draws.
        if through { window.invalidateShadow() }
    }

    private var waitsToShow = false
    private static let longestWaitToShow: TimeInterval = 1

    func show() {
        onBecameMain?(self)
        if scripted {
            window.orderBack(nil)
            window.makeFirstResponder(webView)
            NotificationCenter.default.post(name: NSWindow.didBecomeKeyNotification, object: window)
            NotificationCenter.default.post(name: NSWindow.didBecomeMainNotification, object: window)
        } else if pageIsReady || window.isVisible {
            present()
        } else {
            waitsToShow = true
            DispatchQueue.main.asyncAfter(deadline: .now() + Self.longestWaitToShow) { [weak self] in self?.presentIfWaiting() }
        }
    }

    private func present() {
        waitsToShow = false
        window.makeKeyAndOrderFront(nil)
        window.makeFirstResponder(webView)
    }

    private func presentIfWaiting() {
        if waitsToShow { present() }
    }

    private static func fit(_ size: NSSize, to screen: NSScreen?) -> NSSize {
        guard let visible = screen?.visibleFrame.size else { return size }
        let titleBar: CGFloat = 28
        return NSSize(
            width: max(minimumPageSize.width, min(size.width, visible.width)),
            height: max(minimumPageSize.height, min(size.height, visible.height - titleBar))
        )
    }

    private func registerBridgeHandlers() {
        bridge.on("app.info", sync: { _ in
            [
                "inApp": true,
                "version": Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "dev",
            ] as [String: Any]
        })
        bridge.on("app.ready", sync: { [weak self] _ in
            guard let self, !self.pageIsReady else { return nil }
            self.pageIsReady = true
            self.readyAt = Date()
            self.presentIfWaiting()
            self.onPageReady?()
            return nil
        })
        bridge.on("settings.get", sync: { [weak self] _ in
            guard let self else { return [:] }
            return self.settings.interface.merging(self.look.told) { _, told in told }
        })
        bridge.on("settings.set", sync: { [weak self] params in
            self?.settings.updateInterface(params)
            if let self, params["textSize"] != nil { self.onTextSize?(self) }
            if let self, params["textWidth"] != nil { self.onTextWidth?(self) }
            if let self, params["uiSize"] != nil { self.onUISize?(self) }
            if let self, params["vimVisualLines"] != nil { self.onVimVisualLines?(self) }
            if let self {
                let shared = (["vim", "sound", "read", "shareThreads", "shareLinkedIn", "linkedInJoke"] as [String]).reduce(into: [String: Bool]()) { found, name in
                    if let on = params[name] as? Bool { found[name] = on }
                }
                if !shared.isEmpty { self.onSettingChanged?(shared, self) }
            }
            return nil
        })
        bridge.on("clipboard.write", sync: { [weak self] params in
            guard let self, let text = params["text"] as? String else { throw Bridge.Failure("clipboard.write needs text") }
            self.pasteboard.clearContents()
            guard self.pasteboard.setString(text, forType: .string) else { throw Bridge.Failure("the text could not be copied") }
            return nil
        })
        bridge.on("browser.open", sync: { [weak self] params in
            guard let self, let text = params["url"] as? String, let url = URL(string: text),
                  Self.isAllowedShareURL(url)
            else { throw Bridge.Failure("only supported compose windows can be opened") }
            guard self.sendToBrowser(url) else { throw Bridge.Failure("the browser could not be opened") }
            return nil
        })
        bridge.on("doc.start", sync: { [weak self] _ in
            self?.takeStart()
        })
        bridge.on("doc.state", sync: { [weak self] params in
            self?.heard(params)
            return nil
        })
        bridge.on("file.save") { [weak self] params, reply in
            guard let self, let text = params["text"] as? String else { return reply(.failure(Bridge.Failure("file.save needs text"))) }
            guard !self.isAsking else { return reply(.success(["saved": false] as [String: Any])) }
            self.save(text, saveAs: params["as"] as? Bool ?? false) { saved in
                reply(.success(["saved": saved] as [String: Any]))
            }
        }
        bridge.on("file.open", sync: { [weak self] _ in
            if let self { self.onOpenRequest?(self) }
            return nil
        })
        bridge.on("doc.autosave") { [weak self] params, reply in
            guard let self, let text = params["text"] as? String else { return reply(.success(["status": "failed"] as [String: Any])) }
            guard self.isOpen else { return reply(.success(["status": "superseded"] as [String: Any])) }
            let name = params["name"] as? String ?? self.heading
            let empty = params["empty"] as? Bool ?? text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            let pristine = params["pristine"] as? Bool ?? false
            let holdFile = params["holdFile"] as? Bool ?? false
            let rev = params["revision"] as? Int
            self.performAutosave(text: text, name: name, empty: empty, pristine: pristine, holdFile: holdFile, closing: false, revision: rev) { outcome in
                reply(.success(outcome))
            }
        }
        bridge.on("ai.start", sync: { [weak self] params in
            guard let self else { return nil }
            try self.ai.start(params, for: self.controlID) { [weak self] event, payload in
                self?.bridge.emit(event, payload)
            }
            return nil
        })
        bridge.on("ai.cancel", sync: { [weak self] params in
            if let self, let id = params["id"] as? String { self.ai.cancel(id, for: self.controlID) }
            return nil
        })
        bridge.on("ai.model") { [weak self] _, reply in
            guard let self else { return reply(.success(nil)) }
            self.ai.model { name in reply(.success(["model": name])) }
        }
        bridge.on("keys.get", sync: { [weak self] _ in
            guard let self else { return ["text": NSNull()] as [String: Any] }
            let outcome = self.keys.readAndDetectChange()
            self.keysRevision = outcome.revision
            if outcome.changed { self.onKeysDiskChanged?(outcome.text, self) }
            return ["text": outcome.text ?? NSNull()] as [String: Any]
        })
        bridge.on("keys.resolved", sync: { [weak self] params in
            if let self { self.onKeysResolved?(self.keys.resolved(params), self) }
            return nil
        })
        bridge.on("app.command", sync: { [weak self] params in
            if let self, let name = params["name"] as? String { self.onAppCommand?(name, self) }
            return nil
        })
        bridge.on("scan.capture") { [weak self] params, reply in
            guard let self else { return reply(.success(nil)) }
            self.captureScanSnapshot(params, reply: reply)
        }
        bridge.on("scan.clear", sync: { [weak self] _ in
            self?.assets.clearSnapshot()
            return nil
        })
        bridge.on("log", sync: { [weak self] params in
            let level = params["level"] as? String ?? "log"
            let message = params["message"] as? String ?? ""
            FileHandle.standardError.write(Data("[page:\(level)] \(message)\n".utf8))
            self?.onPageLog?(level, message)
            return nil
        })
    }

    private func captureScanSnapshot(_ params: [String: Any], reply: @escaping Bridge.Reply) {
        let bounds = webView.bounds
        let raw = CGRect(
            x: (params["x"] as? NSNumber)?.doubleValue ?? 0,
            y: (params["y"] as? NSNumber)?.doubleValue ?? 0,
            width: (params["w"] as? NSNumber)?.doubleValue ?? bounds.width,
            height: (params["h"] as? NSNumber)?.doubleValue ?? bounds.height
        )
        let clamped = raw.intersection(bounds).integral
        guard clamped.width >= 2, clamped.height >= 2 else { return reply(.success(nil)) }

        let configuration = WKSnapshotConfiguration()
        configuration.rect = clamped
        configuration.afterScreenUpdates = (params["afterUpdates"] as? Bool) ?? false

        webView.takeSnapshot(with: configuration) { [weak self] image, _ in
            guard let self,
                  let cgImage = image?.cgImage(forProposedRect: nil, context: nil, hints: nil),
                  cgImage.width > 0, cgImage.height > 0
            else {
                return reply(.success(nil))
            }
            let width = cgImage.width
            let height = cgImage.height
            let colorSpace = CGColorSpace(name: CGColorSpace.sRGB) ?? CGColorSpaceCreateDeviceRGB()
            var data = Data(count: width * height * 4)
            let ok = data.withUnsafeMutableBytes { buffer -> Bool in
                guard let base = buffer.baseAddress,
                      let context = CGContext(
                          data: base,
                          width: width,
                          height: height,
                          bitsPerComponent: 8,
                          bytesPerRow: width * 4,
                          space: colorSpace,
                          bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
                      )
                else { return false }
                context.draw(cgImage, in: CGRect(x: 0, y: 0, width: width, height: height))
                return true
            }
            guard ok else { return reply(.success(nil)) }
            let url = self.assets.storeSnapshot(data)
            reply(.success([
                "url": url,
                "width": width,
                "height": height,
                "x": Double(clamped.origin.x),
                "y": Double(clamped.origin.y),
                "w": Double(clamped.size.width),
                "h": Double(clamped.size.height),
            ] as [String: Any]))
        }
    }

    private static let pageLogScript = """
    (() => {
      const post = (level, message) => {
        try { window.webkit.messageHandlers.writeon.postMessage({ method: 'log', params: { level, message: String(message) } }); } catch (_) {}
      };
      window.addEventListener('error', (e) => {
        post('error', (e.message || 'error') + (e.filename ? ' @ ' + e.filename.replace('writeon://app/', '') + ':' + e.lineno : ''));
      });
      window.addEventListener('unhandledrejection', (e) => {
        const r = e.reason;
        post('error', 'unhandled rejection: ' + (r && (r.stack || r.message) || r));
      });
      const original = console.error.bind(console);
      console.error = (...args) => { post('error', args.map((a) => (a && a.stack) || a).join(' ')); original(...args); };
    })();
    """

    func webView(
        _ webView: WKWebView,
        decidePolicyFor navigationAction: WKNavigationAction,
        decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
    ) {
        let url = navigationAction.request.url
        let ours = url?.scheme == AssetSchemeHandler.scheme && url?.host == AssetSchemeHandler.host
        decisionHandler(ours ? .allow : .cancel)
    }

    func webView(
        _ webView: WKWebView,
        createWebViewWith configuration: WKWebViewConfiguration,
        for navigationAction: WKNavigationAction,
        windowFeatures: WKWindowFeatures
    ) -> WKWebView? {
        nil
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        Self.report("the page failed to load: \(error.localizedDescription)")
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        Self.report("the page failed while loading: \(error.localizedDescription)")
    }

    private static func report(_ message: String) {
        FileHandle.standardError.write(Data("[shell] \(message)\n".utf8))
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        pageIsReady = false
        ai.cancelAll(for: controlID)
        if docState.isClosing {
            Self.report("the page process ended while closing")
            send(.pageTerminated)
            return
        }
        Self.report("the page process ended; reloading")
        webView.load(URLRequest(url: AssetSchemeHandler.indexURL))
    }

    @discardableResult
    private func sendToBrowser(_ url: URL) -> Bool {
        guard !scripted else {
            askedToOpen.append(url)
            return true
        }
        return NSWorkspace.shared.open(url)
    }

    var displayName: String {
        if let fileURL { return fileURL.deletingPathExtension().lastPathComponent }
        return heading.isEmpty ? "Untitled" : heading
    }

    var isPristine: Bool { docState.isPristine }

    private var recoveredUnexpectedly: Bool {
        if case .recovered(_, let unexpected) = docState.identity { return unexpected }
        return false
    }

    /// What the page starts with. Asked a second time, the page is starting over (its
    /// process ended), and gets back what there was: a draft from the app's folder, or
    /// saved work from its file.
    func takeStart() -> [String: Any] {
        if startTaken {
            if let draft = store.draft(id) {
                if draft.held, let fileURL {
                    return ["kind": "held", "text": draft.text, "name": fileURL.lastPathComponent]
                }
                if fileURL == nil && formerURL == nil {
                    return ["kind": "draft", "text": draft.text, "name": draft.name]
                }
                return [
                    "kind": "recovered", "text": draft.text, "name": fileURL?.lastPathComponent ?? draft.name,
                    "unexpected": recoveredUnexpectedly,
                ]
            }
            if let fileURL, let text = try? store.read(fileURL) {
                store.onIO { self.diskKnownText[fileURL] = text }
                return ["kind": "file", "text": text, "name": fileURL.lastPathComponent]
            }
        }
        startTaken = true
        switch start {
        case .welcome: return ["kind": "welcome"]
        case .blank: return ["kind": "blank"]
        case .file(let url, let text): return ["kind": "file", "text": text, "name": url.lastPathComponent]
        case .draft(let draft): return ["kind": "draft", "text": draft.text, "name": draft.name]
        case .held(let url, let draft, _): return ["kind": "held", "text": draft.text, "name": url.lastPathComponent]
        case .recovered(let draft, let unexpected):
            return ["kind": "recovered", "text": draft.text, "name": draft.name, "unexpected": unexpected]
        }
    }

    func load(_ url: URL, text: String) {
        let standardized = url.standardizedFileURL
        guard !send(.loaded(.file(standardized), .clean(revision: docState.latestPageRevision))).contains(.reject) else { return }
        store.onIO { self.diskKnownText[standardized] = text }
        if startTaken {
            bridge.emit("file.opened", ["text": text, "name": url.lastPathComponent])
        } else {
            start = .file(url, text: text)
        }
        reflect()
        onSessionChanged?()
    }

    func loadDraft(_ draft: Draft) {
        let former = draft.path.map { URL(fileURLWithPath: $0) }
        let identity: DocumentIdentity = former != nil ? .recovered(formerURL: former, unexpected: false) : .untitled(hasDraft: true)
        let persistence: Persistence = former != nil ? .pending(revision: docState.latestPageRevision) : .clean(revision: docState.latestPageRevision)
        guard !send(.loaded(identity, persistence)).contains(.reject) else { return }
        id = draft.id
        heading = draft.name
        if draft.closed {
            var reopened = draft
            reopened.closed = false
            store.keep(reopened)
        }
        let kind = former != nil ? "recovered" : "draft"
        if startTaken {
            bridge.emit("draft.opened", ["kind": kind, "text": draft.text, "name": draft.name, "unexpected": false])
        } else {
            start = former != nil ? .recovered(draft, unexpected: false) : .draft(draft)
        }
        reflect()
        onSessionChanged?()
    }

    func loadHeld(_ url: URL, draft: Draft, onDisk: String) {
        let standardized = url.standardizedFileURL
        guard !send(.loaded(.file(standardized), .held(revision: docState.latestPageRevision))).contains(.reject) else { return }
        id = draft.id
        store.onIO { self.diskKnownText[standardized] = onDisk }
        heading = draft.name
        if draft.closed {
            var reopened = draft
            reopened.closed = false
            store.keep(reopened)
        }
        if startTaken {
            bridge.emit("draft.opened", ["kind": "held", "text": draft.text, "name": standardized.lastPathComponent])
        } else {
            start = .held(standardized, draft: draft, onDisk: onDisk)
        }
        reflect()
        onSessionChanged?()
    }

    private func heard(_ told: [String: Any]) {
        let rev = told["revision"] as? Int
        let pageDirty = told["dirty"] as? Bool ?? docState.dirty
        heading = told["name"] as? String ?? heading
        if let switches = told["flags"] as? [String: Any] { flags = switches.compactMapValues { $0 as? Bool } }
        if let can = told["can"] as? [String: Any] { able = can.compactMapValues { $0 as? Bool } }
        send(.heard(revision: rev, dirty: pageDirty))
    }

    private func reflect() {
        window.title = displayName
        window.representedURL = fileURL
        window.isDocumentEdited = dirty
    }

    @discardableResult
    private func send(_ event: DocumentEvent) -> [DocumentEffect] {
        let effects = docState.apply(event)
        reflect()
        perform(effects)
        return effects
    }

    private func perform(_ effects: [DocumentEffect]) {
        for effect in effects {
            switch effect {
            case .cancelAI:
                ai.cancelAll(for: controlID)
            case .flushPage:
                startCloseFlush()
            case .askUnresponsive:
                asking.whetherToCloseUnresponsive(displayName, for: window) { [self] discard in
                    send(.unresponsiveAnswered(discard: discard))
                }
            case .dismissPrompt:
                if let sheet = window.attachedSheet { window.endSheet(sheet) }
            case .writeFinal:
                writeCloseFinal()
            case .markDraftClosed:
                markDraftClosed()
            case .completeClose:
                cliDrainTimer?.cancel()
                closeFlushTimer?.cancel()
                // Not from inside windowShouldClose: AppKit is still asking about this close.
                DispatchQueue.main.async { [self] in
                    if !docState.isClosed { window.close() }
                }
            case .notifyWaiters:
                let waiters = closeFlushWaiters
                closeFlushWaiters = []
                store.ioQueue.async { DispatchQueue.main.async { waiters.forEach { $0() } } }
            case .release:
                onWriteDrained?(self)
            case .accept, .reject:
                break
            }
        }
    }

    private func markDraftClosed() {
        guard fileURL == nil else { return }
        let store = self.store
        let currentID = id
        store.ioQueue.async {
            guard var existing = store.draft(currentID), !existing.closed else { return }
            existing.closed = true
            store.keep(existing)
        }
    }

    private func performAutosave(
        text: String, name: String, empty: Bool, pristine: Bool, holdFile: Bool = false, closing: Bool, revision: Int? = nil,
        then done: @escaping ([String: Any]) -> Void
    ) {
        let effectiveClosing = closing || isClosing
        send(.writeQueued(revision: revision, closing: closing))
        let gen = docState.writeGeneration
        heading = name
        let currentName = displayName
        let currentID = id

        let finish = { [self] (outcome: WriteOutcome, reply: [String: Any]) in
            let current = gen == docState.writeGeneration && !(docState.isClosing && !closing) && !(docState.isClosed && !closing)
            let hadDraft = hasDraft
            send(.writeFinished(generation: gen, revision: revision, outcome: outcome, closing: closing))
            guard current else { return done(["status": "superseded"]) }
            if fileURL == nil, hadDraft != hasDraft, !effectiveClosing { onSessionChanged?() }
            done(reply)
        }

        if let url = fileURL {
            let targetURL = url.standardizedFileURL
            let fallback = Draft(id: currentID, text: text, name: currentName, path: targetURL.path, closed: effectiveClosing, held: holdFile)
            if holdFile {
                store.ioQueue.async { [self] in
                    store.keep(fallback)
                    DispatchQueue.main.async {
                        finish(.problem(.held), [
                            "status": "held",
                            "note": "Not auto-saving “\(targetURL.lastPathComponent)”: its saved versions could not be read. Keeping a copy here. Save by hand to update the file.",
                        ])
                    }
                }
                return
            }
            store.ioQueue.async { [self] in
                // Read the latest expected text strictly on ioQueue, after every prior queued write.
                let expected = self.diskKnownText[targetURL]
                let outcome = self.store.autosave(text, to: targetURL, expecting: expected, fallback: fallback)
                if case .saved = outcome {
                    self.diskKnownText[targetURL] = text
                }
                DispatchQueue.main.async {
                    switch outcome {
                    case .saved:
                        finish(.saved, ["status": "saved"])
                    case .missing:
                        finish(.problem(.missing), [
                            "status": "missing",
                            "note": "“\(targetURL.lastPathComponent)” was moved or deleted. Keeping a copy here. Save to place it.",
                        ])
                    case .changed:
                        finish(.problem(.conflict), [
                            "status": "conflict",
                            "note": "“\(targetURL.lastPathComponent)” changed outside Write On. Keeping a copy here. Save to replace it.",
                        ])
                    case .failed:
                        finish(.problem(.failed), [
                            "status": "failed",
                            "note": "Could not write “\(targetURL.lastPathComponent)”. Keeping a copy here.",
                        ])
                    }
                }
            }
            return
        }

        let formerPath = formerURL?.path
        store.ioQueue.async { [self] in
            if empty || pristine {
                store.discardDraft(currentID)
                DispatchQueue.main.async { finish(.draftDiscarded, ["status": "saved"]) }
                return
            }
            store.keep(Draft(id: currentID, text: text, name: currentName, path: formerPath, closed: effectiveClosing))
            DispatchQueue.main.async { finish(.draftKept, ["status": formerPath == nil ? "saved" : "kept"]) }
        }
    }

    func whenCloseFlushed(then done: @escaping () -> Void) {
        if isOpen || docState.closeState?.completing == true {
            store.ioQueue.async { DispatchQueue.main.async(execute: done) }
            return
        }
        closeFlushWaiters.append(done)
        send(.closeWaiterAdded)
    }

    /// Flushes any pending edits from the page to disk: on quit, focus loss and sleep, and
    /// the harness's `test.close` (`closing`, which writes the draft as closed). A late answer
    /// from the page is still written; `done` runs at the latest after 3 s.
    func flush(closing: Bool, seal: Bool = false, then done: @escaping () -> Void) {
        guard isOpen else {
            whenCloseFlushed(then: done)
            return
        }
        guard pageIsReady else {
            if closing { markDraftClosed() }
            store.ioQueue.async { DispatchQueue.main.async(execute: done) }
            return
        }
        var completed = false
        let finish: () -> Void = {
            guard !completed else { return }
            completed = true
            done()
        }
        // A dead or hung web process must never stall Quit or focus loss forever.
        DispatchQueue.main.asyncAfter(deadline: .now() + 3) { finish() }
        let params: [String: Any] = closing ? ["closing": true, "seal": seal] : [:]
        bridge.ask("flush", params) { [weak self] result in
            guard let self else { return finish() }
            if !closing && !self.isOpen {
                self.whenCloseFlushed(then: finish)
                return
            }
            guard let payload = (try? result.get()) as? [String: Any],
                  let text = payload["text"] as? String
            else { return finish() }
            let name = payload["name"] as? String ?? self.heading
            let empty = payload["empty"] as? Bool ?? text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            let pristine = payload["pristine"] as? Bool ?? false
            let holdFile = payload["holdFile"] as? Bool ?? false
            let changed = payload["changed"] as? Bool ?? true
            let rev = payload["revision"] as? Int
            if self.fileURL != nil && !changed && !self.dirty && self.autosaveProblem == nil {
                self.store.ioQueue.async { DispatchQueue.main.async(execute: finish) }
                return
            }
            if !closing && !changed && !self.dirty {
                self.store.ioQueue.async { DispatchQueue.main.async(execute: finish) }
                return
            }
            self.performAutosave(text: text, name: name, empty: empty, pristine: pristine, holdFile: holdFile, closing: closing, revision: rev) { outcome in
                if !closing, let rev {
                    var notePayload: [String: Any] = ["status": outcome["status"] ?? "saved", "revision": rev]
                    if let note = outcome["note"] { notePayload["note"] = note }
                    self.bridge.emit("doc.autosaved", notePayload)
                }
                finish()
            }
        }
    }

    private func startCloseFlush() {
        closeFlushPayload = nil
        guard pageIsReady else {
            send(.closeFlushTimedOut(pageReady: false))
            return
        }
        closeFlushTimer?.cancel()
        let timer = DispatchWorkItem { [weak self] in
            guard let self else { return }
            self.send(.closeFlushTimedOut(pageReady: self.pageIsReady))
        }
        closeFlushTimer = timer
        DispatchQueue.main.asyncAfter(deadline: .now() + 3, execute: timer)
        bridge.ask("flush", ["closing": true, "seal": true]) { [self] result in
            guard case .success(let value) = result else { return }
            let payload = value as? [String: Any]
            closeFlushPayload = payload
            send(.closeFlushAnswered(needsWrite: closeNeedsWrite(payload)))
        }
    }

    private func closeNeedsWrite(_ payload: [String: Any]?) -> Bool {
        guard let payload, payload["text"] is String else { return false }
        let changed = payload["changed"] as? Bool ?? true
        if fileURL != nil && !changed && !dirty && autosaveProblem == nil { return false }
        return true
    }

    private func writeCloseFinal() {
        guard let payload = closeFlushPayload, let text = payload["text"] as? String else {
            send(.closeWriteDone)
            return
        }
        closeFlushPayload = nil
        let name = payload["name"] as? String ?? heading
        let empty = payload["empty"] as? Bool ?? text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        let pristine = payload["pristine"] as? Bool ?? false
        let holdFile = payload["holdFile"] as? Bool ?? false
        let rev = payload["revision"] as? Int
        performAutosave(text: text, name: name, empty: empty, pristine: pristine, holdFile: holdFile, closing: true, revision: rev) { _ in }
        send(.closeWriteDone)
    }

    func beginControlRequest() -> Bool {
        send(.cliStarted).contains(.accept)
    }

    func endControlRequest() {
        let effects = docState.apply(.cliFinished)
        if !effects.isEmpty { cliDrainTimer?.cancel() }
        reflect()
        perform(effects)
    }

    private func save(_ text: String, saveAs: Bool, then done: @escaping (Bool) -> Void) {
        if let fileURL, !saveAs {
            let url = fileURL.standardizedFileURL
            // Check against the file on ioQueue strictly after any in-flight autosave has
            // finished and updated `diskKnownText[url]`.
            isAsking = true
            store.ioQueue.async { [weak self] in
                guard let self else { return DispatchQueue.main.async { done(false) } }
                let expected = self.diskKnownText[url]
                let changedOnDisk: Bool
                if let expected, let onDisk = try? self.store.read(url), onDisk != expected {
                    changedOnDisk = true
                } else {
                    changedOnDisk = false
                }
                DispatchQueue.main.async {
                    self.isAsking = false
                    if changedOnDisk {
                        self.isAsking = true
                        self.asking.whetherToReplace(url.lastPathComponent, for: self.window) { [weak self] replace in
                            guard let self else { return done(false) }
                            self.isAsking = false
                            guard replace else { return done(false) }
                            self.writeAsync(text, to: url, then: done)
                        }
                    } else {
                        self.writeAsync(text, to: url, then: done)
                    }
                }
            }
            return
        }
        let known = fileURL ?? formerURL
        let suggested = known?.lastPathComponent ?? "\(displayName).\(FileStore.fileExtension)"
        isAsking = true
        asking.whereToSave(suggested: suggested, in: known?.deletingLastPathComponent(), for: window) { [weak self] url in
            self?.isAsking = false
            guard let self, let url else { return done(false) }
            self.writeAsync(text, to: url, then: done)
        }
    }

    private func writeAsync(_ text: String, to url: URL, then done: @escaping (Bool) -> Void) {
        let targetURL = url.standardizedFileURL
        let currentID = id
        let currentName = displayName
        send(.writeQueued(revision: nil, closing: false))
        let gen = docState.writeGeneration
        isAsking = true
        store.ioQueue.async { [self] in
            do {
                try self.store.write(text, to: targetURL)
                self.diskKnownText[targetURL] = text
                self.store.discardDraft(currentID)
            } catch {
                let message = error.localizedDescription
                DispatchQueue.main.async {
                    self.isAsking = false
                    self.send(.saveFailed(generation: gen))
                    self.asking.tell(
                        "The document “\(currentName)” could not be saved as “\(targetURL.lastPathComponent)”.",
                        detail: message, for: self.window
                    )
                    done(false)
                }
                return
            }
            DispatchQueue.main.async {
                self.isAsking = false
                self.send(.savedTo(targetURL, generation: gen))
                self.store.noteRecent(targetURL)
                self.onSessionChanged?()
                done(true)
            }
        }
    }

    static func isAllowedShareURL(_ url: URL) -> Bool {
        guard let components = URLComponents(url: url, resolvingAgainstBaseURL: false),
              components.scheme == "https",
              components.user == nil,
              components.password == nil,
              components.port == nil,
              let host = components.host?.lowercased()
        else { return false }
        let path = components.path
        if host == "x.com" && path == "/intent/post" { return true }
        if (host == "www.threads.net" || host == "threads.net" || host == "www.threads.com" || host == "threads.com") && path == "/intent/post" { return true }
        if host == "www.linkedin.com" && (path == "/feed/" || path == "/feed") {
            return components.queryItems?.contains(where: { $0.name == "shareActive" && $0.value == "true" }) == true
        }
        return false
    }

    func command(_ name: String) {
        bridge.emit("menu.command", ["name": name])
    }

    func keysChanged(_ text: String?) {
        keysRevision = keys.revision
        bridge.emit("keys.changed", ["text": text ?? NSNull()] as [String: Any])
    }

    func can(_ name: String) -> Bool {
        able[name] ?? false
    }

    func isOn(_ name: String) -> Bool? {
        flags[name]
    }

    func windowDidBecomeMain(_ notification: Notification) {
        onBecameMain?(self)
    }

    func windowShouldClose(_ sender: NSWindow) -> Bool {
        if docState.closeState?.completing == true || docState.isClosed { return true }
        guard !docState.isClosing else { return false }
        send(.closeRequested)
        if docState.closeState?.drainingCLI == true {
            cliDrainTimer?.cancel()
            let timer = DispatchWorkItem { [weak self] in self?.send(.cliDrainTimedOut) }
            cliDrainTimer = timer
            DispatchQueue.main.asyncAfter(deadline: .now() + 3, execute: timer)
        }
        return false
    }

    func windowWillClose(_ notification: Notification) {
        ai.cancelAll(for: controlID)
        cliDrainTimer?.cancel()
        closeFlushTimer?.cancel()
        webView.configuration.userContentController.removeScriptMessageHandler(forName: Bridge.name, contentWorld: .page)
        onClosed?(self)
        send(.windowClosed)
    }
}
