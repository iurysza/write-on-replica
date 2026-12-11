import AppKit

/// The menu bar (design spec 6.13). The page's commands keep the Control shortcuts they have
/// in the original, and show them here; files and editing get the usual Command keys.
///
/// An item that is a command (`named`, `command`) shows the key the command has. The keys
/// written here are the ones the app comes with, the same as in web/src/keys/defaults.js;
/// once a page has read the person's own (keybindings.json), `show` puts those in their place.
///
/// The key of a page's command never reaches its menu item from the keyboard: the page takes
/// the key first, as WebKit gives it the chance to. The item is how the mouse gets to the command.
///
/// What belongs to a document (its commands, saving it) goes to the app delegate, which
/// passes it to the document in front. Editing commands go wherever the keyboard is, as
/// usual, so they work in a panel's text field too.
struct MainMenu {
    static let openRecentTitle = "Open Recent"

    static func build(for app: AppDelegate) -> NSMenu {
        MainMenu(app: app).build()
    }

    private static let prefix = "command."

    /// Gives every item that is a command the key it has now: `keys` is command to key, as
    /// the page writes one ("Cmd+Shift+S"), or "" for none. A command it does not name is left alone.
    static func show(_ keys: [String: String], in menu: NSMenu?) {
        for item in menu?.items ?? [] {
            if let submenu = item.submenu { show(keys, in: submenu) }
            guard let id = item.identifier?.rawValue, id.hasPrefix(prefix), let written = keys[String(id.dropFirst(prefix.count))] else { continue }
            let equivalent = KeyBindings.equivalent(written)
            item.keyEquivalent = equivalent?.key ?? ""
            item.keyEquivalentModifierMask = equivalent?.modifiers ?? []
        }
    }

    private unowned let app: AppDelegate

    private func build() -> NSMenu {
        let main = NSMenu()
        main.addItem(submenu(appMenu()))
        main.addItem(submenu(fileMenu()))
        main.addItem(submenu(editMenu()))
        main.addItem(submenu(formatMenu()))
        main.addItem(submenu(viewMenu()))
        main.addItem(submenu(toolsMenu()))
        let window = windowMenu()
        main.addItem(submenu(window))
        NSApp.windowsMenu = window
        let help = helpMenu()
        main.addItem(submenu(help))
        NSApp.helpMenu = help
        return main
    }

    // MARK: Menus

    private func appMenu() -> NSMenu {
        let menu = NSMenu(title: "Write On")
        menu.addItem(item("About Write On", #selector(AppDelegate.showAbout(_:))))
        menu.addItem(item("Check for Updates…", #selector(AppDelegate.checkForUpdates(_:))))
        menu.addItem(.separator())
        menu.addItem(named("settings", item("Settings…", #selector(AppDelegate.showSettings(_:)), ",")))
        menu.addItem(item("Open Keybindings File…", #selector(AppDelegate.openKeybindings(_:))))
        menu.addItem(.separator())
        let services = NSMenu(title: "Services")
        menu.addItem(submenu(services))
        NSApp.servicesMenu = services
        menu.addItem(.separator())
        menu.addItem(item("Hide Write On", #selector(NSApplication.hide(_:)), "h"))
        menu.addItem(item("Hide Others", #selector(NSApplication.hideOtherApplications(_:)), "h", [.command, .option]))
        menu.addItem(item("Show All", #selector(NSApplication.unhideAllApplications(_:))))
        menu.addItem(.separator())
        menu.addItem(named("quit", item("Quit Write On", #selector(NSApplication.terminate(_:)), "q")))
        return menu
    }

    private func fileMenu() -> NSMenu {
        let menu = NSMenu(title: "File")
        menu.addItem(named("new", item("New", #selector(AppDelegate.newDocument(_:)), "n")))
        menu.addItem(named("open", item("Open…", #selector(AppDelegate.openDocument(_:)), "o")))
        // Filled in each time it opens, from the recent documents there are then.
        let recent = NSMenu(title: Self.openRecentTitle)
        recent.delegate = app
        menu.addItem(submenu(recent))
        menu.addItem(.separator())
        menu.addItem(named("close", item("Close", #selector(NSWindow.performClose(_:)), "w")))
        menu.addItem(named("save", forDocument(item("Save…", #selector(AppDelegate.saveDocument(_:)), "s"))))
        menu.addItem(named("save-as", forDocument(item("Save As…", #selector(AppDelegate.saveDocumentAs(_:)), "s", [.command, .shift]))))
        menu.addItem(.separator())
        menu.addItem(command("Post to X", "post", "p", [.control, .shift]))
        return menu
    }

    private func editMenu() -> NSMenu {
        let menu = NSMenu(title: "Edit")
        menu.addItem(named("undo", item("Undo", #selector(EditorWebView.undo(_:)), "z")))
        menu.addItem(named("redo", item("Redo", #selector(EditorWebView.redo(_:)), "z", [.command, .shift])))
        menu.addItem(.separator())
        menu.addItem(item("Cut", #selector(NSText.cut(_:)), "x"))
        menu.addItem(item("Copy", #selector(NSText.copy(_:)), "c"))
        menu.addItem(item("Paste", #selector(NSText.paste(_:)), "v"))
        menu.addItem(item("Delete", #selector(NSText.delete(_:))))
        menu.addItem(item("Select All", #selector(NSText.selectAll(_:)), "a"))
        menu.addItem(.separator())

        // The standard checking and correcting, all of it off until it is turned on here.
        let spelling = NSMenu(title: "Spelling and Grammar")
        spelling.addItem(item("Show Spelling and Grammar", #selector(NSText.showGuessPanel(_:)), ":"))
        spelling.addItem(item("Check Document Now", #selector(NSText.checkSpelling(_:)), ";"))
        spelling.addItem(.separator())
        spelling.addItem(item("Check Spelling While Typing", #selector(NSTextView.toggleContinuousSpellChecking(_:))))
        spelling.addItem(item("Check Grammar With Spelling", #selector(NSTextView.toggleGrammarChecking(_:))))
        spelling.addItem(item("Correct Spelling Automatically", #selector(NSTextView.toggleAutomaticSpellingCorrection(_:))))
        menu.addItem(submenu(spelling))

        let substitutions = NSMenu(title: "Substitutions")
        substitutions.addItem(item("Show Substitutions", #selector(NSTextView.orderFrontSubstitutionsPanel(_:))))
        substitutions.addItem(.separator())
        substitutions.addItem(item("Smart Copy/Paste", #selector(NSTextView.toggleSmartInsertDelete(_:))))
        substitutions.addItem(item("Smart Quotes", #selector(NSTextView.toggleAutomaticQuoteSubstitution(_:))))
        substitutions.addItem(item("Smart Dashes", #selector(NSTextView.toggleAutomaticDashSubstitution(_:))))
        substitutions.addItem(item("Text Replacement", #selector(NSTextView.toggleAutomaticTextReplacement(_:))))
        menu.addItem(submenu(substitutions))

        let speech = NSMenu(title: "Speech")
        speech.addItem(item("Start Speaking", #selector(NSTextView.startSpeaking(_:))))
        speech.addItem(item("Stop Speaking", #selector(NSTextView.stopSpeaking(_:))))
        menu.addItem(submenu(speech))
        return menu
    }

    /// Formatting commands: inline marks, headings, and structured blocks.
    private func formatMenu() -> NSMenu {
        let menu = NSMenu(title: "Format")
        menu.addItem(command("Bold", "bold", "b", [.command]))
        menu.addItem(command("Italic", "italic", "i", [.command]))
        menu.addItem(command("Inline Code", "code", "e", [.command]))
        menu.addItem(.separator())
        menu.addItem(command("Heading 1", "heading.1", "1", [.command, .option]))
        menu.addItem(command("Heading 2", "heading.2", "2", [.command, .option]))
        menu.addItem(command("Heading 3", "heading.3", "3", [.command, .option]))
        menu.addItem(.separator())
        menu.addItem(command("Code Block", "codeblock", "c", [.command, .option]))
        menu.addItem(command("Blockquote", "quote", "b", [.command, .option]))
        menu.addItem(command("Bulleted List", "list.bullet", "u", [.command, .option]))
        menu.addItem(command("Numbered List", "list.number", "o", [.command, .option]))
        return menu
    }

    private func viewMenu() -> NSMenu {
        let menu = NSMenu(title: "View")
        menu.addItem(command("Command Palette", "palette", "p", [.command]))
        menu.addItem(.separator())
        menu.addItem(command("Read Mode", "read", "r", [.control, .shift]))
        menu.addItem(command("Alternates", "alternates"))
        menu.addItem(.separator())
        menu.addItem(command("Overflow", "overflow", "d", [.control, .shift]))
        menu.addItem(command("Review", "review", "c", [.control, .shift]))
        menu.addItem(command("Source", "source", "u", [.control]))
        menu.addItem(.separator())
        menu.addItem(command("Larger Text", "view.fontLarger", "=", [.command]))
        menu.addItem(command("Smaller Text", "view.fontSmaller", "-", [.command]))
        menu.addItem(command("Default Text Size", "view.fontReset", "0", [.command]))
        menu.addItem(.separator())
        menu.addItem(item("Enter Full Screen", #selector(NSWindow.toggleFullScreen(_:)), "f", [.command, .control]))
        return menu
    }

    private func toolsMenu() -> NSMenu {
        let menu = NSMenu(title: "Tools")
        menu.addItem(command("Alternatives", "alternatives", "a", [.control, .shift]))
        menu.addItem(command("AI Alternatives", "ai-alternatives", "g", [.control, .shift]))
        menu.addItem(.separator())
        menu.addItem(command("Ghost or Revive", "ghost", "/", [.control]))
        menu.addItem(command("Stash in Overflow", "stash", "x", [.control, .shift]))
        menu.addItem(.separator())
        menu.addItem(command("The Lab", "lab", "k", [.command]))
        return menu
    }

    private func windowMenu() -> NSMenu {
        let menu = NSMenu(title: "Window")
        menu.addItem(named("minimize", item("Minimize", #selector(NSWindow.performMiniaturize(_:)), "m")))
        menu.addItem(item("Zoom", #selector(NSWindow.performZoom(_:))))
        menu.addItem(.separator())
        menu.addItem(item("Bring All to Front", #selector(NSApplication.arrangeInFront(_:))))
        return menu
    }

    private func helpMenu() -> NSMenu {
        let menu = NSMenu(title: "Help")
        menu.addItem(command("Keyboard Shortcuts", "shortcuts"))
        menu.addItem(item("Welcome Document", #selector(AppDelegate.showWelcome(_:))))
        return menu
    }

    // MARK: Items

    private func submenu(_ menu: NSMenu) -> NSMenuItem {
        let item = NSMenuItem(title: menu.title, action: nil, keyEquivalent: "")
        item.submenu = menu
        return item
    }

    private func item(_ title: String, _ action: Selector, _ key: String = "", _ modifiers: NSEvent.ModifierFlags = [.command]) -> NSMenuItem {
        let item = NSMenuItem(title: title, action: action, keyEquivalent: key)
        if !key.isEmpty { item.keyEquivalentModifierMask = modifiers }
        return item
    }

    /// An item that has the page run one of its commands, in the document in front.
    private func command(_ title: String, _ name: String, _ key: String = "", _ modifiers: NSEvent.ModifierFlags = []) -> NSMenuItem {
        let item = named(name, forDocument(item(title, #selector(AppDelegate.pageCommand(_:)), key, modifiers)))
        item.representedObject = name
        return item
    }

    /// Says which command an item is, so that it shows the key the command has (`show`).
    private func named(_ name: String, _ item: NSMenuItem) -> NSMenuItem {
        item.identifier = NSUserInterfaceItemIdentifier(Self.prefix + name)
        return item
    }

    private func forDocument(_ item: NSMenuItem) -> NSMenuItem {
        item.target = app
        return item
    }
}
