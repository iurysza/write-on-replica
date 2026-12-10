import AppKit

/// The Settings window itself: routes every keyDown and key equivalent to the active
/// shortcut recorder while one is listening, so recording Cmd+W, Cmd+Q, Cmd+C, Tab or
/// Escape never closes the window, fires a menu item, or moves focus away.
final class SettingsWindow: NSWindow {
    weak var activeRecorder: KeyRecorderControl?
    /// Handles Escape when not recording (for example, cancelling an inline conflict banner).
    var onEscape: (() -> Bool)?

    private func isPlainEscape(_ event: NSEvent) -> Bool {
        guard event.type == .keyDown else { return false }
        let flags = event.modifierFlags.intersection(.deviceIndependentFlagsMask)
        let heavy = !flags.isDisjoint(with: [.control, .command, .option])
        return !heavy && (event.keyCode == 53 || event.characters == "\u{1b}")
    }

    override func sendEvent(_ event: NSEvent) {
        if let recorder = activeRecorder, event.type == .keyDown {
            recorder.handleRecordedKey(event)
            return
        }
        if activeRecorder == nil, isPlainEscape(event), onEscape?() == true {
            return
        }
        super.sendEvent(event)
    }

    override func performKeyEquivalent(with event: NSEvent) -> Bool {
        if let recorder = activeRecorder, event.type == .keyDown {
            recorder.handleRecordedKey(event)
            return true
        }
        if activeRecorder == nil, isPlainEscape(event), onEscape?() == true {
            return true
        }
        return super.performKeyEquivalent(with: event)
    }

    override func resignKey() {
        super.resignKey()
        activeRecorder?.cancelRecording()
    }
}

// MARK: - KeyRecorderControl

/// A focusable shortcut pill: shows a command's current key(s), enters recording mode on
/// click or Space/Return, captures the next key press, clears on Backspace/Delete, and
/// moves between rows on Up/Down arrows.
final class KeyRecorderControl: NSView {
    let mode: String
    let command: String
    let commandLabel: String

    var keys: [String] = [] {
        didSet {
            if keys != oldValue {
                invalidateIntrinsicContentSize()
                needsDisplay = true
                NSAccessibility.post(element: self, notification: .valueChanged)
            }
        }
    }
    var isCustom: Bool = false {
        didSet {
            if isCustom != oldValue { needsDisplay = true }
        }
    }
    private(set) var isRecording: Bool = false {
        didSet {
            if isRecording != oldValue {
                invalidateIntrinsicContentSize()
                needsDisplay = true
                NSAccessibility.post(element: self, notification: .valueChanged)
            }
        }
    }

    var onStartRecording: ((KeyRecorderControl) -> Void)?
    var onRecorded: ((KeyRecorderControl, NSEvent) -> Void)?
    var onCancelRecording: ((KeyRecorderControl) -> Void)?
    var onClear: ((KeyRecorderControl) -> Void)?
    var onReset: ((KeyRecorderControl) -> Void)?
    var onMoveFocus: ((KeyRecorderControl, Int) -> Void)?

    private static let minWidth: CGFloat = 108
    private static let height: CGFloat = 24
    private static let font = NSFont.systemFont(ofSize: 12, weight: .medium)

    init(mode: String, command: String, label: String, keys: [String], isCustom: Bool) {
        self.mode = mode
        self.command = command
        self.commandLabel = label
        self.keys = keys
        self.isCustom = isCustom
        super.init(frame: .zero)
        toolTip = "Click or press Return to record a shortcut"
    }

    required init?(coder: NSCoder) { fatalError("not supported") }

    override var acceptsFirstResponder: Bool { !isHiddenOrHasHiddenAncestor }
    override var canBecomeKeyView: Bool { !isHiddenOrHasHiddenAncestor }

    override var intrinsicContentSize: NSSize {
        let text = displayedText
        let measured = (text as NSString).size(withAttributes: [.font: Self.font]).width
        return NSSize(width: max(Self.minWidth, ceil(measured) + 20), height: Self.height)
    }

    var displayedText: String {
        isRecording ? "Press a key…" : KeyBindingsRules.displayList(keys)
    }

    func startRecording() {
        guard !isRecording, !isHiddenOrHasHiddenAncestor else { return }
        isRecording = true
        (window as? SettingsWindow)?.activeRecorder = self
        onStartRecording?(self)
    }

    func stopRecording() {
        guard isRecording else { return }
        isRecording = false
        if (window as? SettingsWindow)?.activeRecorder === self {
            (window as? SettingsWindow)?.activeRecorder = nil
        }
    }

    func cancelRecording() {
        guard isRecording else { return }
        stopRecording()
        onCancelRecording?(self)
    }

    func handleRecordedKey(_ event: NSEvent) {
        guard event.type == .keyDown else { return }
        let flags = event.modifierFlags.intersection(.deviceIndependentFlagsMask)
        let heavy = !flags.isDisjoint(with: [.control, .command, .option])
        if !heavy && (event.keyCode == 53 || event.characters == "\u{1b}") {
            cancelRecording()
            return
        }
        onRecorded?(self, event)
    }

    override func becomeFirstResponder() -> Bool {
        scrollToVisible(bounds.insetBy(dx: 0, dy: -10))
        needsDisplay = true
        return true
    }

    override func resignFirstResponder() -> Bool {
        if isRecording { cancelRecording() }
        needsDisplay = true
        return true
    }

    override func mouseDown(with event: NSEvent) {
        window?.makeFirstResponder(self)
        if isRecording {
            cancelRecording()
        } else {
            startRecording()
        }
    }

    override func keyDown(with event: NSEvent) {
        if isRecording {
            handleRecordedKey(event)
            return
        }
        let flags = event.modifierFlags.intersection(.deviceIndependentFlagsMask)
        let hasHeavyMods = !flags.isDisjoint(with: [.control, .command, .option])
        if !hasHeavyMods {
            if flags.contains(.shift), (event.keyCode == 51 || event.keyCode == 117) {
                onReset?(self)
                return
            }
            if !flags.contains(.shift) {
                switch event.keyCode {
                case 36, 76, 49: // Return, Enter, Space
                    startRecording()
                    return
                case 51, 117: // Backspace, Delete
                    onClear?(self)
                    return
                case 126: // Up arrow
                    onMoveFocus?(self, -1)
                    return
                case 125: // Down arrow
                    onMoveFocus?(self, 1)
                    return
                default:
                    break
                }
            }
        }
        super.keyDown(with: event)
    }

    override func draw(_ dirtyRect: NSRect) {
        let isDark = NSAppearance.currentDrawing().bestMatch(from: [.aqua, .darkAqua]) == .darkAqua
        let pill = NSBezierPath(roundedRect: bounds.insetBy(dx: 1, dy: 1), xRadius: 6, yRadius: 6)

        if isRecording {
            NSColor.controlAccentColor.withAlphaComponent(isDark ? 0.22 : 0.12).setFill()
            pill.fill()
            NSColor.controlAccentColor.setStroke()
            pill.lineWidth = 1.5
            pill.stroke()
        } else {
            let fill = isDark ? NSColor(white: 1, alpha: 0.08) : NSColor(white: 0, alpha: 0.055)
            fill.setFill()
            pill.fill()
            if isCustom {
                NSColor.controlAccentColor.withAlphaComponent(isDark ? 0.55 : 0.45).setStroke()
            } else {
                (isDark ? NSColor(white: 1, alpha: 0.14) : NSColor(white: 0, alpha: 0.13)).setStroke()
            }
            pill.lineWidth = 1
            pill.stroke()

            if window?.firstResponder === self, window?.isKeyWindow == true {
                NSColor.keyboardFocusIndicatorColor.setStroke()
                let ring = NSBezierPath(roundedRect: bounds.insetBy(dx: 1, dy: 1), xRadius: 6, yRadius: 6)
                ring.lineWidth = 2
                ring.stroke()
            }
        }

        let color: NSColor
        if isRecording {
            color = .labelColor
        } else if keys.isEmpty {
            color = .tertiaryLabelColor
        } else {
            color = .labelColor
        }
        let attr = NSAttributedString(string: displayedText, attributes: [.font: Self.font, .foregroundColor: color])
        let size = attr.size()
        let origin = NSPoint(x: round((bounds.width - size.width) / 2), y: round((bounds.height - size.height) / 2))
        attr.draw(at: origin)
    }

    // VoiceOver accessibility
    override func isAccessibilityElement() -> Bool { true }
    override func accessibilityRole() -> NSAccessibility.Role? { .button }
    override func accessibilityLabel() -> String? { commandLabel }
    override func accessibilityValue() -> Any? { displayedText }
    override func accessibilityHelp() -> String? { "Press Space or Return to record a new shortcut, Backspace to clear, or Shift+Backspace to reset." }
    override func accessibilityPerformPress() -> Bool {
        if isRecording { cancelRecording() } else { startRecording() }
        return true
    }
}

// MARK: - ShortcutsEditorView

/// The Keys editor inside Settings ▸ Shortcuts: mode selector (Global, Normal, Visual,
/// Insert), Reset All button, inline conflict/refusal banner, and grouped command rows
/// built dynamically from the runtime catalog (defaults.js + keymap).
final class ShortcutsEditorView: NSView {
    enum Scope: String, CaseIterable {
        case global, normal, visual, insert

        var title: String {
            switch self {
            case .global: return "Global"
            case .normal: return "Normal"
            case .visual: return "Visual"
            case .insert: return "Insert"
            }
        }
    }

    struct PendingConflict {
        let mode: String
        let command: String
        let chord: String
        let conflicts: [KeyBindingConflict]
    }

    final class CommandRow {
        var entry: KeyBindingEntry
        let view: NSView
        let problemLabel: NSTextField
        let recorder: KeyRecorderControl
        let clearButton: NSButton
        let resetButton: NSButton

        init(entry: KeyBindingEntry, view: NSView, problemLabel: NSTextField, recorder: KeyRecorderControl, clearButton: NSButton, resetButton: NSButton) {
            self.entry = entry
            self.view = view
            self.problemLabel = problemLabel
            self.recorder = recorder
            self.clearButton = clearButton
            self.resetButton = resetButton
        }
    }

    var onSyncFromDisk: (() -> Void)?
    var onApplySet: ((_ mode: String, _ command: String, _ keys: [String], _ conflicts: [KeyBindingConflict]) -> String?)?
    var onApplyClear: ((_ mode: String, _ command: String) -> String?)?
    var onApplyReset: ((_ mode: String, _ command: String) -> String?)?
    var onApplyResetAll: (() -> String?)?
    var onLayoutChanged: (() -> Void)?

    private(set) var scope: Scope = .global
    private(set) var catalog: [KeyBindingEntry] = []
    private(set) var invalidJson: String?
    private(set) var rows: [CommandRow] = []
    private(set) var pendingConflict: PendingConflict?
    private(set) var noticeMessage: String = ""

    let scopeControl = NSSegmentedControl(labels: Scope.allCases.map(\.title), trackingMode: .selectOne, target: nil, action: nil)
    let resetAllButton = NSButton(title: "Reset All", target: nil, action: nil)
    let conflictCancelButton = NSButton(title: "Cancel", target: nil, action: nil)
    let conflictReplaceButton = NSButton(title: "Replace", target: nil, action: nil)
    let dismissNoticeButton = NSButton(title: "Dismiss", target: nil, action: nil)
    let noticeLabel = NSTextField(wrappingLabelWithString: "")

    private let banner = ShortcutsBannerView()
    private let bannerButtons = NSStackView()
    private let cardGround = ShortcutsCardGround()
    private let listStack = NSStackView()
    private let emptyLabel = NSTextField(wrappingLabelWithString: "Loading commands…")
    private var activeRecorder: KeyRecorderControl?
    private var renderedSignature: [String] = []

    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)
        build()
    }

    required init?(coder: NSCoder) { fatalError("not supported") }

    private func build() {
        let title = NSTextField(labelWithString: "Keys")
        title.font = .systemFont(ofSize: NSFont.systemFontSize, weight: .semibold)
        title.setContentHuggingPriority(.required, for: .horizontal)

        scopeControl.controlSize = .small
        scopeControl.selectedSegment = 0
        scopeControl.target = self
        scopeControl.action = #selector(scopeChanged(_:))
        scopeControl.setAccessibilityLabel("Shortcut mode")

        resetAllButton.controlSize = .small
        resetAllButton.bezelStyle = .rounded
        resetAllButton.target = self
        resetAllButton.action = #selector(resetAllClicked(_:))
        resetAllButton.isEnabled = false
        resetAllButton.toolTip = "Reset all customized shortcuts back to their defaults"

        let header = NSView()
        for view in [title, scopeControl, resetAllButton] as [NSView] {
            view.translatesAutoresizingMaskIntoConstraints = false
            header.addSubview(view)
        }
        NSLayoutConstraint.activate([
            title.leadingAnchor.constraint(equalTo: header.leadingAnchor, constant: 10),
            title.centerYAnchor.constraint(equalTo: header.centerYAnchor),
            resetAllButton.trailingAnchor.constraint(equalTo: header.trailingAnchor),
            resetAllButton.centerYAnchor.constraint(equalTo: header.centerYAnchor),
            scopeControl.trailingAnchor.constraint(equalTo: resetAllButton.leadingAnchor, constant: -8),
            scopeControl.centerYAnchor.constraint(equalTo: header.centerYAnchor),
            scopeControl.leadingAnchor.constraint(greaterThanOrEqualTo: title.trailingAnchor, constant: 10),
            header.heightAnchor.constraint(greaterThanOrEqualToConstant: 24),
            scopeControl.topAnchor.constraint(greaterThanOrEqualTo: header.topAnchor),
            scopeControl.bottomAnchor.constraint(lessThanOrEqualTo: header.bottomAnchor),
        ])

        // Inline conflict / refusal / invalid-JSON banner (hidden when idle).
        noticeLabel.font = .systemFont(ofSize: NSFont.smallSystemFontSize)
        noticeLabel.textColor = .labelColor
        noticeLabel.isSelectable = false
        noticeLabel.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)

        for button in [conflictCancelButton, conflictReplaceButton, dismissNoticeButton] {
            button.controlSize = .small
            button.bezelStyle = .rounded
            button.target = self
            button.setContentHuggingPriority(.required, for: .horizontal)
            button.setContentCompressionResistancePriority(.required, for: .horizontal)
        }
        conflictCancelButton.action = #selector(cancelConflict(_:))
        conflictReplaceButton.action = #selector(confirmConflict(_:))
        dismissNoticeButton.action = #selector(dismissNotice(_:))

        bannerButtons.orientation = .horizontal
        bannerButtons.spacing = 6
        bannerButtons.setViews([conflictCancelButton, conflictReplaceButton, dismissNoticeButton], in: .leading)
        bannerButtons.setContentHuggingPriority(.required, for: .horizontal)
        bannerButtons.setContentCompressionResistancePriority(.required, for: .horizontal)

        banner.isHidden = true
        banner.translatesAutoresizingMaskIntoConstraints = false
        noticeLabel.translatesAutoresizingMaskIntoConstraints = false
        bannerButtons.translatesAutoresizingMaskIntoConstraints = false
        banner.addSubview(noticeLabel)
        banner.addSubview(bannerButtons)
        NSLayoutConstraint.activate([
            noticeLabel.leadingAnchor.constraint(equalTo: banner.leadingAnchor, constant: 12),
            noticeLabel.topAnchor.constraint(equalTo: banner.topAnchor, constant: 9),
            noticeLabel.bottomAnchor.constraint(equalTo: banner.bottomAnchor, constant: -9),
            bannerButtons.leadingAnchor.constraint(greaterThanOrEqualTo: noticeLabel.trailingAnchor, constant: 12),
            bannerButtons.trailingAnchor.constraint(equalTo: banner.trailingAnchor, constant: -12),
            bannerButtons.centerYAnchor.constraint(equalTo: banner.centerYAnchor),
            bannerButtons.topAnchor.constraint(greaterThanOrEqualTo: banner.topAnchor, constant: 7),
            bannerButtons.bottomAnchor.constraint(lessThanOrEqualTo: banner.bottomAnchor, constant: -7),
        ])

        // Command list inside rounded card ground.
        listStack.orientation = .vertical
        listStack.alignment = .leading
        listStack.spacing = 0
        listStack.translatesAutoresizingMaskIntoConstraints = false
        cardGround.addSubview(listStack)
        NSLayoutConstraint.activate([
            listStack.topAnchor.constraint(equalTo: cardGround.topAnchor),
            listStack.bottomAnchor.constraint(equalTo: cardGround.bottomAnchor),
            listStack.leadingAnchor.constraint(equalTo: cardGround.leadingAnchor),
            listStack.trailingAnchor.constraint(equalTo: cardGround.trailingAnchor),
        ])

        emptyLabel.font = .systemFont(ofSize: NSFont.smallSystemFontSize)
        emptyLabel.textColor = .secondaryLabelColor
        emptyLabel.isSelectable = false

        let whole = NSStackView(views: [header, banner, cardGround])
        whole.orientation = .vertical
        whole.alignment = .leading
        whole.spacing = 8
        whole.translatesAutoresizingMaskIntoConstraints = false
        addSubview(whole)
        NSLayoutConstraint.activate([
            whole.topAnchor.constraint(equalTo: topAnchor),
            whole.bottomAnchor.constraint(equalTo: bottomAnchor),
            whole.leadingAnchor.constraint(equalTo: leadingAnchor),
            whole.trailingAnchor.constraint(equalTo: trailingAnchor),
            header.widthAnchor.constraint(equalTo: whole.widthAnchor),
            banner.widthAnchor.constraint(equalTo: whole.widthAnchor),
            cardGround.widthAnchor.constraint(equalTo: whole.widthAnchor),
        ])
    }

    // MARK: Public state updates

    func select(scope next: Scope) {
        if scope == next && scopeControl.selectedSegment == Scope.allCases.firstIndex(of: next) { return }
        stopRecording()
        clearBanner(keepInvalidJson: true)
        scope = next
        if let index = Scope.allCases.firstIndex(of: next) {
            scopeControl.selectedSegment = index
        }
        rebuildRows()
    }

    func update(catalog: [KeyBindingEntry], invalidJson: String?) {
        self.catalog = catalog
        self.invalidJson = invalidJson
        resetAllButton.isEnabled = invalidJson == nil && catalog.contains { $0.custom || $0.inFile || $0.problem != nil }

        if let invalidJson {
            showNotice(invalidJson, isConflict: false)
        } else if pendingConflict == nil && noticeMessage.hasPrefix("The file is not JSON") {
            clearBanner(keepInvalidJson: false)
        }

        let scoped = catalog.filter { $0.mode == scope.rawValue }
        let signature = scoped.map { "\($0.mode)|\($0.group)|\($0.command)|\($0.label)" }
        if signature == renderedSignature && !rows.isEmpty {
            // Update in place so focus and scroll position stay undisturbed.
            var layoutDirty = false
            for (row, entry) in zip(rows, scoped) {
                let prevProblem = row.entry.problem
                row.entry = entry
                row.recorder.keys = entry.keys
                row.recorder.isCustom = entry.custom
                let mustKeep = KeyBindingsRules.requiresKey(mode: entry.mode, command: entry.command)
                row.clearButton.isEnabled = invalidJson == nil && !mustKeep && !entry.keys.isEmpty
                row.resetButton.isEnabled = invalidJson == nil && (entry.custom || entry.inFile || entry.problem != nil)
                if prevProblem != entry.problem {
                    row.problemLabel.stringValue = entry.problem ?? ""
                    row.problemLabel.isHidden = entry.problem == nil
                    layoutDirty = true
                }
            }
            if layoutDirty {
                onLayoutChanged?()
                window?.contentView?.layoutSubtreeIfNeeded()
            }
        } else {
            rebuildRows()
        }
    }

    func row(for command: String, in mode: String? = nil) -> CommandRow? {
        let targetMode = mode ?? scope.rawValue
        return rows.first { $0.entry.mode == targetMode && $0.entry.command == command }
    }

    func stopRecording() {
        activeRecorder?.stopRecording()
        activeRecorder = nil
    }

    var recordingCommand: String? {
        activeRecorder?.isRecording == true ? activeRecorder?.command : nil
    }

    func handleEscape() -> Bool {
        guard pendingConflict != nil else { return false }
        cancelConflict(nil)
        return true
    }

    // MARK: Actions

    @objc private func scopeChanged(_ sender: NSSegmentedControl) {
        let index = sender.selectedSegment
        guard Scope.allCases.indices.contains(index) else { return }
        select(scope: Scope.allCases[index])
    }

    @objc func resetAllClicked(_ sender: Any?) {
        stopRecording()
        clearBanner(keepInvalidJson: false)
        onSyncFromDisk?()
        if let invalidJson {
            showNotice(invalidJson, isConflict: false)
            return
        }
        if let error = onApplyResetAll?() {
            showNotice(error, isConflict: false)
        }
    }

    @objc func cancelConflict(_ sender: Any?) {
        let cmd = pendingConflict?.command
        clearBanner(keepInvalidJson: true)
        if let cmd, let recorder = row(for: cmd)?.recorder {
            window?.makeFirstResponder(recorder)
        }
    }

    @objc func confirmConflict(_ sender: Any?) {
        guard let pending = pendingConflict else { return }
        let cmd = pending.command
        clearBanner(keepInvalidJson: false)
        // Re-read keybindings.json before writing so external edits never get clobbered or duplicated.
        onSyncFromDisk?()
        if let invalidJson {
            showNotice(invalidJson, isConflict: false)
            return
        }
        let freshConflicts = KeyBindingsRules.findConflicts(chord: pending.chord, mode: pending.mode, command: pending.command, in: catalog)
        if let blocked = mustKeepConflictMessage(for: pending.chord, mode: pending.mode, conflicts: freshConflicts) {
            showNotice(blocked, isConflict: false)
            return
        }
        let knownOwners = Set(pending.conflicts.map(\.command))
        if freshConflicts.contains(where: { !knownOwners.contains($0.command) }) {
            promptConflict(mode: pending.mode, command: pending.command, chord: pending.chord, conflicts: freshConflicts)
            return
        }
        if let error = onApplySet?(pending.mode, pending.command, [pending.chord], freshConflicts) {
            showNotice(error, isConflict: false)
        }
        if let recorder = row(for: cmd)?.recorder {
            window?.makeFirstResponder(recorder)
        }
    }

    @objc func dismissNotice(_ sender: Any?) {
        clearBanner(keepInvalidJson: false)
    }

    @objc private func clearRowClicked(_ sender: NSButton) {
        guard let row = rows.first(where: { $0.clearButton === sender }) else { return }
        triggerClear(row.entry)
    }

    @objc private func resetRowClicked(_ sender: NSButton) {
        guard let row = rows.first(where: { $0.resetButton === sender }) else { return }
        triggerReset(row.entry)
    }

    // MARK: Recording & Validation

    private func handleStartRecording(_ recorder: KeyRecorderControl) {
        if let previous = activeRecorder, previous !== recorder {
            previous.stopRecording()
        }
        activeRecorder = recorder
        clearBanner(keepInvalidJson: true)
    }

    private func handleCancelRecording(_ recorder: KeyRecorderControl) {
        if activeRecorder === recorder { activeRecorder = nil }
    }

    func handleRecordedEvent(_ event: NSEvent, on recorder: KeyRecorderControl) {
        guard let chord = KeyBindingsRules.chord(from: event) else { return }
        recorder.stopRecording()
        if activeRecorder === recorder { activeRecorder = nil }

        // Always sync with keybindings.json on disk before validating or checking conflicts,
        // so external edits while Settings stayed open never produce duplicate keys.
        onSyncFromDisk?()

        guard let entry = catalog.first(where: { $0.mode == recorder.mode && $0.command == recorder.command }) else { return }

        if let invalidJson {
            showNotice(invalidJson, isConflict: false)
            return
        }

        if let reason = KeyBindingsRules.reservedReason(for: chord, mode: entry.mode, command: entry.command, yields: entry.yields) {
            showNotice(reason, isConflict: false)
            return
        }

        // Recording the exact single key the command already has is a no-op, unless a
        // hand-edited entry in keybindings.json needs to be repaired.
        if entry.keys == [chord] && !entry.custom && !entry.inFile && entry.problem == nil {
            clearBanner(keepInvalidJson: true)
            return
        }

        let conflicts = KeyBindingsRules.findConflicts(chord: chord, mode: entry.mode, command: entry.command, in: catalog)
        if !conflicts.isEmpty {
            if let blocked = mustKeepConflictMessage(for: chord, mode: entry.mode, conflicts: conflicts) {
                showNotice(blocked, isConflict: false)
                return
            }
            promptConflict(mode: entry.mode, command: entry.command, chord: chord, conflicts: conflicts)
            return
        }

        clearBanner(keepInvalidJson: false)
        if let error = onApplySet?(entry.mode, entry.command, [chord], []) {
            showNotice(error, isConflict: false)
        }
    }

    /// Refuses a conflict if replacing would leave Quit, Close, Settings or Minimize with no key.
    private func mustKeepConflictMessage(for chord: String, mode: String, conflicts: [KeyBindingConflict]) -> String? {
        var removedByCommand: [String: Set<String>] = [:]
        for c in conflicts { removedByCommand[c.command, default: []].insert(c.key) }
        for (otherCmd, removed) in removedByCommand where KeyBindingsRules.requiresKey(mode: mode, command: otherCmd) {
            let otherEntry = catalog.first { $0.mode == mode && $0.command == otherCmd }
            let remaining = (otherEntry?.keys ?? []).filter { !removed.contains($0) }
            if remaining.isEmpty {
                let shownKey = KeyBindingsRules.display(chord)
                let label = otherEntry?.label ?? otherCmd
                return "\(shownKey) is the only shortcut for “\(label)”, which cannot be left without a key."
            }
        }
        return nil
    }

    private func promptConflict(mode: String, command: String, chord: String, conflicts: [KeyBindingConflict]) {
        pendingConflict = PendingConflict(mode: mode, command: command, chord: chord, conflicts: conflicts)
        let names = Array(NSOrderedSet(array: conflicts.map(\.label))).compactMap { $0 as? String }
        let joined = names.map { "“\($0)”" }.joined(separator: ", ")
        let shownKey = KeyBindingsRules.display(chord)
        showNotice("\(shownKey) is already used by \(joined). Replace it?", isConflict: true)
        // Cancel is the safe default button so pressing Return never overwrites another command's key.
        window?.makeFirstResponder(conflictCancelButton)
    }

    private func triggerClear(_ entry: KeyBindingEntry) {
        stopRecording()
        clearBanner(keepInvalidJson: true)
        onSyncFromDisk?()
        if let invalidJson {
            showNotice(invalidJson, isConflict: false)
            return
        }
        if KeyBindingsRules.requiresKey(mode: entry.mode, command: entry.command) {
            showNotice("\(entry.label) must keep a shortcut.", isConflict: false)
            return
        }
        let fresh = catalog.first { $0.mode == entry.mode && $0.command == entry.command } ?? entry
        guard !fresh.keys.isEmpty else { return }
        if let error = onApplyClear?(fresh.mode, fresh.command) {
            showNotice(error, isConflict: false)
        }
    }

    private func triggerReset(_ entry: KeyBindingEntry) {
        stopRecording()
        clearBanner(keepInvalidJson: true)
        onSyncFromDisk?()
        if let invalidJson {
            showNotice(invalidJson, isConflict: false)
            return
        }
        let fresh = catalog.first { $0.mode == entry.mode && $0.command == entry.command } ?? entry
        guard fresh.custom || fresh.inFile || fresh.problem != nil else { return }
        if let error = onApplyReset?(fresh.mode, fresh.command) {
            showNotice(error, isConflict: false)
        }
    }

    private func moveFocus(from recorder: KeyRecorderControl, delta: Int) {
        guard let idx = rows.firstIndex(where: { $0.recorder === recorder }) else { return }
        let next = max(0, min(rows.count - 1, idx + delta))
        if next != idx {
            window?.makeFirstResponder(rows[next].recorder)
        }
    }

    // MARK: Banner

    private func showNotice(_ message: String, isConflict: Bool) {
        noticeMessage = message
        noticeLabel.stringValue = message
        banner.isConflict = isConflict
        conflictCancelButton.isHidden = !isConflict
        conflictReplaceButton.isHidden = !isConflict
        conflictCancelButton.keyEquivalent = isConflict ? "\r" : ""
        conflictReplaceButton.keyEquivalent = ""
        dismissNoticeButton.isHidden = isConflict
        banner.isHidden = false
        banner.needsDisplay = true
        onLayoutChanged?()
        window?.contentView?.layoutSubtreeIfNeeded()
        banner.scrollToVisible(banner.bounds.insetBy(dx: 0, dy: -12))
    }

    private func clearBanner(keepInvalidJson: Bool) {
        pendingConflict = nil
        conflictReplaceButton.keyEquivalent = ""
        conflictCancelButton.keyEquivalent = ""
        if keepInvalidJson, let invalidJson {
            showNotice(invalidJson, isConflict: false)
            return
        }
        noticeMessage = ""
        noticeLabel.stringValue = ""
        banner.isHidden = true
        onLayoutChanged?()
    }

    // MARK: Row construction

    private func rebuildRows() {
        stopRecording()
        for view in listStack.arrangedSubviews {
            listStack.removeArrangedSubview(view)
            view.removeFromSuperview()
        }
        rows = []

        let scoped = catalog.filter { $0.mode == scope.rawValue }
        renderedSignature = scoped.map { "\($0.mode)|\($0.group)|\($0.command)|\($0.label)" }

        if scoped.isEmpty {
            let wrap = NSView()
            emptyLabel.translatesAutoresizingMaskIntoConstraints = false
            wrap.addSubview(emptyLabel)
            NSLayoutConstraint.activate([
                emptyLabel.leadingAnchor.constraint(equalTo: wrap.leadingAnchor, constant: 14),
                emptyLabel.trailingAnchor.constraint(equalTo: wrap.trailingAnchor, constant: -14),
                emptyLabel.topAnchor.constraint(equalTo: wrap.topAnchor, constant: 12),
                emptyLabel.bottomAnchor.constraint(equalTo: wrap.bottomAnchor, constant: -12),
            ])
            listStack.addArrangedSubview(wrap)
            wrap.leadingAnchor.constraint(equalTo: listStack.leadingAnchor).isActive = true
            wrap.trailingAnchor.constraint(equalTo: listStack.trailingAnchor).isActive = true
            onLayoutChanged?()
            return
        }

        var currentGroup: String?
        var firstGroup = true
        for entry in scoped {
            if entry.group != currentGroup {
                if !firstGroup {
                    let divider = ShortcutsHairline()
                    listStack.addArrangedSubview(divider)
                    divider.leadingAnchor.constraint(equalTo: listStack.leadingAnchor).isActive = true
                    divider.trailingAnchor.constraint(equalTo: listStack.trailingAnchor).isActive = true
                }
                firstGroup = false
                currentGroup = entry.group
                let groupHeader = makeGroupHeader(entry.group)
                listStack.addArrangedSubview(groupHeader)
                groupHeader.leadingAnchor.constraint(equalTo: listStack.leadingAnchor).isActive = true
                groupHeader.trailingAnchor.constraint(equalTo: listStack.trailingAnchor).isActive = true
            } else {
                let hairline = ShortcutsHairline()
                listStack.addArrangedSubview(hairline)
                hairline.leadingAnchor.constraint(equalTo: listStack.leadingAnchor, constant: 14).isActive = true
                hairline.trailingAnchor.constraint(equalTo: listStack.trailingAnchor).isActive = true
            }

            let row = makeCommandRow(entry)
            rows.append(row)
            listStack.addArrangedSubview(row.view)
            row.view.leadingAnchor.constraint(equalTo: listStack.leadingAnchor).isActive = true
            row.view.trailingAnchor.constraint(equalTo: listStack.trailingAnchor).isActive = true
        }
        onLayoutChanged?()
    }

    private func makeGroupHeader(_ title: String) -> NSView {
        let label = NSTextField(labelWithString: title.uppercased())
        label.font = .systemFont(ofSize: 10.5, weight: .semibold)
        label.textColor = .secondaryLabelColor
        label.isSelectable = false
        label.translatesAutoresizingMaskIntoConstraints = false
        let bar = ShortcutsGroupHeaderView()
        bar.addSubview(label)
        NSLayoutConstraint.activate([
            label.leadingAnchor.constraint(equalTo: bar.leadingAnchor, constant: 14),
            label.trailingAnchor.constraint(lessThanOrEqualTo: bar.trailingAnchor, constant: -14),
            label.topAnchor.constraint(equalTo: bar.topAnchor, constant: 9),
            label.bottomAnchor.constraint(equalTo: bar.bottomAnchor, constant: -6),
        ])
        return bar
    }

    private func makeCommandRow(_ entry: KeyBindingEntry) -> CommandRow {
        let name = NSTextField(wrappingLabelWithString: entry.label)
        name.font = .systemFont(ofSize: NSFont.systemFontSize)
        name.textColor = .labelColor
        name.isSelectable = false
        name.setContentHuggingPriority(.defaultLow, for: .horizontal)
        name.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)

        let problemLabel = NSTextField(wrappingLabelWithString: entry.problem ?? "")
        problemLabel.font = .systemFont(ofSize: NSFont.smallSystemFontSize)
        problemLabel.textColor = .systemRed
        problemLabel.isSelectable = false
        problemLabel.isHidden = entry.problem == nil
        problemLabel.setContentHuggingPriority(.defaultLow, for: .horizontal)
        problemLabel.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)

        let textColumn = NSStackView(views: [name, problemLabel])
        textColumn.orientation = .vertical
        textColumn.alignment = .leading
        textColumn.spacing = 2
        textColumn.setContentHuggingPriority(.defaultLow, for: .horizontal)
        textColumn.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)

        let recorder = KeyRecorderControl(
            mode: entry.mode, command: entry.command, label: entry.label,
            keys: entry.keys, isCustom: entry.custom
        )
        recorder.setContentHuggingPriority(.required, for: .horizontal)
        recorder.setContentCompressionResistancePriority(.required, for: .horizontal)
        recorder.onStartRecording = { [weak self] rec in self?.handleStartRecording(rec) }
        recorder.onCancelRecording = { [weak self] rec in self?.handleCancelRecording(rec) }
        recorder.onRecorded = { [weak self] rec, event in self?.handleRecordedEvent(event, on: rec) }
        recorder.onClear = { [weak self] rec in
            guard let self, let live = self.catalog.first(where: { $0.mode == rec.mode && $0.command == rec.command }) else { return }
            self.triggerClear(live)
        }
        recorder.onReset = { [weak self] rec in
            guard let self, let live = self.catalog.first(where: { $0.mode == rec.mode && $0.command == rec.command }) else { return }
            self.triggerReset(live)
        }
        recorder.onMoveFocus = { [weak self] rec, delta in self?.moveFocus(from: rec, delta: delta) }

        let mustKeep = KeyBindingsRules.requiresKey(mode: entry.mode, command: entry.command)
        let clearButton = makeIconButton(
            symbol: "xmark",
            tooltip: mustKeep ? "This command must keep a shortcut" : "Clear shortcut",
            accessibilityLabel: "Clear \(entry.label)",
            action: #selector(clearRowClicked(_:))
        )
        clearButton.isEnabled = invalidJson == nil && !mustKeep && !entry.keys.isEmpty

        let resetButton = makeIconButton(
            symbol: "arrow.counterclockwise",
            tooltip: "Reset to default",
            accessibilityLabel: "Reset \(entry.label)",
            action: #selector(resetRowClicked(_:))
        )
        resetButton.isEnabled = invalidJson == nil && (entry.custom || entry.inFile || entry.problem != nil)

        let controls = NSStackView(views: [recorder, clearButton, resetButton])
        controls.orientation = .horizontal
        controls.alignment = .centerY
        controls.spacing = 5
        controls.setContentHuggingPriority(.required, for: .horizontal)
        controls.setContentCompressionResistancePriority(.required, for: .horizontal)

        let container = NSView()
        textColumn.translatesAutoresizingMaskIntoConstraints = false
        controls.translatesAutoresizingMaskIntoConstraints = false
        container.addSubview(textColumn)
        container.addSubview(controls)

        NSLayoutConstraint.activate([
            name.widthAnchor.constraint(lessThanOrEqualTo: textColumn.widthAnchor),
            problemLabel.widthAnchor.constraint(lessThanOrEqualTo: textColumn.widthAnchor),
            textColumn.leadingAnchor.constraint(equalTo: container.leadingAnchor, constant: 14),
            textColumn.centerYAnchor.constraint(equalTo: container.centerYAnchor),
            textColumn.topAnchor.constraint(greaterThanOrEqualTo: container.topAnchor, constant: 7),
            textColumn.bottomAnchor.constraint(lessThanOrEqualTo: container.bottomAnchor, constant: -7),
            controls.leadingAnchor.constraint(greaterThanOrEqualTo: textColumn.trailingAnchor, constant: 12),
            controls.trailingAnchor.constraint(equalTo: container.trailingAnchor, constant: -14),
            controls.centerYAnchor.constraint(equalTo: container.centerYAnchor),
            controls.topAnchor.constraint(greaterThanOrEqualTo: container.topAnchor, constant: 6),
            controls.bottomAnchor.constraint(lessThanOrEqualTo: container.bottomAnchor, constant: -6),
            container.heightAnchor.constraint(greaterThanOrEqualToConstant: 36),
        ])

        return CommandRow(entry: entry, view: container, problemLabel: problemLabel, recorder: recorder, clearButton: clearButton, resetButton: resetButton)
    }

    private func makeIconButton(symbol: String, tooltip: String, accessibilityLabel: String, action: Selector) -> NSButton {
        let button = NSButton()
        button.bezelStyle = .rounded
        button.controlSize = .small
        button.isBordered = true
        button.title = ""
        let config = NSImage.SymbolConfiguration(pointSize: 10.5, weight: .medium)
        button.image = NSImage(systemSymbolName: symbol, accessibilityDescription: accessibilityLabel)?.withSymbolConfiguration(config)
        button.imagePosition = .imageOnly
        button.toolTip = tooltip
        button.setAccessibilityLabel(accessibilityLabel)
        button.target = self
        button.action = action
        button.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            button.widthAnchor.constraint(equalToConstant: 24),
            button.heightAnchor.constraint(equalToConstant: 22),
        ])
        return button
    }
}

// MARK: - Supporting surface views

private final class ShortcutsCardGround: NSView {
    override func draw(_ dirtyRect: NSRect) {
        let isDark = NSAppearance.currentDrawing().bestMatch(from: [.aqua, .darkAqua]) == .darkAqua
        let shape = NSBezierPath(roundedRect: bounds.insetBy(dx: 0.5, dy: 0.5), xRadius: 10, yRadius: 10)
        (isDark ? NSColor(white: 1, alpha: 0.05) : NSColor(white: 0, alpha: 0.028)).setFill()
        shape.fill()
        (isDark ? NSColor(white: 1, alpha: 0.08) : NSColor(white: 0, alpha: 0.08)).setStroke()
        shape.lineWidth = 1
        shape.stroke()
    }
}

private final class ShortcutsGroupHeaderView: NSView {
    override func draw(_ dirtyRect: NSRect) {
        let isDark = NSAppearance.currentDrawing().bestMatch(from: [.aqua, .darkAqua]) == .darkAqua
        (isDark ? NSColor(white: 1, alpha: 0.08) : NSColor(white: 0, alpha: 0.08)).setFill()
        NSRect(x: 14, y: 0, width: max(0, bounds.width - 14), height: 1).fill(using: .sourceOver)
    }
}

private final class ShortcutsHairline: NSView {
    override var intrinsicContentSize: NSSize { NSSize(width: NSView.noIntrinsicMetric, height: 1) }

    override func draw(_ dirtyRect: NSRect) {
        let isDark = NSAppearance.currentDrawing().bestMatch(from: [.aqua, .darkAqua]) == .darkAqua
        (isDark ? NSColor(white: 1, alpha: 0.08) : NSColor(white: 0, alpha: 0.08)).setFill()
        bounds.fill(using: .sourceOver)
    }
}

private final class ShortcutsBannerView: NSView {
    var isConflict = false

    override func draw(_ dirtyRect: NSRect) {
        let isDark = NSAppearance.currentDrawing().bestMatch(from: [.aqua, .darkAqua]) == .darkAqua
        let tint: NSColor = isConflict ? .systemOrange : .systemRed
        let shape = NSBezierPath(roundedRect: bounds.insetBy(dx: 0.5, dy: 0.5), xRadius: 8, yRadius: 8)
        tint.withAlphaComponent(isDark ? 0.16 : 0.09).setFill()
        shape.fill()
        tint.withAlphaComponent(isDark ? 0.42 : 0.35).setStroke()
        shape.lineWidth = 1
        shape.stroke()
    }
}
