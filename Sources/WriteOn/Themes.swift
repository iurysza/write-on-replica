import AppKit

/// A theme: the colors of the app, read from one file in the page's `themes` folder
/// (web/themes). The page makes its stylesheet of the file (web/src/theme.js); the shell
/// needs only the few colors it draws itself: the ground of the window, and the dots a
/// theme is shown by in Settings. What a file must hold is said in docs/themes.md, and
/// the shell and the page must agree on it.
struct Theme: Equatable {
    enum Kind: String { case light, dark }

    struct RGB: Equatable {
        let red: Double, green: Double, blue: Double

        /// `#rrggbb` or `#rgb`.
        init?(hex: Any?) {
            guard let text = (hex as? String)?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased(), text.hasPrefix("#") else { return nil }
            var digits = Array(text.dropFirst())
            if digits.count == 3 { digits = digits.flatMap { [$0, $0] } }
            guard digits.count == 6, digits.allSatisfy({ $0.isHexDigit && $0.isASCII }), let value = Int(String(digits), radix: 16) else { return nil }
            red = Double((value >> 16) & 0xff)
            green = Double((value >> 8) & 0xff)
            blue = Double(value & 0xff)
        }

        init(_ red: Double, _ green: Double, _ blue: Double) {
            self.red = red
            self.green = green
            self.blue = blue
        }

        var parts: [Double] { [red, green, blue] }

        /// This color with `amount` (0 to 1) of `over` on it.
        func mixed(with over: RGB, _ amount: Double) -> RGB {
            RGB(red + (over.red - red) * amount, green + (over.green - green) * amount, blue + (over.blue - blue) * amount)
        }

        /// How light it is, 0 to 1 (WCAG 2's relative luminance).
        var luminance: Double {
            let linear = parts.map { part -> Double in
                let share = part / 255
                return share <= 0.03928 ? share / 12.92 : pow((share + 0.055) / 1.055, 2.4)
            }
            return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2]
        }

        /// How far it stands from `other`, 1 to 21 (WCAG 2's contrast ratio).
        func contrast(with other: RGB) -> Double {
            let pair = [luminance, other.luminance].sorted()
            return (pair[1] + 0.05) / (pair[0] + 0.05)
        }

        func color(alpha: Double = 1) -> NSColor {
            NSColor(srgbRed: CGFloat(red / 255), green: CGFloat(green / 255), blue: CGFloat(blue / 255), alpha: CGFloat(alpha))
        }

        var hex: String { String(format: "#%02x%02x%02x", Int(red.rounded()), Int(green.rounded()), Int(blue.rounded())) }
    }

    /// The name of its file, without `.json`: what the settings keep.
    let id: String
    let name: String
    let kind: Kind
    let colors: [String: RGB]

    /// The theme the app comes in, and the light one it is in when a light one is asked
    /// for and none has been chosen (web/src/theme.js has the same two names).
    static let usualID = "write-on"
    static let usualLightID = "write-on-light"
    /// The colors every theme gives, and the ones it may (web/src/theme.js: REQUIRED, DERIVED).
    static let required = ["bg", "text", "accent", "sentence-dot", "paragraph-dot", "lab"]
    static let optional = ["panel", "popover", "popover-edge", "edge", "dim-icon", "dim-text", "faint", "faint-lit", "tip", "lab-label", "lab-dash", "hover", "paragraph-bar", "ring"]

    /// The app's own colors, for when its file cannot be read: the ground the window had
    /// before there were themes.
    static let usual = Theme(id: usualID, name: "Write On", kind: .dark, colors: [
        "bg": RGB(5, 10, 28), "text": RGB(245, 209, 192), "accent": RGB(129, 124, 212),
        "sentence-dot": RGB(194, 154, 190), "paragraph-dot": RGB(200, 141, 108), "lab": RGB(200, 16, 66),
    ])

    var ground: RGB { colors["bg"] ?? Theme.usual.colors["bg"]! }
    var text: RGB { colors["text"] ?? Theme.usual.colors["text"]! }
    /// The colors a theme is known by in a list: its ground, and what is written and drawn on it.
    var dots: [RGB] { ["accent", "sentence-dot", "paragraph-dot", "text"].compactMap { colors[$0] } }

    /// A theme, from what a file holds; nil if the file is not one (as `themeFrom` in web/src/theme.js).
    init?(id: String, holding raw: Any?) {
        guard let raw = raw as? [String: Any],
              let name = (raw["name"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines), !name.isEmpty,
              let kind = (raw["kind"] as? String).flatMap(Kind.init(rawValue:))
        else { return nil }
        var colors: [String: RGB] = [:]
        for (key, value) in raw["colors"] as? [String: Any] ?? [:] {
            guard Self.required.contains(key) || Self.optional.contains(key), let color = RGB(hex: value) else { return nil }
            colors[key] = color
        }
        guard Self.required.allSatisfy({ colors[$0] != nil }) else { return nil }
        self.init(id: id, name: name, kind: kind, colors: colors)
    }

    init(id: String, name: String, kind: Kind, colors: [String: RGB]) {
        self.id = id
        self.name = name
        self.kind = kind
        self.colors = colors
    }

    /// The name of a theme's file, from what was kept (`idFrom` in web/src/theme.js).
    static func id(from kept: Any?, usual: String) -> String {
        guard let text = kept as? String, (1...64).contains(text.utf8.count),
              text.utf8.allSatisfy({ ($0 >= 97 && $0 <= 122) || ($0 >= 48 && $0 <= 57) || $0 == 45 }), text.utf8.first != 45
        else { return usual }
        return text
    }

    /// The least the text may stand out from its ground, and the least of its own color a
    /// translucent window keeps (web/src/theme.js: READABLE, LEAST_GROUND).
    static let readable = 4.5
    static let leastGround = 0.5

    /// How solid the ground of a translucent window is, 0 to 1, at a strength of 0 to 100:
    /// solid at none, and at the most as thin as leaves the text readable with the worst
    /// there could be behind the window. The page works out the same (`groundAt`).
    func ground(at strength: Int) -> Double {
        let behind = kind == .dark ? RGB(255, 255, 255) : RGB(0, 0, 0)
        let least = min(Self.readable, text.contrast(with: ground))
        let reads = { (alpha: Double) in self.text.contrast(with: behind.mixed(with: self.ground, alpha)) >= least }
        var thin = Self.leastGround
        if !reads(thin) {
            var solid = 1.0
            for _ in 0..<24 {
                let middle = (thin + solid) / 2
                if reads(middle) { solid = middle } else { thin = middle }
            }
            thin = solid
        }
        let share = Double(min(100, max(0, strength))) / 100
        return ((1 - (1 - thin) * share) * 1000).rounded() / 1000
    }

    /// Every theme in the page's `themes` folder, the app's own first and then by name,
    /// the dark ones and the light ones each together. A file that is not a theme is left out.
    static func all(in webRoot: URL?) -> [Theme] {
        let folder = webRoot?.appendingPathComponent("themes", isDirectory: true)
        let files = folder.flatMap { try? FileManager.default.contentsOfDirectory(at: $0, includingPropertiesForKeys: nil) } ?? []
        var found: [Theme] = files.filter { $0.pathExtension == "json" }.compactMap { file in
            let name = file.deletingPathExtension().lastPathComponent
            guard id(from: name, usual: "") == name, let data = try? Data(contentsOf: file) else { return nil }
            return Theme(id: name, holding: try? JSONSerialization.jsonObject(with: data))
        }
        if !found.contains(where: { $0.id == usualID }) { found.append(usual) }
        let own = [usualID, usualLightID]
        return found.sorted { one, other in
            let (a, b) = (own.contains(one.id), own.contains(other.id))
            return a != b ? a : one.name.localizedStandardCompare(other.name) == .orderedAscending
        }
    }
}

/// Which of the two chosen themes the app is in.
enum ThemeMode: String, CaseIterable {
    case light, dark, system

    var title: String {
        switch self {
        case .light: return "Light"
        case .dark: return "Dark"
        case .system: return "Match system"
        }
    }
}

/// How a window looks: the theme it is in, and whether what is behind it shows through.
struct WindowLook: Equatable {
    var theme = Theme.usual
    var translucent = false
    /// 0 to 100.
    var strength = AppSettings.usualTranslucency

    /// How solid the ground is, 0 to 1: wholly, unless the window is translucent.
    var ground: Double { translucent ? theme.ground(at: strength) : 1 }
    var appearance: NSAppearance? { NSAppearance(named: theme.kind == .dark ? .darkAqua : .aqua) }

    /// What the page is told (web/src/features/theme.js).
    var told: [String: Any] { ["theme": theme.id, "translucent": translucent, "translucency": strength] }
}

extension AppSettings {
    /// The theme chosen for the light look or the dark, among those there are: the usual
    /// one of that kind if the chosen one is gone, and the app's own if there is none.
    func theme(_ kind: Theme.Kind, among themes: [Theme]) -> Theme {
        let chosen = kind == .dark ? themeDark : themeLight
        let usual = kind == .dark ? Theme.usualID : Theme.usualLightID
        return themes.first { $0.id == chosen && $0.kind == kind }
            ?? themes.first { $0.id == usual && $0.kind == kind }
            ?? themes.first { $0.kind == kind }
            ?? Theme.usual
    }

    /// Which of the two the app is in, the system being in its dark look or not.
    func kind(systemIsDark: Bool) -> Theme.Kind {
        switch themeMode {
        case .light: return .light
        case .dark: return .dark
        case .system: return systemIsDark ? .dark : .light
        }
    }

    func look(among themes: [Theme], systemIsDark: Bool) -> WindowLook {
        WindowLook(theme: theme(kind(systemIsDark: systemIsDark), among: themes), translucent: translucent, strength: translucency)
    }
}
