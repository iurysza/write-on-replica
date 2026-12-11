import Foundation

/// What the app remembers between launches.
///
/// The page keeps its interface choices here (read mode, sound, Vim mode) as one
/// small dictionary. A scripted run gets a store of its own that lives in memory, so tests
/// neither see nor disturb what the person using the app has chosen.
final class AppSettings {
    static let standard = AppSettings(defaults: .standard)

    private static let interfaceKey = "interface"
    private static let welcomedKey = "welcomed"
    private static let addressKey = "ai.address"
    private static let modelKey = "ai.model"
    private static let formatKey = "ai.format"
    private static let updatesKey = "updates.automatic"
    private static let checkedKey = "updates.checkedAt"
    private static let skippedKey = "updates.skipped"
    private let defaults: UserDefaults?
    private var memory: [String: Any]
    private var welcomedInMemory: Bool
    private var texts: [String: String] = [:]
    private var automaticInMemory = false
    private var checkedInMemory: Date?

    /// - Parameters:
    ///   - defaults: where to keep the settings; `nil` keeps them in memory only.
    ///   - initial: starting values for an in-memory store.
    init(defaults: UserDefaults?, initial: [String: Any] = [:]) {
        self.defaults = defaults
        // The page's settings are its own; this one is the shell's.
        memory = initial.filter { $0.key != Self.welcomedKey }
        welcomedInMemory = initial[Self.welcomedKey] as? Bool ?? false
    }

    /// The page's interface settings.
    var interface: [String: Any] {
        defaults?.dictionary(forKey: Self.interfaceKey) ?? memory
    }

    /// Whether the welcome piece has been shown. It is shown once.
    var welcomed: Bool {
        get { defaults?.bool(forKey: Self.welcomedKey) ?? welcomedInMemory }
        set {
            if let defaults {
                defaults.set(newValue, forKey: Self.welcomedKey)
            } else {
                welcomedInMemory = newValue
            }
        }
    }

    /// The address of the AI service, if Settings names one other than the usual.
    var aiAddress: String? {
        get { text(Self.addressKey) }
        set { setText(newValue, Self.addressKey) }
    }

    /// The model to ask, if Settings names one other than the usual.
    var aiModel: String? {
        get { text(Self.modelKey) }
        set { setText(newValue, Self.modelKey) }
    }

    /// The way the AI service is spoken to ("openai" or "anthropic"), if Settings says.
    var aiFormat: String? {
        get { text(Self.formatKey) }
        set { setText(newValue, Self.formatKey) }
    }

    /// Whether the app checks for updates by itself, at most once a day, when it opens. Off
    /// until it is turned on in Settings.
    var checksForUpdates: Bool {
        get { defaults?.bool(forKey: Self.updatesKey) ?? automaticInMemory }
        set {
            if let defaults {
                defaults.set(newValue, forKey: Self.updatesKey)
            } else {
                automaticInMemory = newValue
            }
        }
    }

    /// When the app last asked GitHub by itself and had an answer.
    var updatesCheckedAt: Date? {
        get { defaults != nil ? defaults?.object(forKey: Self.checkedKey) as? Date : checkedInMemory }
        set {
            if let defaults {
                defaults.set(newValue, forKey: Self.checkedKey)
            } else {
                checkedInMemory = newValue
            }
        }
    }

    /// A version that was offered by itself and put off with Not Now. It is not offered by
    /// itself again; Check for Updates still offers it.
    var skippedUpdate: String? {
        get { text(Self.skippedKey) }
        set { setText(newValue, Self.skippedKey) }
    }

    private func text(_ key: String) -> String? {
        let value = defaults != nil ? defaults?.string(forKey: key) : texts[key]
        return (value ?? "").isEmpty ? nil : value
    }

    private func setText(_ value: String?, _ key: String) {
        let trimmed = value?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        if let defaults {
            if trimmed.isEmpty { defaults.removeObject(forKey: key) } else { defaults.set(trimmed, forKey: key) }
        } else {
            texts[key] = trimmed.isEmpty ? nil : trimmed
        }
    }

    /// The sizes the text of the piece can have, in px (web/src/textsize.js says the same).
    static let usualTextSize = 20
    static let textSizes = Array(stride(from: 12, through: 40, by: 2))

    /// A size the app can show, from what was kept: a whole step between the smallest and
    /// the largest, a half going up. Anything that is not a number is the usual size. The
    /// page reads the same value with `sizeFrom` (web/src/textsize.js) and must agree.
    static func textSize(from kept: Any?) -> Int {
        // A flag is an NSNumber too, and is not a size.
        guard let number = kept as? NSNumber, CFGetTypeID(number) != CFBooleanGetTypeID() else { return usualTextSize }
        let value = number.doubleValue
        guard value.isFinite else { return usualTextSize }
        let step = 2.0
        let stepped = Double(usualTextSize) + (((value - Double(usualTextSize)) / step) + 0.5).rounded(.down) * step
        return Int(min(Double(textSizes.last ?? usualTextSize), max(Double(textSizes.first ?? usualTextSize), stepped)))
    }

    /// The size of the text of the piece. The usual one unless another has been chosen.
    var textSize: Int {
        get { Self.textSize(from: interface["textSize"]) }
        set { updateInterface(["textSize": newValue]) }
    }

    /// The width of the writing column (web/src/textwidth.js says the same).
    enum TextWidth: String, CaseIterable {
        case narrow, compact, usual, wide, wider, full

        var title: String {
            switch self {
            case .narrow: return "Narrow (600 px)"
            case .compact: return "Compact (680 px)"
            case .usual: return "Default (780 px)"
            case .wide: return "Wide (920 px)"
            case .wider: return "Wider (1120 px)"
            case .full: return "Full"
            }
        }
    }

    /// A column width the app knows, from what was kept. Anything else is the usual.
    /// The page reads the same value with `widthFrom` (web/src/textwidth.js) and must agree.
    static func textWidth(from kept: Any?) -> TextWidth {
        guard let raw = kept as? String, let width = TextWidth(rawValue: raw) else { return .usual }
        return width
    }

    /// The width of the writing column. The usual one unless another has been chosen.
    var textWidth: TextWidth {
        get { Self.textWidth(from: interface["textWidth"]) }
        set { updateInterface(["textWidth": newValue.rawValue]) }
    }

    /// The size of the app's UI chrome (web/src/uisize.js says the same).
    enum UISize: String, CaseIterable {
        case small, usual, large

        var title: String {
            switch self {
            case .small: return "Small"
            case .usual: return "Default"
            case .large: return "Large"
            }
        }
    }

    /// A UI font size the app knows, from what was kept. Anything else is the default.
    /// The page reads the same value with `uiSizeFrom` (web/src/uisize.js) and must agree.
    static func uiSize(from kept: Any?) -> UISize {
        guard let raw = kept as? String else { return .usual }
        if raw == "default" { return .usual }
        return UISize(rawValue: raw) ?? .usual
    }

    /// The UI chrome font size preset. Default unless another has been chosen.
    var uiSize: UISize {
        get { Self.uiSize(from: interface["uiSize"]) }
        set { updateInterface(["uiSize": newValue.rawValue]) }
    }

    /// How strongly the Lab reading beam lights up words as it scans (web/src/fx/scan-shader.js says the same).
    enum ScanStrength: String, CaseIterable {
        case subtle, usual, vivid

        var title: String {
            switch self {
            case .subtle: return "Subtle"
            case .usual: return "Default"
            case .vivid: return "Vivid"
            }
        }
    }

    static func scanStrength(from kept: Any?) -> ScanStrength {
        guard let raw = kept as? String, let strength = ScanStrength(rawValue: raw) else { return .usual }
        return strength
    }

    /// The Lab scan beam strength preset. Usual unless another has been chosen.
    var scanStrength: ScanStrength {
        get { Self.scanStrength(from: interface["scanStrength"]) }
        set { updateInterface(["scanStrength": newValue.rawValue]) }
    }

    /// How fast the Lab reading beam sweeps down the text (web/src/fx/scan-shader.js says the same).
    enum ScanSpeed: String, CaseIterable {
        case slow, usual, fast

        var title: String {
            switch self {
            case .slow: return "Slow"
            case .usual: return "Default"
            case .fast: return "Fast"
            }
        }
    }

    static func scanSpeed(from kept: Any?) -> ScanSpeed {
        guard let raw = kept as? String, let speed = ScanSpeed(rawValue: raw) else { return .usual }
        return speed
    }

    /// The Lab scan beam speed preset. Usual unless another has been chosen.
    var scanSpeed: ScanSpeed {
        get { Self.scanSpeed(from: interface["scanSpeed"]) }
        set { updateInterface(["scanSpeed": newValue.rawValue]) }
    }

    /// Which shader style the Lab reading beam uses (web/src/fx/scan-shader.js says the same).
    enum ScanStyle: String, CaseIterable {
        case beam, liquid, prism

        var title: String {
            switch self {
            case .beam: return "Beam"
            case .liquid: return "Liquid"
            case .prism: return "Prism"
            }
        }
    }

    static func scanStyle(from kept: Any?) -> ScanStyle {
        guard let raw = kept as? String else { return .beam }
        if raw == "aurora" { return .liquid }
        return ScanStyle(rawValue: raw) ?? .beam
    }

    /// The Lab scan beam shader style. Beam unless another has been chosen.
    var scanStyle: ScanStyle {
        get { Self.scanStyle(from: interface["scanStyle"]) }
        set { updateInterface(["scanStyle": newValue.rawValue]) }
    }

    /// Whether Vim `j` and `k` move by visual wrapped line instead of whole paragraphs.
    var vimVisualLines: Bool {
        get { interface["vimVisualLines"] as? Bool ?? false }
        set { updateInterface(["vimVisualLines": newValue]) }
    }

    /// A font the text of the piece can be set in, by the name Settings shows.
    struct WritingFont {
        enum Kind { case mono, serif, sans }
        let name: String
        let kind: Kind
        /// Comes with macOS under no family name of its own (web/src/font.js asks for it by
        /// a general name), or with the app: there is nothing to look for.
        let alwaysHere: Bool
    }

    /// The font the app comes with, and the short list Settings offers before "Other…"
    /// (web/src/font.js has the same names, and says how the page asks for each).
    static let usualFont = "IBM Plex Mono"
    static let fonts: [WritingFont] = [
        WritingFont(name: usualFont, kind: .mono, alwaysHere: true),
        WritingFont(name: "SF Mono", kind: .mono, alwaysHere: true),
        WritingFont(name: "New York", kind: .serif, alwaysHere: true),
        WritingFont(name: "Charter", kind: .serif, alwaysHere: false),
        WritingFont(name: "Iowan Old Style", kind: .serif, alwaysHere: false),
        WritingFont(name: "SF Pro", kind: .sans, alwaysHere: true),
        WritingFont(name: "Avenir Next", kind: .sans, alwaysHere: false),
    ]

    /// The name of a font, from what was kept: text of a sensible length with nothing in it
    /// but what a name has. Anything else is the usual font. The page reads the same value
    /// with `nameFrom` (web/src/font.js) and must agree.
    static func fontName(from kept: Any?) -> String {
        guard let text = kept as? String else { return usualFont }
        let name = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !name.isEmpty, name.utf16.count <= 100, !name.unicodeScalars.contains(where: { $0.value < 0x20 || $0.value == 0x7f }) else { return usualFont }
        return name
    }

    /// The font of the text of the piece. The usual one unless another has been chosen.
    /// Whether it is on this Mac is for whoever shows it to find out.
    var font: String {
        get { Self.fontName(from: interface["font"]) }
        set { updateInterface(["font": Self.fontName(from: newValue)]) }
    }

    /// Which of the two chosen themes the app is in: the dark one, unless said otherwise
    /// (the app was dark before it had themes). `modeFrom` in web/src/theme.js says the same.
    var themeMode: ThemeMode {
        get { (interface["themeMode"] as? String).flatMap(ThemeMode.init(rawValue:)) ?? .dark }
        set { updateInterface(["themeMode": newValue.rawValue]) }
    }

    /// The theme chosen for the light look, and the one for the dark, by the names of their files.
    var themeLight: String {
        get { Theme.id(from: interface["themeLight"], usual: Theme.usualLightID) }
        set { updateInterface(["themeLight": Theme.id(from: newValue, usual: Theme.usualLightID)]) }
    }

    var themeDark: String {
        get { Theme.id(from: interface["themeDark"], usual: Theme.usualID) }
        set { updateInterface(["themeDark": Theme.id(from: newValue, usual: Theme.usualID)]) }
    }

    /// Whether the window lets what is behind it show through, blurred. Not, unless asked.
    var translucent: Bool {
        get { interface["translucent"] as? Bool ?? false }
        set { updateInterface(["translucent": newValue]) }
    }

    /// How strongly, 0 to 100 (`strengthFrom` in web/src/theme.js).
    static let usualTranslucency = 50
    static func translucency(from kept: Any?) -> Int {
        guard let number = kept as? NSNumber, CFGetTypeID(number) != CFBooleanGetTypeID(), number.doubleValue.isFinite else { return usualTranslucency }
        return Int(min(100, max(0, number.doubleValue)).rounded())
    }

    var translucency: Int {
        get { Self.translucency(from: interface["translucency"]) }
        set { updateInterface(["translucency": Self.translucency(from: newValue as NSNumber)]) }
    }

    /// How many times the interface settings have changed in this run (M31). Every
    /// `settings.changed` broadcast carries it as `_generation`, so a page drops one that
    /// arrives after a newer one. It is not kept, and `interface` never has it.
    var generation: Int { changes.value }
    private var changes = SettingsGeneration()

    /// Merges `changes` into the interface settings. Only flags, numbers and text are kept;
    /// a `_generation` a page echoed back is not.
    func updateInterface(_ changes: [String: Any]) {
        var next = interface
        for (name, value) in SettingsGeneration.keepable(changes) where value is NSNumber || value is String {
            next[name] = value
        }
        if let defaults {
            defaults.set(next, forKey: Self.interfaceKey)
        } else {
            memory = next
        }
        self.changes.advance()
    }

    /// `changed` as a `settings.changed` broadcast: stamped with the generation it belongs to.
    func broadcast(_ changed: [String: Any]) -> [String: Any] {
        SettingsGeneration.stamped(changed, generation)
    }
}
