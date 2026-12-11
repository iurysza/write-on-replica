import AppKit

/// The Settings window (design spec 7.1): a list of sections on the left and, on the right,
/// the settings of the one that is chosen, in cards. General has the sounds and whether the
/// app checks for updates by itself (6.14); Appearance has the theme (light, dark or as the
/// system is, and which colors each of the two is in), the font and the size of the text,
/// and whether the window is translucent; AI has the key for the service, its address, the way it is spoken to, the model to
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
    /// The width of the writing column was chosen here: open windows are to follow.
    var onTextWidth: ((AppSettings.TextWidth) -> Void)?
    /// The UI chrome font size was chosen here: open windows are to follow.
    var onUISize: ((AppSettings.UISize) -> Void)?
    var onScanStrength: ((AppSettings.ScanStrength) -> Void)?
    var onScanSpeed: ((AppSettings.ScanSpeed) -> Void)?
    var onScanStyle: ((AppSettings.ScanStyle) -> Void)?
    /// Vim wrapped-line navigation was turned on or off: open windows are to follow.
    var onVimVisualLines: ((Bool) -> Void)?
    /// The font of the text was chosen here: open windows are to follow.
    var onFont: ((String) -> Void)?
    /// The mode, a theme or the window's translucency was chosen here: open windows are to follow.
    var onLook: (() -> Void)?
    /// Whether the system is in its dark look, for "Match system".
    var systemIsDark: () -> Bool = { true }
    /// The themes there are to choose from.
    var themes: [Theme] = [] {
        didSet { showThemes() }
    }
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
    let forgetButton = NSButton(title: "Remove Key", target: nil, action: nil)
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
    /// The width of the writing column.
    let textWidthPopup = NSPopUpButton()
    /// Small, Default or Large UI chrome font size.
    let uiSizeControl = NSSegmentedControl(labels: AppSettings.UISize.allCases.map(\.title), trackingMode: .selectOne, target: nil, action: nil)
    /// Light, Dark or Match system.
    let themeModeControl = NSSegmentedControl(labels: ThemeMode.allCases.map(\.title), trackingMode: .selectOne, target: nil, action: nil)
    let scanStrengthControl = NSSegmentedControl(labels: AppSettings.ScanStrength.allCases.map(\.title), trackingMode: .selectOne, target: nil, action: nil)
    let scanSpeedControl = NSSegmentedControl(labels: AppSettings.ScanSpeed.allCases.map(\.title), trackingMode: .selectOne, target: nil, action: nil)
    let scanStyleControl = NSSegmentedControl(labels: AppSettings.ScanStyle.allCases.map(\.title), trackingMode: .selectOne, target: nil, action: nil)
    /// Which of the two lists of themes the grid shows: the light ones or the dark ones.
    let themeListControl = NSSegmentedControl(labels: ["Light", "Dark"], trackingMode: .selectOne, target: nil, action: nil)
    let themeGrid = ThemeGrid()
    let themeNote = NSTextField(wrappingLabelWithString: "")
    /// Whether the window lets what is behind it show through, and how strongly.
    let translucentSwitch = NSSwitch()
    let strengthSlider = NSSlider(value: Double(AppSettings.usualTranslucency), minValue: 0, maxValue: 100, target: nil, action: nil)
    /// The list the grid is showing. It starts on the one the app is in.
    private(set) var listed: Theme.Kind?
    let soundSwitch = NSSwitch()
    let vimSwitch = NSSwitch()
    let vimVisualLinesSwitch = NSSwitch()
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
        keyField.placeholderString = "Paste API key"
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
            textSizePopup.addItem(withTitle: size == AppSettings.usualTextSize ? "\(size) (Default)" : "\(size)")
            textSizePopup.lastItem?.tag = size
        }
        for width in AppSettings.TextWidth.allCases {
            textWidthPopup.addItem(withTitle: width.title)
            textWidthPopup.lastItem?.representedObject = width.rawValue
        }
        for (control, action) in [
            (textSizePopup as NSControl, #selector(saveTextSize(_:))), (textWidthPopup, #selector(saveTextWidth(_:))), (uiSizeControl, #selector(saveUISize(_:))), (fontPopup, #selector(saveFont(_:))),
            (keyField as NSControl, #selector(saveKey(_:))), (forgetButton, #selector(forgetKey(_:))),
            (addressField, #selector(saveAddress(_:))), (formatPopup, #selector(saveFormat(_:))), (modelField, #selector(saveModel(_:))),
            (testButton, #selector(test(_:))), (soundSwitch, #selector(saveSound(_:))), (vimSwitch, #selector(saveVim(_:))), (vimVisualLinesSwitch, #selector(saveVimVisualLines(_:))), (updatesSwitch, #selector(saveUpdates(_:))),
            (revealButton, #selector(revealKeys(_:))),
            (themeModeControl, #selector(saveThemeMode(_:))), (themeListControl, #selector(saveThemeList(_:))),
            (scanStrengthControl, #selector(saveScanStrength(_:))), (scanSpeedControl, #selector(saveScanSpeed(_:))), (scanStyleControl, #selector(saveScanStyle(_:))),
            (translucentSwitch, #selector(saveTranslucent(_:))), (strengthSlider, #selector(saveStrength(_:))),
        ] {
            control.target = self
            control.action = action
        }
        for field in [keyField, addressField, modelField] { field.delegate = self }
        fontChooser.onChoose = { [weak self] name in self?.choose(font: name) }
        fontChooser.onClose = { [weak self] in self?.endChoosing() }
        sidebar.onSelect = { [weak self] section in self?.show(section: section) }
        themeGrid.onChoose = { [weak self] theme in self?.choose(theme: theme) }
        strengthSlider.isContinuous = true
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

    private(set) var closeRequests = 0

    func closeFromEscape() {
        closeRequests += 1
        window?.performClose(nil)
    }

    func windowWillClose(_ notification: Notification) {
        shortcutsEditor.stopRecording()
        shortcutsEditor.disarmByKey()
    }

    /// The window's contents as a picture, without the window being shown: how a scripted
    /// run gets to look at the layout. `dark` says which of the system's two looks to draw
    /// it in (left out, the one in force), and `size` how large the window is to be.
    func picture(dark: Bool? = nil, size: NSSize? = nil) -> Data? {
        let window = window ?? makeWindow()
        self.window = window
        guard let view = window.contentView else { return nil }
        let was = view.frame.size
        // In the theme chosen for the dark look or the light one, whichever the app is in.
        if let dark { wear(settings.theme(dark ? .dark : .light, among: themes)) }
        if let size { window.setContentSize(NSSize(width: max(size.width, window.contentMinSize.width), height: max(size.height, window.contentMinSize.height))) }
        defer {
            if dark != nil { wear(inForce) }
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
        if section == .appearance { found += themeGrid.clipped() }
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
        showVimVisualLines()
        showTextSize()
        showTextWidth()
        showUISize()
        showScanStrength()
        showScanSpeed()
        showScanStyle()
        showFont()
        showThemes()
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
        do {
            try credentials.save(typed)
        } catch {
            // The key saved before stays; the one typed stays in the field to try again (B9).
            lookups += 1
            keyNote.stringValue = "Could not save key to Keychain: \(error.localizedDescription)"
            return
        }
        // Saved, and not left on show.
        keyField.stringValue = ""
        showKey()
        showModels()
    }

    @objc func forgetKey(_ sender: Any?) {
        do {
            try credentials.save(nil)
        } catch {
            lookups += 1
            keyNote.stringValue = "Could not remove key from Keychain: \(error.localizedDescription)"
            return
        }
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

    @objc func saveVimVisualLines(_ sender: Any?) {
        let on = vimVisualLinesSwitch.state == .on
        settings.vimVisualLines = on
        onVimVisualLines?(on)
    }

    /// Shows whether Vim mode is on. It can be changed from a document window too.
    func showVim() {
        vimSwitch.state = (settings.interface["vim"] as? Bool ?? false) ? .on : .off
    }

    /// Shows whether sounds play. It can be changed from a document window too.
    func showSound() {
        soundSwitch.state = (settings.interface["sound"] as? Bool ?? true) ? .on : .off
    }

    /// Shows whether Vim moves by wrapped visual lines.
    func showVimVisualLines() {
        vimVisualLinesSwitch.state = settings.vimVisualLines ? .on : .off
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

    @objc func saveTextWidth(_ sender: Any?) {
        guard let raw = textWidthPopup.selectedItem?.representedObject as? String,
              let width = AppSettings.TextWidth(rawValue: raw),
              width != settings.textWidth
        else { return }
        settings.textWidth = width
        onTextWidth?(width)
    }

    /// Shows the width the writing column has now.
    func showTextWidth() {
        textWidthPopup.selectItem(at: textWidthPopup.indexOfItem(withRepresentedObject: settings.textWidth.rawValue))
    }

    @objc private func saveUISize(_ sender: NSSegmentedControl) {
        let sizes = AppSettings.UISize.allCases
        guard sizes.indices.contains(uiSizeControl.selectedSegment) else { return }
        let size = sizes[uiSizeControl.selectedSegment]
        guard size != settings.uiSize else { return }
        settings.uiSize = size
        onUISize?(size)
    }

    /// Shows the UI font size preset now in force.
    func showUISize() {
        uiSizeControl.selectedSegment = AppSettings.UISize.allCases.firstIndex(of: settings.uiSize) ?? 1
    }

    @objc private func saveScanStrength(_ sender: NSSegmentedControl) {
        let levels = AppSettings.ScanStrength.allCases
        guard levels.indices.contains(scanStrengthControl.selectedSegment) else { return }
        let strength = levels[scanStrengthControl.selectedSegment]
        guard strength != settings.scanStrength else { return }
        settings.scanStrength = strength
        onScanStrength?(strength)
    }

    /// Shows the Lab scan beam strength preset now in force.
    func showScanStrength() {
        scanStrengthControl.selectedSegment = AppSettings.ScanStrength.allCases.firstIndex(of: settings.scanStrength) ?? 1
    }

    @objc private func saveScanSpeed(_ sender: NSSegmentedControl) {
        let speeds = AppSettings.ScanSpeed.allCases
        guard speeds.indices.contains(scanSpeedControl.selectedSegment) else { return }
        let speed = speeds[scanSpeedControl.selectedSegment]
        guard speed != settings.scanSpeed else { return }
        settings.scanSpeed = speed
        onScanSpeed?(speed)
    }

    /// Shows the Lab scan beam speed preset now in force.
    func showScanSpeed() {
        scanSpeedControl.selectedSegment = AppSettings.ScanSpeed.allCases.firstIndex(of: settings.scanSpeed) ?? 1
    }

    @objc private func saveScanStyle(_ sender: NSSegmentedControl) {
        let styles = AppSettings.ScanStyle.allCases
        guard styles.indices.contains(scanStyleControl.selectedSegment) else { return }
        let style = styles[scanStyleControl.selectedSegment]
        guard style != settings.scanStyle else { return }
        settings.scanStyle = style
        onScanStyle?(style)
    }

    /// Shows the Lab scan beam shader style now in force.
    func showScanStyle() {
        scanStyleControl.selectedSegment = AppSettings.ScanStyle.allCases.firstIndex(of: settings.scanStyle) ?? 0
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
            ? "Applies to the document, Overflow, and Source view."
            : "\(chosen) is not installed on this Mac. Using \(AppSettings.usualFont) until it returns."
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

    // MARK: The theme

    /// The theme the app is in.
    private var inForce: Theme { settings.theme(settings.kind(systemIsDark: systemIsDark()), among: themes) }

    /// Draws the window in `theme`: its ground and cards in the theme's colors, and the
    /// system's controls in the theme's light or dark.
    private func wear(_ theme: Theme) {
        SettingsLook.theme = theme
        let appearance = NSAppearance(named: theme.kind == .dark ? .darkAqua : .aqua)
        window?.appearance = appearance
        fontChooser.window.appearance = appearance
        window?.contentView?.needsDisplay = true
        func redraw(_ view: NSView) {
            view.needsDisplay = true
            view.subviews.forEach(redraw)
        }
        window?.contentView.map(redraw)
    }

    /// Shows the mode, the two themes that are chosen and the window's translucency.
    func showThemes() {
        let mode = settings.themeMode
        themeModeControl.selectedSegment = ThemeMode.allCases.firstIndex(of: mode) ?? 1
        let now = settings.kind(systemIsDark: systemIsDark())
        let list = listed ?? now
        themeListControl.selectedSegment = list == .light ? 0 : 1
        themeGrid.themes = themes.filter { $0.kind == list }
        themeGrid.chosen = settings.theme(list, among: themes).id
        let light = settings.theme(.light, among: themes).name, dark = settings.theme(.dark, among: themes).name
        // A theme that is kept but whose file is gone, or is no longer a theme: said, not passed over.
        let gone = [(Theme.Kind.light, settings.themeLight), (.dark, settings.themeDark)]
            .filter { kind, id in !themes.contains { $0.id == id && $0.kind == kind } }.map { $0.1 }
        let missing = gone.isEmpty ? "" : " \(gone.joined(separator: " and ")) cannot be read, so the app’s own \(gone.count == 1 ? "is" : "are") used."
        themeNote.stringValue = "Light: \(light) · Dark: \(dark). \(now == .dark ? "Dark" : "Light") is on screen now.\(missing)"
        translucentSwitch.state = settings.translucent ? .on : .off
        strengthSlider.integerValue = settings.translucency
        strengthSlider.isEnabled = settings.translucent
        wear(inForce)
    }

    @objc func saveThemeMode(_ sender: Any?) {
        let modes = ThemeMode.allCases
        guard modes.indices.contains(themeModeControl.selectedSegment) else { return }
        settings.themeMode = modes[themeModeControl.selectedSegment]
        // The list follows to the look the app is now in.
        listed = nil
        showThemes()
        onLook?()
    }

    @objc func saveThemeList(_ sender: Any?) {
        listed = themeListControl.selectedSegment == 0 ? .light : .dark
        showThemes()
    }

    /// A theme was picked in the grid: it is the one for the look its list is of.
    private func choose(theme: Theme) {
        if theme.kind == .dark { settings.themeDark = theme.id } else { settings.themeLight = theme.id }
        showThemes()
        onLook?()
    }

    @objc func saveTranslucent(_ sender: Any?) {
        settings.translucent = translucentSwitch.state == .on
        showThemes()
        onLook?()
    }

    @objc func saveStrength(_ sender: Any?) {
        settings.translucency = strengthSlider.integerValue
        onLook?()
    }

    /// The controls of the section on show that are in the window's round of Tab, in turn,
    /// by what each is. (Which of them Tab stops at is the Mac's to say: with "Keyboard
    /// navigation" off in System Settings it passes over buttons and switches everywhere.)
    func keyReachable() -> [String] {
        let window = window ?? makeWindow()
        guard let page = pages[section] else { return [] }
        window.contentView?.layoutSubtreeIfNeeded()
        window.recalculateKeyViewLoop()
        var found: [String] = [], seen = Set<ObjectIdentifier>()
        var view: NSView? = window.initialFirstResponder ?? window.contentView
        while let next = view?.nextKeyView, seen.insert(ObjectIdentifier(next)).inserted {
            if next.isDescendant(of: page), !next.isHiddenOrHasHiddenAncestor, next.acceptsFirstResponder {
                found.append(next.accessibilityLabel() ?? String(describing: type(of: next)))
            }
            view = next
        }
        return found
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
            ?? "Checks GitHub once a day on launch. Never installs without asking."
    }

    @objc func test(_ sender: Any?) {
        // Whatever is in the fields is what gets tried, as if Return had been pressed in each.
        saveKey(nil)
        saveAddress(nil)
        saveFormat(nil)
        saveModel(nil)
        testButton.isEnabled = false
        say("Testing…")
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
        if section == .shortcuts && next != .shortcuts {
            shortcutsEditor.stopRecording()
            shortcutsEditor.disarmByKey()
        }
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
            if window?.isVisible == true, !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion, let page = pages[next] {
                page.alphaValue = 0
                NSAnimationContext.runAnimationGroup { context in
                    context.duration = 0.12
                    context.timingFunction = CAMediaTimingFunction(controlPoints: 0.23, 1, 0.32, 1)
                    page.animator().alphaValue = 1
                }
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
        strengthSlider.widthAnchor.constraint(equalToConstant: fieldWidth).isActive = true
        for note in [keyNote, testNote, fontNote, updatesNote, themeNote] { Self.style(note: note) }
        let colors = row("Colors", note: themeNote, control: themeListControl, below: [themeGrid])
        themeGrid.widthAnchor.constraint(equalTo: colors.widthAnchor, constant: -28).isActive = true
        themeGrid.setAccessibilityLabel("Colors")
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
                    row("Play sounds", note: Self.note("Sound effects for cycling alternatives, undo, and other actions."), control: soundSwitch),
                ]),
                card("Updates", [
                    row("Check for updates automatically", note: updatesNote, control: updatesSwitch),
                ]),
            ]),
            .appearance: page([
                card("Theme", [
                    row("Theme", note: Self.note("Choose Light, Dark, or follow macOS."), control: themeModeControl),
                    colors,
                ]),
                card("Window", [
                    row("Translucent background", note: Self.note("Show blurred content behind the window."), control: translucentSwitch),
                    row("Strength", note: Self.note("Controls transparency while keeping text readable."), control: strengthSlider),
                ]),
                card("Interface", [
                    row("UI font size", note: Self.note("Scales cards, menus, sidebars, and tooltips. Leaves editor text unchanged."), control: uiSizeControl),
                ]),
                card("Text", [
                    row("Font", note: fontNote, control: fontPopup),
                    row("Text size", note: Self.note("Document font size in pixels. Also in View ▸ Larger/Smaller Text."), control: textSizePopup),
                    row("Text width", note: Self.note("Maximum writing column width. Adapts to narrower windows."), control: textWidthPopup),
                ]),
                card("The Lab", [
                    row("Scan style", note: Self.note("Visual effect for the Lab reading beam."), control: scanStyleControl),
                    row("Scan glow", note: Self.note("Brightness of the reading beam highlight."), control: scanStrengthControl),
                    row("Scan speed", note: Self.note("How fast the reading beam sweeps across text."), control: scanSpeedControl),
                ]),
            ]),
            .ai: page([
                card("Service", [
                    row("API key", note: Self.note("Stored in your keychain and never displayed again."), control: keyField, below: [keyLine]),
                    row("Address", note: Self.note("API base URL. Leave blank for the default."), control: addressField),
                    row("Format", note: Self.note("API protocol for requests."), control: formatPopup),
                    row("Model", note: Self.note("Type a model ID or pick one from the service."), control: modelField),
                ]),
                card("Connection", [
                    row("Test connection", note: Self.note("Verify the API key, address, format, and model."), control: testButton, below: [testNote]),
                ]),
            ]),
            .shortcuts: page([
                card("Vim", [
                    row("Vim mode", note: Self.note("Modal editing with Normal, Insert, and Visual modes."), control: vimSwitch),
                    row("Move by wrapped lines", note: Self.note("Move with j and k by visual line instead of paragraph."), control: vimVisualLinesSwitch),
                ]),
                shortcutsEditor,
                card("Configuration", [
                    row("keybindings.json", note: Self.note("Edits above save here automatically. Manual edits reload live."), control: revealButton, below: [keysPath]),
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
        window.onFind = { [weak self, weak window] in
            guard let self, let window, self.section == .shortcuts, window.attachedSheet == nil else { return false }
            return self.shortcutsEditor.focusSearchField()
        }
        window.onEscape = { [weak self, weak window] in
            guard let self, let window else { return false }
            if window.attachedSheet != nil { return false }
            if self.section == .shortcuts, self.shortcutsEditor.handleEscape() { return true }
            self.closeFromEscape()
            return true
        }
        window.onResignKey = { [weak self] in
            self?.shortcutsEditor.disarmByKey()
        }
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
        SettingsLook.ground.setFill()
        bounds.fill()
        SettingsLook.sidebar.setFill()
        NSRect(x: 0, y: 0, width: sidebarWidth, height: bounds.height).fill(using: .sourceOver)
        SettingsLook.edge.setFill()
        NSRect(x: sidebarWidth - 1, y: 0, width: 1, height: bounds.height).fill(using: .sourceOver)
    }
}

/// The colors of the Settings window, by name. Each is the ground of the theme in force
/// with so much of its text mixed in, so the window is in whatever theme the app is in.
/// The words and the controls are the system's, in the theme's light or dark.
enum SettingsLook {
    /// The theme the window is drawn in (`SettingsWindowController.wear`).
    static var theme = Theme.usual

    private static func ground(with amount: Double) -> NSColor { theme.ground.mixed(with: theme.text, amount).color() }

    static var ground: NSColor { ground(with: 0) }
    /// Behind the list of sections.
    static var sidebar: NSColor { ground(with: 0.035) }
    /// A card, and a theme in the grid.
    static var card: NSColor { ground(with: 0.05) }
    /// Round a card, between its rows, and between the list and the settings.
    static var edge: NSColor { ground(with: 0.12) }
    /// The chosen section, the chosen theme, and a shortcut pill.
    static var chosen: NSColor { ground(with: 0.11) }
    /// Round a shortcut pill on a card.
    static var pillEdge: NSColor { ground(with: 0.18) }
    /// Round each dot of a theme, so one the color of the card still shows.
    static var dotEdge: NSColor { ground(with: 0.3) }
}

/// The rounded ground of a card.
private final class SettingsCard: NSView {
    override func draw(_ dirtyRect: NSRect) {
        let shape = NSBezierPath(roundedRect: bounds.insetBy(dx: 0.5, dy: 0.5), xRadius: 10, yRadius: 10)
        SettingsLook.card.setFill()
        shape.fill()
        SettingsLook.edge.setStroke()
        shape.lineWidth = 1
        shape.stroke()
    }
}

/// The line between two rows of a card.
private final class SettingsHairline: NSView {
    override var intrinsicContentSize: NSSize { NSSize(width: NSView.noIntrinsicMetric, height: 1) }

    override func draw(_ dirtyRect: NSRect) {
        SettingsLook.edge.setFill()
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
                SettingsLook.chosen.setFill()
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

// MARK: - The themes

/// The themes of one kind, two to a row: for each its colors as dots, and its name. The
/// chosen one has an edge and a tick. A click chooses; so do the arrows when the grid has
/// the keyboard (Tab reaches it), and then the chosen one has a ring.
final class ThemeGrid: NSView {
    var onChoose: ((Theme) -> Void)?
    var themes: [Theme] = [] {
        didSet {
            guard themes != oldValue else { return }
            invalidateIntrinsicContentSize()
            needsDisplay = true
        }
    }
    /// The file name of the chosen theme.
    var chosen = "" {
        didSet {
            needsDisplay = true
            if chosen != oldValue { NSAccessibility.post(element: self, notification: .valueChanged) }
        }
    }

    private static let columns = 2
    private static let height: CGFloat = 40
    private static let gap: CGFloat = 8
    private static let nameFont = NSFont.systemFont(ofSize: NSFont.systemFontSize)

    override var isFlipped: Bool { true }
    override var acceptsFirstResponder: Bool { true }
    override var canBecomeKeyView: Bool { true }
    override func becomeFirstResponder() -> Bool { needsDisplay = true; return true }
    override func resignFirstResponder() -> Bool { needsDisplay = true; return true }

    private var rows: Int { (themes.count + Self.columns - 1) / Self.columns }
    override var intrinsicContentSize: NSSize {
        NSSize(width: NSView.noIntrinsicMetric, height: CGFloat(rows) * Self.height + CGFloat(max(0, rows - 1)) * Self.gap)
    }

    func frame(of index: Int) -> NSRect {
        let width = (bounds.width - Self.gap * CGFloat(Self.columns - 1)) / CGFloat(Self.columns)
        return NSRect(
            x: CGFloat(index % Self.columns) * (width + Self.gap), y: CGFloat(index / Self.columns) * (Self.height + Self.gap),
            width: width, height: Self.height
        )
    }

    /// Where a theme's name is written, in its tile: after the dots, short of the tick.
    private func nameRoom(in tile: NSRect) -> NSRect {
        NSRect(x: tile.minX + 66, y: tile.minY, width: tile.width - 66 - 30, height: tile.height)
    }

    /// The names that do not fit: none, in a layout that is sound.
    func clipped() -> [String] {
        layoutSubtreeIfNeeded()
        return themes.enumerated().compactMap { index, theme in
            let wide = (theme.name as NSString).size(withAttributes: [.font: Self.nameFont]).width
            return wide > nameRoom(in: frame(of: index)).width + 0.5 ? theme.name : nil
        }
    }

    override func draw(_ dirtyRect: NSRect) {
        for (index, theme) in themes.enumerated() {
            let tile = frame(of: index).insetBy(dx: 0.5, dy: 0.5)
            let shape = NSBezierPath(roundedRect: tile, xRadius: 8, yRadius: 8)
            let isChosen = theme.id == chosen
            (isChosen ? SettingsLook.chosen : SettingsLook.card).setFill()
            shape.fill()
            (isChosen ? NSColor.controlAccentColor : SettingsLook.edge).setStroke()
            shape.lineWidth = 1
            shape.stroke()
            if isChosen, window?.firstResponder === self, window?.isKeyWindow == true {
                NSColor.keyboardFocusIndicatorColor.setStroke()
                let ring = NSBezierPath(roundedRect: tile.insetBy(dx: 1.5, dy: 1.5), xRadius: 7, yRadius: 7)
                ring.lineWidth = 2
                ring.stroke()
            }
            // Its ground, and on it what is written and drawn: one dot each, the next over the edge of the last.
            for (place, color) in ([theme.ground] + theme.dots).enumerated() {
                let dot = NSBezierPath(ovalIn: NSRect(x: tile.minX + 12 + CGFloat(place) * 9, y: tile.midY - 7, width: 14, height: 14))
                color.color().setFill()
                dot.fill()
                SettingsLook.dotEdge.setStroke()
                dot.lineWidth = 1
                dot.stroke()
            }
            let style = NSMutableParagraphStyle()
            style.lineBreakMode = .byTruncatingTail
            let name = NSAttributedString(string: theme.name, attributes: [
                .font: isChosen ? NSFont.systemFont(ofSize: NSFont.systemFontSize, weight: .medium) : Self.nameFont,
                .foregroundColor: NSColor.labelColor, .paragraphStyle: style,
            ])
            let room = nameRoom(in: tile)
            let high = name.size().height
            name.draw(in: NSRect(x: room.minX, y: room.midY - high / 2, width: room.width, height: high))
            if isChosen {
                let shape = NSImage.SymbolConfiguration(pointSize: 11, weight: .semibold).applying(.init(paletteColors: [.labelColor]))
                if let tick = NSImage(systemSymbolName: "checkmark", accessibilityDescription: nil)?.withSymbolConfiguration(shape) {
                    let size = tick.size
                    tick.draw(in: NSRect(x: tile.maxX - 12 - size.width, y: tile.midY - size.height / 2, width: size.width, height: size.height), from: .zero, operation: .sourceOver, fraction: 1, respectFlipped: true, hints: nil)
                }
            }
        }
    }

    private func choose(_ index: Int) {
        guard themes.indices.contains(index), themes[index].id != chosen else { return }
        onChoose?(themes[index])
    }

    override func mouseDown(with event: NSEvent) {
        window?.makeFirstResponder(self)
        let point = convert(event.locationInWindow, from: nil)
        if let index = themes.indices.first(where: { frame(of: $0).contains(point) }) { choose(index) }
    }

    override func keyDown(with event: NSEvent) {
        guard let at = themes.firstIndex(where: { $0.id == chosen }) else { return super.keyDown(with: event) }
        switch event.specialKey {
        case .leftArrow?: choose(at - 1)
        case .rightArrow?: choose(at + 1)
        case .upArrow?: choose(at - Self.columns)
        case .downArrow?: choose(min(themes.count - 1, at + Self.columns))
        case .home?, .pageUp?: choose(0)
        case .end?, .pageDown?: choose(themes.count - 1)
        default: super.keyDown(with: event)
        }
    }

    // VoiceOver: a list of the themes, one of them chosen.
    override func isAccessibilityElement() -> Bool { true }
    override func accessibilityRole() -> NSAccessibility.Role? { .radioGroup }
    override func accessibilityValue() -> Any? { themes.first { $0.id == chosen }?.name }
    override func accessibilityPerformIncrement() -> Bool {
        guard let at = themes.firstIndex(where: { $0.id == chosen }), at + 1 < themes.count else { return false }
        choose(at + 1)
        return true
    }
    override func accessibilityPerformDecrement() -> Bool {
        guard let at = themes.firstIndex(where: { $0.id == chosen }), at > 0 else { return false }
        choose(at - 1)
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
    private let none = NSTextField(labelWithString: "No matching fonts.")
    private var all: [String] = []
    /// The fonts the list is showing: those with what was typed in their names.
    private(set) var listed: [String] = []
    /// What was in the field when the list was last made.
    private var searchedFor = ""

    private(set) lazy var window: NSWindow = makeWindow()

    override init() {
        super.init()
        searchField.placeholderString = "Search installed fonts"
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
        let title = NSTextField(labelWithString: "Choose Font")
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
