import AppKit

/// The Settings window (design spec 7.1): a list of sections on the left and, on the right,
/// the settings of the one that is chosen, in cards. General has the sounds and whether the
/// app checks for updates by itself (6.14); Appearance has the font and the size of the
/// text; AI has the key for the service, its address, the way it is spoken to, the model to
/// ask and a button that tries them together; Shortcuts has Vim mode and says where the
/// person's own keys are kept. What is changed here is used at once.
///
/// It is AppKit, not SwiftUI: a scripted run works these very controls without the window
/// ever being shown, and takes its picture with `cacheDisplay`, which draws AppKit views
/// as they are and makes little of a hosted SwiftUI view that is not on a screen.
final class SettingsWindowController: NSObject, NSTextFieldDelegate, NSComboBoxDelegate, NSWindowDelegate {
    /// The sections, in the order the list has them.
    enum Section: String, CaseIterable {
        case general, appearance, ai, shortcuts

        var title: String {
            switch self {
            case .general: return "General"
            case .appearance: return "Appearance"
            case .ai: return "AI"
            case .shortcuts: return "Shortcuts"
            }
        }

        /// The picture beside the name (an SF Symbol), and the color of the tile it is on.
        var symbol: String {
            switch self {
            case .general: return "gearshape.fill"
            case .appearance: return "paintbrush.fill"
            case .ai: return "sparkles"
            case .shortcuts: return "keyboard.fill"
            }
        }

        var tint: NSColor {
            switch self {
            case .general: return .systemGray
            case .appearance: return .systemBlue
            case .ai: return .systemPurple
            case .shortcuts: return .systemOrange
            }
        }
    }

    private let settings: AppSettings
    private let credentials: Credentials
    private let client: AIClient
    /// The sound was turned on or off: open windows are to follow.
    private let onSound: (Bool) -> Void
    /// Vim mode was turned on or off: open windows are to follow.
    private let onVim: (Bool) -> Void
    /// The size of the text was chosen here: open windows are to follow.
    var onTextSize: ((Int) -> Void)?
    /// The font of the text was chosen here: open windows are to follow.
    var onFont: ((String) -> Void)?
    /// Where the person's own keys are kept (keybindings.json), and what shows the file.
    /// Where the person's own keys are kept. It is given after the window is made, and the
    /// path is shown as soon as it is.
    var keysFile: (() -> URL)? {
        didSet { showKeysFile() }
    }
    var onRevealKeys: (() -> Void)?
    /// Runtime command catalog (from defaults.js + keymap) and any invalid-JSON notice.
    var keysCatalog: (() -> ([KeyBindingEntry], String?))? {
        didSet { refreshKeys() }
    }
    var onCheckKeys: (() -> Void)?
    var onSyncKeysFromDisk: (() -> Void)?
    var onSetKey: ((_ mode: String, _ command: String, _ keys: [String], _ conflicts: [KeyBindingConflict]) -> String?)?
    var onClearKey: ((_ mode: String, _ command: String) -> String?)?
    var onResetKey: ((_ mode: String, _ command: String) -> String?)?
    var onResetAllKeys: (() -> String?)?
    /// Why this copy cannot update itself, if it cannot (Updates).
    private let whyNoUpdates: () -> String?

    // The controls. A scripted run works them without the window ever being shown.
    let keyField = NSSecureTextField()
    let keyNote = NSTextField(wrappingLabelWithString: "")
    let forgetButton = NSButton(title: "Remove the saved key", target: nil, action: nil)
    let addressField = NSTextField()
    /// The way the service is spoken to. The first choice leaves it to the address (or the
    /// environment), and says which way that comes to.
    let formatPopup = NSPopUpButton()
    /// A model can be typed, or picked from what the service says it has (`showModels`).
    let modelField = NSComboBox()
    let testButton = NSButton(title: "Test", target: nil, action: nil)
    let testNote = NSTextField(wrappingLabelWithString: "")
    /// The font of the text of the piece: the short list, the one chosen if it is not on
    /// the list, and "Other…", which asks `fontChooser`.
    let fontPopup = NSPopUpButton()
    let fontNote = NSTextField(wrappingLabelWithString: "")
    let fontChooser = FontChooser()
    /// The size of the text of the piece, in px.
    let textSizePopup = NSPopUpButton()
    let soundSwitch = NSSwitch()
    let vimSwitch = NSSwitch()
    let updatesSwitch = NSSwitch()
    let updatesNote = NSTextField(wrappingLabelWithString: "")
    let keysPath = NSTextField(wrappingLabelWithString: "")
    let revealButton = NSButton(title: "Reveal in Finder", target: nil, action: nil)
    let shortcutsEditor = ShortcutsEditorView()

    private let sidebar = SettingsSidebar()
    private let heading = NSTextField(labelWithString: "")
    private let pageHost = SettingsFlippedView()
    private let scrollView = NSScrollView()
    private var pages: [Section: NSView] = [:]
    private var pageBottoms: [Section: NSLayoutConstraint] = [:]
    /// The section whose settings are showing.
    private(set) var section = Section.general

    private(set) var window: SettingsWindow?
    var isShown: Bool { window?.isVisible ?? false }
    /// Lookups and tests still on their way. (A scripted run waits for none before it reads the notes.)
    private(set) var pending = 0
    /// How many lookups have been started: only the last one's answer is shown.
    private var lookups = 0
    /// The same, for the list of models.
    private var listings = 0

    init(settings: AppSettings, credentials: Credentials, client: AIClient, whyNoUpdates: @escaping () -> String?, onSound: @escaping (Bool) -> Void, onVim: @escaping (Bool) -> Void = { _ in }) {
        self.settings = settings
        self.credentials = credentials
        self.client = client
        self.whyNoUpdates = whyNoUpdates
        self.onSound = onSound
        self.onVim = onVim
        super.init()
        keyField.placeholderString = "Paste a key"
        addressField.placeholderString = AIClient.defaultAddress
        modelField.placeholderString = AIClient.defaultModel
        modelField.usesDataSource = false
        modelField.numberOfVisibleItems = 15
        modelField.hasVerticalScroller = true
        formatPopup.addItem(withTitle: "Automatic")
        for wire in AIWire.allCases {
            formatPopup.addItem(withTitle: wire.title)
            formatPopup.lastItem?.representedObject = wire.rawValue
        }
        for size in AppSettings.textSizes {
            textSizePopup.addItem(withTitle: size == AppSettings.usualTextSize ? "\(size) (usual)" : "\(size)")
            textSizePopup.lastItem?.tag = size
        }
        for (control, action) in [
            (textSizePopup as NSControl, #selector(saveTextSize(_:))), (fontPopup, #selector(saveFont(_:))),
            (keyField as NSControl, #selector(saveKey(_:))), (forgetButton, #selector(forgetKey(_:))),
            (addressField, #selector(saveAddress(_:))), (formatPopup, #selector(saveFormat(_:))), (modelField, #selector(saveModel(_:))),
            (testButton, #selector(test(_:))), (soundSwitch, #selector(saveSound(_:))), (vimSwitch, #selector(saveVim(_:))), (updatesSwitch, #selector(saveUpdates(_:))),
            (revealButton, #selector(revealKeys(_:))),
        ] {
            control.target = self
            control.action = action
        }
        for field in [keyField, addressField, modelField] { field.delegate = self }
        fontChooser.onChoose = { [weak self] name in self?.choose(font: name) }
        fontChooser.onClose = { [weak self] in self?.endChoosing() }
        sidebar.onSelect = { [weak self] section in self?.show(section: section) }
        shortcutsEditor.onSyncFromDisk = { [weak self] in
            self?.onSyncKeysFromDisk?()
        }
        shortcutsEditor.onApplySet = { [weak self] mode, command, keys, conflicts in
            self?.onSetKey?(mode, command, keys, conflicts)
        }
        shortcutsEditor.onApplyClear = { [weak self] mode, command in
            self?.onClearKey?(mode, command)
        }
        shortcutsEditor.onApplyReset = { [weak self] mode, command in
            self?.onResetKey?(mode, command)
        }
        shortcutsEditor.onApplyResetAll = { [weak self] in
            self?.onResetAllKeys?()
        }
        shortcutsEditor.onLayoutChanged = { [weak self] in
            self?.window?.recalculateKeyViewLoop()
        }
        refresh()
    }

    func show() {
        onCheckKeys?()
        refresh()
        showModels()
        let made = window == nil
        let window = window ?? makeWindow()
        if made { window.center() }
        window.makeKeyAndOrderFront(nil)
    }

    /// Ensures the window and its views exist without showing it on screen (for scripted runs).
    @discardableResult
    func ensureWindow() -> SettingsWindow {
        if let window { return window }
        let made = makeWindow()
        self.window = made
        return made
    }

    func windowDidBecomeKey(_ notification: Notification) {
        onCheckKeys?()
    }

    func windowWillClose(_ notification: Notification) {
        shortcutsEditor.stopRecording()
    }

    /// The window's contents as a picture, without the window being shown: how a scripted
    /// run gets to look at the layout. `dark` says which of the system's two looks to draw
    /// it in (left out, the one in force), and `size` how large the window is to be.
    func picture(dark: Bool? = nil, size: NSSize? = nil) -> Data? {
        let window = window ?? makeWindow()
        self.window = window
        guard let view = window.contentView else { return nil }
        let look = window.appearance
        let was = view.frame.size
        if let dark { window.appearance = NSAppearance(named: dark ? .darkAqua : .aqua) }
        if let size { window.setContentSize(NSSize(width: max(size.width, window.contentMinSize.width), height: max(size.height, window.contentMinSize.height))) }
        defer {
            window.appearance = look
            if size != nil { window.setContentSize(was) }
        }
        view.layoutSubtreeIfNeeded()
        guard let bitmap = view.bitmapImageRepForCachingDisplay(in: view.bounds) else { return nil }
        view.cacheDisplay(in: view.bounds, to: bitmap)
        return bitmap.representation(using: .png, properties: [:])
    }

    /// The font chooser as a picture, in the same way.
    func chooserPicture(dark: Bool? = nil) -> Data? {
        fontChooser.picture(dark: dark)
    }

    /// The words of the showing section that do not fit where they are: none, in a layout
    /// that is sound. (For a scripted run, which cannot look.)
    func clipped() -> [String] {
        guard let page = pages[section] else { return [] }
        window?.contentView?.layoutSubtreeIfNeeded()
        var found: [String] = []
        func look(_ view: NSView) {
            if view.isHidden { return }
            if let label = view as? NSTextField, !label.isEditable, !label.stringValue.isEmpty, let cell = label.cell {
                let needed = cell.cellSize(forBounds: NSRect(x: 0, y: 0, width: label.bounds.width, height: .greatestFiniteMagnitude))
                if needed.height > label.bounds.height + 1 || needed.width > label.bounds.width + 1 { found.append(label.stringValue) }
            }
            view.subviews.forEach(look)
        }
        look(page)
        look(heading)
        return found
    }

    /// Shows what is in force now.
    func refresh() {
        addressField.stringValue = settings.aiAddress ?? ""
        modelField.stringValue = settings.aiModel ?? ""
        let chosen = AIWire(named: settings.aiFormat)
        formatPopup.selectItem(at: chosen.flatMap { formatPopup.indexOfItem(withRepresentedObject: $0.rawValue) } ?? 0)
        soundSwitch.state = (settings.interface["sound"] as? Bool ?? true) ? .on : .off
        vimSwitch.state = (settings.interface["vim"] as? Bool ?? false) ? .on : .off
        showTextSize()
        showFont()
        showKeysFile()
        refreshKeys()
        showUpdates()
        showKey()
    }

    /// Refreshes the Keys editor rows from the current runtime catalog and file state.
    func refreshKeys() {
        let (catalog, invalidJson) = keysCatalog?() ?? ([], nil)
        shortcutsEditor.update(catalog: catalog, invalidJson: invalidJson)
    }

    /// Where the key comes from, and what is in force where Settings itself says nothing:
    /// in the address and model fields, while they are empty, the environment's if it
    /// names any, else the usual ones; and beside "Automatic", the way the service is then
    /// spoken to. Looked up off the main thread: the first time, that can mean asking the
    /// login shell.
    private func showKey() {
        let credentials = credentials
        let chosen = settings.aiAddress
        pending += 1
        lookups += 1
        let mine = lookups
        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            let address = credentials.address() ?? AIClient.defaultAddress
            let model = credentials.model() ?? AIClient.defaultModel
            // Which key goes depends on where: one under LunaRoute's name is LunaRoute's.
            let found = AIWire.web(chosen ?? address).map { AIClient.key(for: $0, from: credentials) }
            let source = found?.key?.source
            let taken = AIClient.wire(for: chosen ?? address, chosen: nil, from: credentials)
            DispatchQueue.main.async {
                guard let self else { return }
                self.pending -= 1
                guard mine == self.lookups else { return }
                if let source {
                    self.keyNote.stringValue = "Using the key \(AIClient.describe(source))."
                } else if found?.kept == true {
                    self.keyNote.stringValue = "The key in \(Credentials.keyNames[1]) is LunaRoute’s, and is not sent to this address. Paste one here, or set \(Credentials.keyNames[0])."
                } else {
                    self.keyNote.stringValue = "No key yet. Paste one here, or set \(Credentials.keyNames[0])."
                }
                self.forgetButton.isHidden = source != .settings
                self.addressField.placeholderString = address
                self.modelField.placeholderString = model
                self.formatPopup.item(at: 0)?.title = "Automatic: \(taken.title)"
            }
        }
    }

    /// Fills the model list with what the service in force has that can answer the app.
    /// Asked when Settings opens and when the key, the address or the way of speaking
    /// changes; with no key or no answer, the list is empty and the field is typed in.
    func showModels() {
        pending += 1
        listings += 1
        let mine = listings
        client.models { [weak self] names in
            guard let self else { return }
            self.pending -= 1
            guard mine == self.listings else { return }
            self.modelField.removeAllItems()
            self.modelField.addItems(withObjectValues: names)
        }
    }

    // MARK: Actions

    @objc func saveKey(_ sender: Any?) {
        let typed = keyField.stringValue.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !typed.isEmpty else { return }
        credentials.save(typed)
        // Saved, and not left on show.
        keyField.stringValue = ""
        showKey()
        showModels()
    }

    @objc func forgetKey(_ sender: Any?) {
        credentials.save(nil)
        showKey()
        showModels()
    }

    @objc func saveAddress(_ sender: Any?) {
        let before = settings.aiAddress
        settings.aiAddress = addressField.stringValue
        addressField.stringValue = settings.aiAddress ?? ""
        // Which key goes with it may have changed.
        showKey()
        if settings.aiAddress != before { showModels() }
    }

    @objc func saveFormat(_ sender: Any?) {
        let before = settings.aiFormat
        settings.aiFormat = formatPopup.selectedItem?.representedObject as? String
        if settings.aiFormat != before { showModels() }
    }

    @objc func saveModel(_ sender: Any?) {
        settings.aiModel = modelField.stringValue
        modelField.stringValue = settings.aiModel ?? ""
    }

    @objc func saveSound(_ sender: Any?) {
        let on = soundSwitch.state == .on
        settings.updateInterface(["sound": on])
        onSound(on)
    }

    @objc func saveVim(_ sender: Any?) {
        let on = vimSwitch.state == .on
        settings.updateInterface(["vim": on])
        onVim(on)
    }

    @objc func saveTextSize(_ sender: Any?) {
        guard let size = textSizePopup.selectedItem?.tag, size != settings.textSize else { return }
        settings.textSize = size
        onTextSize?(size)
    }

    /// Shows the size the text has now. It can be changed from the View menu too.
    func showTextSize() {
        textSizePopup.selectItem(withTag: settings.textSize)
    }

    // MARK: The font

    /// The fonts on this Mac, by family, in the order of the alphabet. The ones the system
    /// keeps to itself (their names begin with a full stop) are left out.
    static func installedFonts() -> [String] {
        NSFontManager.shared.availableFontFamilies.filter { !$0.hasPrefix(".") }.sorted { $0.localizedCaseInsensitiveCompare($1) == .orderedAscending }
    }

    /// Whether text can be set in the font called `name` on this Mac. (The page finds out
    /// for itself, by measuring: web/src/features/font.js.)
    static func isHere(_ name: String) -> Bool {
        if let listed = AppSettings.fonts.first(where: { $0.name == name }), listed.alwaysHere { return true }
        if installedFonts().contains(where: { $0.caseInsensitiveCompare(name) == .orderedSame }) { return true }
        // macOS has some fonts it does not list until they are asked for (Iowan Old Style is one).
        return !(NSFontManager.shared.availableMembers(ofFontFamily: name) ?? []).isEmpty
    }

    /// The font called `name` for showing its own name in: the family, or for those macOS
    /// has under no family name, the system's font of that kind.
    static func sample(_ name: String, size: CGFloat) -> NSFont {
        let usual = NSFont.systemFont(ofSize: size)
        switch name {
        case "SF Pro": return usual
        case "SF Mono": return .monospacedSystemFont(ofSize: size, weight: .regular)
        case "New York": return usual.fontDescriptor.withDesign(.serif).flatMap { NSFont(descriptor: $0, size: size) } ?? usual
        default: return NSFont(descriptor: NSFontDescriptor(fontAttributes: [.family: name]), size: size) ?? usual
        }
    }

    /// Shows the font the text has now: the short list, each name in its own letters, then
    /// the chosen one if it is not on the list, then "Other…".
    func showFont() {
        let chosen = settings.font
        let here = Self.isHere(chosen)
        let size = NSFont.systemFontSize
        fontPopup.removeAllItems()
        func add(_ name: String, title: String? = nil) {
            fontPopup.addItem(withTitle: title ?? name)
            fontPopup.lastItem?.representedObject = name
            if title == nil {
                fontPopup.lastItem?.attributedTitle = NSAttributedString(string: name, attributes: [.font: Self.sample(name, size: size)])
            }
        }
        var kind: AppSettings.WritingFont.Kind?
        for font in AppSettings.fonts where Self.isHere(font.name) {
            if let kind, kind != font.kind { fontPopup.menu?.addItem(.separator()) }
            kind = font.kind
            add(font.name)
        }
        if !AppSettings.fonts.contains(where: { $0.name == chosen }) || !here {
            fontPopup.menu?.addItem(.separator())
            add(chosen, title: here ? nil : "\(chosen) (missing)")
        }
        fontPopup.menu?.addItem(.separator())
        fontPopup.addItem(withTitle: "Other…")
        fontPopup.selectItem(at: fontPopup.indexOfItem(withRepresentedObject: chosen))
        fontNote.stringValue = here
            ? "Of the piece and its versions. Menus and buttons keep the system’s."
            : "\(chosen) is not on this Mac, so the text is in \(AppSettings.usualFont). It comes back when the font does."
    }

    @objc func saveFont(_ sender: Any?) {
        guard let name = fontPopup.selectedItem?.representedObject as? String else {
            // "Other…": the choice is the chooser's to make. Until it is, nothing has changed.
            showFont()
            return startChoosing()
        }
        choose(font: name)
    }

    /// Sets the text in the font called `name`, and has every window follow.
    private func choose(font name: String) {
        endChoosing()
        guard name != settings.font else { return showFont() }
        settings.font = name
        showFont()
        onFont?(settings.font)
    }

    /// Readies the chooser with every font on this Mac, and puts it up over the window if
    /// the window is there to be seen. (A scripted run works the chooser where it is.)
    private func startChoosing() {
        fontChooser.start(with: Self.installedFonts(), chosen: settings.font)
        guard let window, window.isVisible, fontChooser.window.sheetParent == nil else { return }
        window.beginSheet(fontChooser.window)
    }

    private func endChoosing() {
        guard let parent = fontChooser.window.sheetParent else { return }
        parent.endSheet(fontChooser.window)
    }

    // MARK: Shortcuts

    private func showKeysFile() {
        keysPath.stringValue = keysFile.map { ($0().path as NSString).abbreviatingWithTildeInPath } ?? ""
    }

    @objc func revealKeys(_ sender: Any?) {
        onRevealKeys?()
    }

    /// What Test connection has to say, under its row. Nothing to say takes no room.
    private func say(_ report: String) {
        testNote.stringValue = report
        testNote.isHidden = report.isEmpty
    }

    @objc func saveUpdates(_ sender: Any?) {
        settings.checksForUpdates = updatesSwitch.state == .on
    }

    /// Whether the app checks by itself, and when; or, for a copy that cannot update itself, why.
    private func showUpdates() {
        let why = whyNoUpdates()
        updatesSwitch.isEnabled = why == nil
        updatesSwitch.state = why == nil && settings.checksForUpdates ? .on : .off
        updatesNote.stringValue = why.map { "This copy cannot update itself. \($0)" }
            ?? "Once a day at most, when Write On opens. It asks GitHub, and installs nothing without asking you."
    }

    @objc func test(_ sender: Any?) {
        // Whatever is in the fields is what gets tried, as if Return had been pressed in each.
        saveKey(nil)
        saveAddress(nil)
        saveFormat(nil)
        saveModel(nil)
        testButton.isEnabled = false
        say("Asking…")
        pending += 1
        client.test { [weak self] report in
            guard let self else { return }
            self.pending -= 1
            self.say(report)
            self.testButton.isEnabled = true
            self.showKey()
        }
    }

    /// A model picked from the list is kept at once, as one typed and entered is.
    func comboBoxSelectionDidChange(_ notification: Notification) {
        guard let picked = modelField.objectValueOfSelectedItem as? String else { return }
        modelField.stringValue = picked
        saveModel(nil)
    }

    /// Leaving a field keeps what was typed in it, as Return does.
    func controlTextDidEndEditing(_ notification: Notification) {
        guard let field = notification.object as? NSTextField else { return }
        if field === keyField { saveKey(nil) }
        if field === addressField { saveAddress(nil) }
        if field === modelField { saveModel(nil) }
    }

    // MARK: Window

    /// Shows the settings of `section`.
    func show(section next: Section) {
        let changed = section != next
        if section == .shortcuts && next != .shortcuts { shortcutsEditor.stopRecording() }
        section = next
        sidebar.selected = next
        heading.stringValue = next.title
        for (name, page) in pages {
            let active = name == next
            page.isHidden = !active
            pageBottoms[name]?.isActive = active
        }
        if next == .shortcuts {
            onCheckKeys?()
            refreshKeys()
        }
        if changed {
            scrollView.contentView.scroll(to: .zero)
            scrollView.reflectScrolledClipView(scrollView.contentView)
            if let focused = window?.firstResponder as? NSView, focused.isHiddenOrHasHiddenAncestor {
                window?.makeFirstResponder(sidebar)
            }
        }
        // Tab goes through the controls that are showing, and no others.
        window?.recalculateKeyViewLoop()
    }

    private static func note(_ text: String) -> NSTextField {
        style(note: NSTextField(wrappingLabelWithString: text))
    }

    @discardableResult
    private static func style(note: NSTextField) -> NSTextField {
        note.textColor = .secondaryLabelColor
        note.font = .systemFont(ofSize: NSFont.smallSystemFontSize)
        note.isSelectable = false
        return note
    }

    /// One setting: its name, a line about it in a quieter color under the name, the
    /// control on the right, and under all of that whatever else it has to say.
    private func row(_ title: String, note: NSTextField? = nil, control: NSView? = nil, below: [NSView] = []) -> NSView {
        let name = NSTextField(wrappingLabelWithString: title)
        name.font = .systemFont(ofSize: NSFont.systemFontSize)
        name.isSelectable = false
        let words = NSStackView(views: [name] + (note.map { [$0] } ?? []))
        words.orientation = .vertical
        words.alignment = .leading
        words.spacing = 2
        words.setContentHuggingPriority(.defaultLow, for: .horizontal)
        words.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        for label in [name] + (note.map { [$0] } ?? []) { label.setContentCompressionResistancePriority(.defaultLow, for: .horizontal) }
        // The words on the left, as wide as there is room for; the control against the right edge.
        let line = NSView()
        words.translatesAutoresizingMaskIntoConstraints = false
        line.addSubview(words)
        NSLayoutConstraint.activate([
            words.leadingAnchor.constraint(equalTo: line.leadingAnchor),
            words.topAnchor.constraint(greaterThanOrEqualTo: line.topAnchor), words.bottomAnchor.constraint(lessThanOrEqualTo: line.bottomAnchor),
            words.centerYAnchor.constraint(equalTo: line.centerYAnchor),
        ])
        let snug = line.heightAnchor.constraint(equalToConstant: 0)
        snug.priority = .defaultLow
        snug.isActive = true
        if let control {
            control.translatesAutoresizingMaskIntoConstraints = false
            line.addSubview(control)
            NSLayoutConstraint.activate([
                control.trailingAnchor.constraint(equalTo: line.trailingAnchor),
                control.centerYAnchor.constraint(equalTo: line.centerYAnchor),
                control.topAnchor.constraint(greaterThanOrEqualTo: line.topAnchor), control.bottomAnchor.constraint(lessThanOrEqualTo: line.bottomAnchor),
                words.trailingAnchor.constraint(lessThanOrEqualTo: control.leadingAnchor, constant: -16),
            ])
            control.setContentHuggingPriority(.required, for: .horizontal)
            control.setContentCompressionResistancePriority(.required, for: .horizontal)
            // VoiceOver reads the name with the control, and a click on a name is not needed to reach it.
            control.setAccessibilityLabel(title)
            if let note, control is NSSwitch || control is NSPopUpButton { control.setAccessibilityHelp(note.stringValue) }
        } else {
            words.trailingAnchor.constraint(lessThanOrEqualTo: line.trailingAnchor).isActive = true
        }
        let whole = NSStackView(views: [line] + below)
        whole.orientation = .vertical
        whole.alignment = .leading
        whole.spacing = 8
        whole.edgeInsets = NSEdgeInsets(top: 11, left: 14, bottom: 11, right: 14)
        line.widthAnchor.constraint(equalTo: whole.widthAnchor, constant: -28).isActive = true
        line.heightAnchor.constraint(greaterThanOrEqualToConstant: 22).isActive = true
        for view in below { view.widthAnchor.constraint(lessThanOrEqualTo: whole.widthAnchor, constant: -28).isActive = true }
        return whole
    }

    /// A card: rows on a rounded ground, a hairline between one and the next, under a heading.
    private func card(_ title: String, _ rows: [NSView]) -> NSView {
        let label = NSTextField(labelWithString: title)
        label.font = .systemFont(ofSize: NSFont.systemFontSize, weight: .semibold)
        let ground = SettingsCard()
        var parts: [NSView] = []
        for (index, row) in rows.enumerated() {
            if index > 0 { parts.append(SettingsHairline()) }
            parts.append(row)
        }
        let stack = NSStackView(views: parts)
        stack.orientation = .vertical
        stack.alignment = .leading
        stack.spacing = 0
        stack.translatesAutoresizingMaskIntoConstraints = false
        ground.addSubview(stack)
        NSLayoutConstraint.activate([
            stack.topAnchor.constraint(equalTo: ground.topAnchor), stack.bottomAnchor.constraint(equalTo: ground.bottomAnchor),
            stack.leadingAnchor.constraint(equalTo: ground.leadingAnchor), stack.trailingAnchor.constraint(equalTo: ground.trailingAnchor),
        ])
        for part in parts {
            let inset: CGFloat = part is SettingsHairline ? 14 : 0
            part.leadingAnchor.constraint(equalTo: stack.leadingAnchor, constant: inset).isActive = true
            part.trailingAnchor.constraint(equalTo: stack.trailingAnchor).isActive = true
        }
        let whole = NSStackView(views: [label, ground])
        whole.orientation = .vertical
        whole.alignment = .leading
        whole.spacing = 8
        whole.edgeInsets = NSEdgeInsets(top: 0, left: 0, bottom: 0, right: 0)
        label.leadingAnchor.constraint(equalTo: whole.leadingAnchor, constant: 10).isActive = true
        ground.widthAnchor.constraint(equalTo: whole.widthAnchor).isActive = true
        return whole
    }

    private func page(_ cards: [NSView]) -> NSView {
        let stack = NSStackView(views: cards)
        stack.orientation = .vertical
        stack.alignment = .leading
        stack.spacing = 22
        stack.translatesAutoresizingMaskIntoConstraints = false
        for card in cards { card.widthAnchor.constraint(equalTo: stack.widthAnchor).isActive = true }
        return stack
    }

    private func makePages() -> [Section: NSView] {
        let fieldWidth: CGFloat = 230
        for field in [keyField, addressField, modelField] as [NSView] { field.widthAnchor.constraint(equalToConstant: fieldWidth).isActive = true }
        for popup in [fontPopup, formatPopup] { popup.widthAnchor.constraint(equalToConstant: fieldWidth).isActive = true }
        for note in [keyNote, testNote, fontNote, updatesNote] { Self.style(note: note) }
        testNote.isHidden = testNote.stringValue.isEmpty
        forgetButton.controlSize = .small
        forgetButton.bezelStyle = .inline
        keysPath.font = .monospacedSystemFont(ofSize: NSFont.smallSystemFontSize, weight: .regular)
        keysPath.textColor = .secondaryLabelColor
        keysPath.isSelectable = true
        keysPath.lineBreakMode = .byCharWrapping
        let keyLine = NSStackView(views: [keyNote, forgetButton])
        keyLine.alignment = .firstBaseline
        keyLine.spacing = 10
        keyNote.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        forgetButton.setContentCompressionResistancePriority(.required, for: .horizontal)

        return [
            .general: page([
                card("Sound", [
                    row("Play sounds", note: Self.note("The ticks, the boom and the thump of an undo, in every window."), control: soundSwitch),
                ]),
                card("Updates", [
                    row("Check for updates automatically", note: updatesNote, control: updatesSwitch),
                ]),
            ]),
            .appearance: page([
                card("Text", [
                    row("Font", note: fontNote, control: fontPopup),
                    row("Text size", note: Self.note("In px. View ▸ Larger Text and Smaller Text change it too."), control: textSizePopup),
                ]),
            ]),
            .ai: page([
                card("Service", [
                    row("API key", note: Self.note("Kept in your keychain, and never shown again."), control: keyField, below: [keyLine]),
                    row("Address", note: Self.note("Where the service is. Left empty, the one in grey."), control: addressField),
                    row("Format", note: Self.note("The way the service is spoken to."), control: formatPopup),
                    row("Model", note: Self.note("Typed, or picked from what the service has."), control: modelField),
                ]),
                card("Connection", [
                    row("Test connection", note: Self.note("Tries the key, the address, the format and the model together."), control: testButton, below: [testNote]),
                ]),
            ]),
            .shortcuts: page([
                card("Vim", [
                    row("Vim mode", note: Self.note("Normal, insert and visual modes, with a quiet label under the word count."), control: vimSwitch),
                ]),
                shortcutsEditor,
                card("Your own keys", [
                    row("keybindings.json", note: Self.note("Changes above write straight to this file, and edits you make by hand show up here too."), control: revealButton, below: [keysPath]),
                ]),
            ]),
        ]
    }

    private func makeWindow() -> SettingsWindow {
        pages = makePages()
        let content = SettingsGround()
        content.sidebarWidth = 196
        sidebar.translatesAutoresizingMaskIntoConstraints = false
        heading.font = .systemFont(ofSize: 15, weight: .semibold)
        heading.translatesAutoresizingMaskIntoConstraints = false
        let scroll = scrollView
        scroll.drawsBackground = false
        scroll.hasVerticalScroller = true
        scroll.autohidesScrollers = true
        scroll.translatesAutoresizingMaskIntoConstraints = false
        pageHost.translatesAutoresizingMaskIntoConstraints = false
        scroll.documentView = pageHost
        for view in [sidebar, heading, scroll] as [NSView] { content.addSubview(view) }
        pageBottoms = [:]
        for (name, page) in pages {
            pageHost.addSubview(page)
            let bottom = page.bottomAnchor.constraint(equalTo: pageHost.bottomAnchor, constant: -22)
            pageBottoms[name] = bottom
            NSLayoutConstraint.activate([
                page.topAnchor.constraint(equalTo: pageHost.topAnchor, constant: 6),
                page.leadingAnchor.constraint(equalTo: pageHost.leadingAnchor, constant: 22),
                page.trailingAnchor.constraint(equalTo: pageHost.trailingAnchor, constant: -22),
            ])
        }
        let short = pageHost.heightAnchor.constraint(equalToConstant: 0)
        short.priority = .defaultLow
        NSLayoutConstraint.activate([
            sidebar.topAnchor.constraint(equalTo: content.topAnchor), sidebar.bottomAnchor.constraint(equalTo: content.bottomAnchor),
            sidebar.leadingAnchor.constraint(equalTo: content.leadingAnchor), sidebar.widthAnchor.constraint(equalToConstant: content.sidebarWidth),
            // The heading sits where a title would: level with the window's buttons.
            heading.centerYAnchor.constraint(equalTo: content.topAnchor, constant: 26),
            heading.leadingAnchor.constraint(equalTo: sidebar.trailingAnchor, constant: 32),
            heading.trailingAnchor.constraint(lessThanOrEqualTo: content.trailingAnchor, constant: -22),
            scroll.topAnchor.constraint(equalTo: content.topAnchor, constant: 52), scroll.bottomAnchor.constraint(equalTo: content.bottomAnchor),
            scroll.leadingAnchor.constraint(equalTo: sidebar.trailingAnchor), scroll.trailingAnchor.constraint(equalTo: content.trailingAnchor),
            pageHost.topAnchor.constraint(equalTo: scroll.contentView.topAnchor),
            pageHost.leadingAnchor.constraint(equalTo: scroll.contentView.leadingAnchor),
            pageHost.trailingAnchor.constraint(equalTo: scroll.contentView.trailingAnchor),
            short,
        ])
        let window = SettingsWindow(contentRect: NSRect(x: 0, y: 0, width: 780, height: 520), styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView], backing: .buffered, defer: true)
        window.title = "Settings"
        // The list runs up beside the window's buttons, and the section's name stands for a title.
        window.titleVisibility = .hidden
        window.titlebarAppearsTransparent = true
        window.isReleasedWhenClosed = false
        window.delegate = self
        window.onEscape = { [weak self] in self?.shortcutsEditor.handleEscape() ?? false }
        window.contentView = content
        window.contentMinSize = NSSize(width: 680, height: 400)
        window.setContentSize(NSSize(width: 780, height: 520))
        window.initialFirstResponder = sidebar
        self.window = window
        show(section: section)
        return window
    }
}

// MARK: - The parts of the window

/// The ground of the Settings window: the window's own color, a shade apart behind the
/// list of sections, and a hairline between the two. Drawn, so that it follows the system's
/// light and dark looks, and so that a picture of the window has it.
private final class SettingsGround: NSView {
    var sidebarWidth: CGFloat = 0
    override var isFlipped: Bool { true }

    override func draw(_ dirtyRect: NSRect) {
        NSColor.windowBackgroundColor.setFill()
        bounds.fill()
        SettingsLook.shade(dark: 0.035, light: 0.04).setFill()
        NSRect(x: 0, y: 0, width: sidebarWidth, height: bounds.height).fill(using: .sourceOver)
        NSColor.separatorColor.setFill()
        NSRect(x: sidebarWidth - 1, y: 0, width: 1, height: bounds.height).fill(using: .sourceOver)
    }
}

/// Colors that are one thing in the light look and another in the dark.
private enum SettingsLook {
    static var isDark: Bool { NSAppearance.currentDrawing().bestMatch(from: [.aqua, .darkAqua]) == .darkAqua }

    /// White over a dark ground, black over a light one, as faint as said.
    static func shade(dark: CGFloat, light: CGFloat) -> NSColor {
        isDark ? NSColor(white: 1, alpha: dark) : NSColor(white: 0, alpha: light)
    }
}

/// The rounded ground of a card.
private final class SettingsCard: NSView {
    override func draw(_ dirtyRect: NSRect) {
        let shape = NSBezierPath(roundedRect: bounds.insetBy(dx: 0.5, dy: 0.5), xRadius: 10, yRadius: 10)
        SettingsLook.shade(dark: 0.05, light: 0.028).setFill()
        shape.fill()
        SettingsLook.shade(dark: 0.08, light: 0.08).setStroke()
        shape.lineWidth = 1
        shape.stroke()
    }
}

/// The line between two rows of a card.
private final class SettingsHairline: NSView {
    override var intrinsicContentSize: NSSize { NSSize(width: NSView.noIntrinsicMetric, height: 1) }

    override func draw(_ dirtyRect: NSRect) {
        SettingsLook.shade(dark: 0.08, light: 0.08).setFill()
        bounds.fill(using: .sourceOver)
    }
}

/// A view whose top is where its contents begin, for the scrolling side of the window.
private final class SettingsFlippedView: NSView {
    override var isFlipped: Bool { true }
}

/// The list of sections: for each a small colored tile with its picture, and its name. The
/// chosen one has a quiet ground. A click chooses; so do the up and down arrows when the
/// list has the keyboard (Tab reaches it), and then the chosen row has a ring.
final class SettingsSidebar: NSView {
    var onSelect: ((SettingsWindowController.Section) -> Void)?
    var selected = SettingsWindowController.Section.general {
        didSet {
            needsDisplay = true
            NSAccessibility.post(element: self, notification: .selectedChildrenChanged)
        }
    }

    private let sections = SettingsWindowController.Section.allCases
    private static let top: CGFloat = 52
    private static let pitch: CGFloat = 32
    private static let inset: CGFloat = 10

    override var isFlipped: Bool { true }
    override var acceptsFirstResponder: Bool { true }
    override var canBecomeKeyView: Bool { true }
    override func becomeFirstResponder() -> Bool { needsDisplay = true; return true }
    override func resignFirstResponder() -> Bool { needsDisplay = true; return true }

    private func frame(of index: Int) -> NSRect {
        NSRect(x: Self.inset, y: Self.top + CGFloat(index) * Self.pitch, width: bounds.width - Self.inset * 2, height: Self.pitch - 2)
    }

    override func draw(_ dirtyRect: NSRect) {
        for (index, section) in sections.enumerated() {
            let row = frame(of: index)
            if section == selected {
                SettingsLook.shade(dark: 0.1, light: 0.08).setFill()
                NSBezierPath(roundedRect: row, xRadius: 7, yRadius: 7).fill()
                if window?.firstResponder === self, window?.isKeyWindow == true {
                    NSColor.keyboardFocusIndicatorColor.setStroke()
                    let ring = NSBezierPath(roundedRect: row.insetBy(dx: 1, dy: 1), xRadius: 6, yRadius: 6)
                    ring.lineWidth = 2
                    ring.stroke()
                }
            }
            let tile = NSRect(x: row.minX + 8, y: row.midY - 10, width: 20, height: 20)
            section.tint.setFill()
            NSBezierPath(roundedRect: tile, xRadius: 5.5, yRadius: 5.5).fill()
            let shape = NSImage.SymbolConfiguration(pointSize: 11, weight: .semibold).applying(.init(paletteColors: [.white]))
            if let symbol = NSImage(systemSymbolName: section.symbol, accessibilityDescription: nil)?.withSymbolConfiguration(shape) {
                let size = symbol.size
                symbol.draw(in: NSRect(x: tile.midX - size.width / 2, y: tile.midY - size.height / 2, width: size.width, height: size.height), from: .zero, operation: .sourceOver, fraction: 1, respectFlipped: true, hints: nil)
            }
            let name = NSAttributedString(string: section.title, attributes: [.font: NSFont.systemFont(ofSize: NSFont.systemFontSize), .foregroundColor: NSColor.labelColor])
            name.draw(at: NSPoint(x: tile.maxX + 9, y: row.midY - name.size().height / 2))
        }
    }

    private func choose(_ section: SettingsWindowController.Section) {
        guard section != selected else { return }
        onSelect?(section)
    }

    override func mouseDown(with event: NSEvent) {
        let point = convert(event.locationInWindow, from: nil)
        if let index = sections.indices.first(where: { frame(of: $0).contains(point) }) { choose(sections[index]) }
    }

    override func keyDown(with event: NSEvent) {
        guard let at = sections.firstIndex(of: selected) else { return super.keyDown(with: event) }
        switch event.specialKey {
        case .upArrow?: choose(sections[max(0, at - 1)])
        case .downArrow?: choose(sections[min(sections.count - 1, at + 1)])
        case .home?, .pageUp?: choose(sections[0])
        case .end?, .pageDown?: choose(sections[sections.count - 1])
        default: super.keyDown(with: event)
        }
    }

    // VoiceOver: a list of the sections, one of them chosen.
    override func isAccessibilityElement() -> Bool { true }
    override func accessibilityRole() -> NSAccessibility.Role? { .tabGroup }
    override func accessibilityLabel() -> String? { "Sections" }
    override func accessibilityValue() -> Any? { selected.title }
    override func accessibilityPerformIncrement() -> Bool {
        guard let at = sections.firstIndex(of: selected), at + 1 < sections.count else { return false }
        choose(sections[at + 1])
        return true
    }
    override func accessibilityPerformDecrement() -> Bool {
        guard let at = sections.firstIndex(of: selected), at > 0 else { return false }
        choose(sections[at - 1])
        return true
    }
}

// MARK: - Any font on this Mac

/// "Other…": every font on this Mac, by family, with a field that narrows the list as it is
/// typed in. Each is shown with a few words in its own letters. Return or a double click
/// chooses, Escape does not.
final class FontChooser: NSObject, NSTableViewDataSource, NSTableViewDelegate, NSSearchFieldDelegate {
    var onChoose: ((String) -> Void)?
    var onClose: (() -> Void)?

    let searchField = NSSearchField()
    let table = NSTableView()
    let chooseButton = NSButton(title: "Choose", target: nil, action: nil)
    let cancelButton = NSButton(title: "Cancel", target: nil, action: nil)
    private let none = NSTextField(labelWithString: "No font by that name.")
    private var all: [String] = []
    /// The fonts the list is showing: those with what was typed in their names.
    private(set) var listed: [String] = []
    /// What was in the field when the list was last made.
    private var searchedFor = ""

    private(set) lazy var window: NSWindow = makeWindow()

    override init() {
        super.init()
        searchField.placeholderString = "Search the fonts on this Mac"
        searchField.sendsSearchStringImmediately = true
        searchField.target = self
        searchField.action = #selector(search(_:))
        searchField.delegate = self
        chooseButton.target = self
        chooseButton.action = #selector(choose(_:))
        chooseButton.keyEquivalent = "\r"
        cancelButton.target = self
        cancelButton.action = #selector(cancel(_:))
        cancelButton.keyEquivalent = "\u{1b}"
        let column = NSTableColumn(identifier: NSUserInterfaceItemIdentifier("font"))
        column.resizingMask = .autoresizingMask
        table.addTableColumn(column)
        table.headerView = nil
        table.rowHeight = 28
        table.style = .inset
        table.allowsEmptySelection = true
        table.dataSource = self
        table.delegate = self
        table.target = self
        table.doubleAction = #selector(choose(_:))
        table.setAccessibilityLabel("Fonts")
    }

    /// Starts afresh with `fonts`, nothing typed, and `chosen` picked out if it is among them.
    func start(with fonts: [String], chosen: String) {
        all = fonts
        searchField.stringValue = ""
        show()
        if let row = listed.firstIndex(where: { $0.caseInsensitiveCompare(chosen) == .orderedSame }) {
            table.selectRowIndexes([row], byExtendingSelection: false)
            table.scrollRowToVisible(row)
        }
        window.makeFirstResponder(searchField)
    }

    private func show() {
        searchedFor = searchField.stringValue
        let typed = searchField.stringValue.trimmingCharacters(in: .whitespaces)
        listed = typed.isEmpty ? all : all.filter { $0.range(of: typed, options: [.caseInsensitive, .diacriticInsensitive]) != nil }
        table.reloadData()
        // What was typed may leave one font: Return then takes it.
        if !typed.isEmpty, !listed.isEmpty { table.selectRowIndexes([0], byExtendingSelection: false) }
        none.isHidden = !listed.isEmpty
        chooseButton.isEnabled = table.selectedRow >= 0
    }

    @objc func search(_ sender: Any?) {
        show()
    }

    @objc func choose(_ sender: Any?) {
        let row = table.selectedRow
        guard listed.indices.contains(row) else { return }
        onChoose?(listed[row])
    }

    @objc func cancel(_ sender: Any?) {
        onClose?()
    }

    func numberOfRows(in tableView: NSTableView) -> Int { listed.count }

    func tableView(_ tableView: NSTableView, viewFor tableColumn: NSTableColumn?, row: Int) -> NSView? {
        let name = listed[row]
        let label = NSTextField(labelWithString: name)
        label.lineBreakMode = .byTruncatingTail
        let sample = NSTextField(labelWithString: "Write on")
        sample.font = SettingsWindowController.sample(name, size: 14)
        sample.textColor = .secondaryLabelColor
        sample.alignment = .right
        sample.lineBreakMode = .byClipping
        sample.setAccessibilityElement(false)
        let cell = NSTableCellView()
        cell.textField = label
        for view in [label, sample] {
            view.translatesAutoresizingMaskIntoConstraints = false
            cell.addSubview(view)
            view.centerYAnchor.constraint(equalTo: cell.centerYAnchor).isActive = true
        }
        label.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        NSLayoutConstraint.activate([
            label.leadingAnchor.constraint(equalTo: cell.leadingAnchor, constant: 2),
            sample.leadingAnchor.constraint(greaterThanOrEqualTo: label.trailingAnchor, constant: 12),
            sample.trailingAnchor.constraint(equalTo: cell.trailingAnchor, constant: -2),
            sample.widthAnchor.constraint(lessThanOrEqualToConstant: 150),
        ])
        return cell
    }

    func tableViewSelectionDidChange(_ notification: Notification) {
        chooseButton.isEnabled = table.selectedRow >= 0
    }

    /// The arrows go through the list while the keyboard is still in the field, and Return
    /// takes the font that is picked out. (The field would keep Return for itself, as a
    /// search, and the Choose button would never hear of it.)
    func control(_ control: NSControl, textView: NSTextView, doCommandBy selector: Selector) -> Bool {
        let step: Int
        switch selector {
        case #selector(NSResponder.insertNewline(_:)):
            // What was typed last may not have been looked for yet.
            if searchedFor != searchField.stringValue { show() }
            guard table.selectedRow >= 0 else { return false }
            choose(nil)
            return true
        case #selector(NSResponder.moveDown(_:)): step = 1
        case #selector(NSResponder.moveUp(_:)): step = -1
        default: return false
        }
        guard !listed.isEmpty else { return true }
        let row = min(listed.count - 1, max(0, table.selectedRow + step))
        table.selectRowIndexes([row], byExtendingSelection: false)
        table.scrollRowToVisible(row)
        return true
    }

    /// The chooser as a picture, without its being shown.
    func picture(dark: Bool? = nil) -> Data? {
        guard let view = window.contentView else { return nil }
        let look = window.appearance
        if let dark { window.appearance = NSAppearance(named: dark ? .darkAqua : .aqua) }
        defer { window.appearance = look }
        view.layoutSubtreeIfNeeded()
        guard let bitmap = view.bitmapImageRepForCachingDisplay(in: view.bounds) else { return nil }
        NSGraphicsContext.saveGraphicsState()
        NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: bitmap)
        view.effectiveAppearance.performAsCurrentDrawingAppearance {
            NSColor.windowBackgroundColor.setFill()
            view.bounds.fill()
        }
        NSGraphicsContext.restoreGraphicsState()
        view.cacheDisplay(in: view.bounds, to: bitmap)
        return bitmap.representation(using: .png, properties: [:])
    }

    private func makeWindow() -> NSWindow {
        let title = NSTextField(labelWithString: "Choose a font")
        title.font = .systemFont(ofSize: NSFont.systemFontSize, weight: .semibold)
        let scroll = NSScrollView()
        scroll.documentView = table
        scroll.hasVerticalScroller = true
        scroll.borderType = .lineBorder
        none.textColor = .secondaryLabelColor
        none.isHidden = true
        let buttons = NSStackView(views: [cancelButton, chooseButton])
        buttons.spacing = 10
        let content = NSView()
        for view in [title, searchField, scroll, none, buttons] as [NSView] {
            view.translatesAutoresizingMaskIntoConstraints = false
            content.addSubview(view)
        }
        NSLayoutConstraint.activate([
            title.topAnchor.constraint(equalTo: content.topAnchor, constant: 18),
            title.leadingAnchor.constraint(equalTo: content.leadingAnchor, constant: 20),
            searchField.topAnchor.constraint(equalTo: title.bottomAnchor, constant: 12),
            searchField.leadingAnchor.constraint(equalTo: content.leadingAnchor, constant: 20),
            searchField.trailingAnchor.constraint(equalTo: content.trailingAnchor, constant: -20),
            scroll.topAnchor.constraint(equalTo: searchField.bottomAnchor, constant: 10),
            scroll.leadingAnchor.constraint(equalTo: searchField.leadingAnchor), scroll.trailingAnchor.constraint(equalTo: searchField.trailingAnchor),
            scroll.heightAnchor.constraint(equalToConstant: 300),
            none.centerXAnchor.constraint(equalTo: scroll.centerXAnchor), none.centerYAnchor.constraint(equalTo: scroll.centerYAnchor),
            buttons.topAnchor.constraint(equalTo: scroll.bottomAnchor, constant: 14),
            buttons.trailingAnchor.constraint(equalTo: searchField.trailingAnchor),
            buttons.bottomAnchor.constraint(equalTo: content.bottomAnchor, constant: -18),
            content.widthAnchor.constraint(equalToConstant: 440),
        ])
        let window = NSPanel(contentRect: .zero, styleMask: [.titled], backing: .buffered, defer: true)
        window.isReleasedWhenClosed = false
        window.contentView = content
        window.setContentSize(content.fittingSize)
        window.initialFirstResponder = searchField
        return window
    }
}
