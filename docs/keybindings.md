# Commands, keys and modes

This document covers how to customize shortcuts in **Settings > Shortcuts** or `keybindings.json`, and how the keymap, command table, menu bar, Lab keys and Vim modes work inside the app.

## Customizing keys

Shortcuts can be edited either in **Settings > Shortcuts** (`Cmd+,`) or by hand in:

```text
~/Library/Application Support/Write_On/keybindings.json
```

Both use `keybindings.json` as the single source of truth.

### Editing from Settings > Shortcuts

**Settings > Shortcuts** renders the live command catalog built at runtime by `web/src/keys/catalog.js` from `web/src/keys/defaults.js` and the active keymap, grouped by category across **Global**, **Normal**, **Visual** and **Insert** tabs.

- Click a row's shortcut pill, or focus it with `Tab` and `Up`/`Down` arrows and press `Return` or `Space`, then press the new key. `Escape` cancels recording, `Backspace` clears the binding, and `Shift+Backspace` resets the row to its default. Each row also has Clear and Reset buttons, alongside **Reset All** in the header.
- **Sole file writer:** `JSONCEditor` in `Sources/WriteOn/KeyBindingsEditor.swift` patches `keybindings.json` in place while preserving comments, UTF-8 BOMs, CRLF/LF line endings, trailing commas, unknown commands, custom modes and unknown top-level keys. Before every conflict check or write, `KeyBindings.syncFromDisk()` re-reads `keybindings.json` from disk so external edits are kept, never duplicated, and shown in **Settings** straight away. If the file on disk is not valid JSON or has an unexpected shape, **Settings** refuses to overwrite it until fixed by hand.
- **Conflicts:** recording a key already used in the same mode (or conflicting as a prefix with a multi-key sequence such as `g g`) shows an inline banner naming the conflicting command, with **Cancel** as the default button (`Return` and `Escape` cancel; click **Replace** to move the key).
- **Reserved keys:** keys owned by macOS (`Cmd+Tab`, `Cmd+Space`, ``Cmd+` ``, `Ctrl+Cmd+Q`, `Cmd+Alt+Escape`, `Cmd+Shift+/`, screenshot chords) or fixed menu items (`Cmd+X`, `Cmd+C`, `Cmd+V`, `Cmd+A`, `Cmd+H`, `Cmd+Alt+H`, `Cmd+;`, `Cmd+Shift+;`, `Ctrl+Cmd+F`) are refused with a reason. `Cmd+Q`, `Cmd+W`, `Cmd+,` and `Cmd+M` are reserved for **Quit**, **Close**, **Settings** and **Minimize** and refused on any other command with no Replace offered; those four commands can also never be cleared or left without a key. Plain typing keys without `Ctrl`, `Cmd`, `Alt` or a function key are refused in typing modes (`global`, `insert`), except `Tab` and `Shift+Tab` for yielding commands.
- **File-only features:** multi-key sequences (such as `g g` or `j k`), adding multiple shortcuts to one command, and custom modes outside `global`, `normal`, `visual` and `insert` stay in `keybindings.json`. **Settings** displays existing sequences and multi-key defaults and lets you clear, replace with a single press, or reset them.

### Editing `keybindings.json` by hand

Choose **Write On > Open Keybindings File** (or **Reveal in Finder** in **Settings > Shortcuts**) to create `keybindings.json` with every command and its default bindings commented out. Remove `//` from a line and edit its array:

```jsonc
{
  "keys": {
    "bold": ["Cmd+B"],
    "read": ["Ctrl+Shift+R", "F5"],
    "post": []
  },
  "modes": {
    "insert": { "vim.normal": ["Escape", "j k"] },
    "normal": { "vim.wordForward": ["f"] },
    "visual": { "vim.visualExit": ["Escape", "q"] }
  }
}
```

Rules for `keybindings.json`:

- `keys` edits the `global` table and `modes` edits mode-specific tables (`insert`, `normal`, `visual`, `lab-walk`)
- comments (`//` and `/* ... */`) and trailing commas are allowed
- a single binding may be written as a string (`"read": "F5"`) or an array (`["F5"]`); an empty array (`[]`) unbinds the command
- a command you name gets exactly the keys you write in place of its defaults; commands you omit keep their defaults
- assigning a key to one command removes that key from any default binding that previously held it
- Write On reads the file at launch, when you return to the app, and before any write in **Settings > Shortcuts**; invalid entries (unknown commands, bad chords, duplicate keys or invalid JSON) are reported in an alert while valid entries remain active
- the menu bar, **Settings > Shortcuts**, hover tooltips, Lab button badges and the shortcuts card update to display your active bindings

Standard macOS menu items such as **Cut**, **Copy**, **Paste**, **Select All**, **Hide** and **Enter Full Screen** stay under system bindings, and `Cmd+Q`, `Cmd+W`, `Cmd+,` and `Cmd+M` stay reserved for **Quit**, **Close**, **Settings** and **Minimize**. If a hand-edited entry in `keybindings.json` assigns one of those four chords to another command (in any mode) or leaves **Quit**, **Close**, **Settings** or **Minimize** with no shortcut, Write On ignores that entry on read: the default stays in force, the file on disk is not rewritten, no blocking dialog appears, and **Settings > Shortcuts** shows the problem inline on that row with **Reset** enabled to remove the entry.

### Chord syntax

A chord is one key press written with modifiers joined by `+`, such as `Ctrl+Shift+R`, `Cmd+B`, `Alt+Left`, `Escape` or `F5`:

- modifiers are `Ctrl`, `Cmd`, `Alt` and `Shift` (case-insensitive; `Control`, `Command`, `Meta` and `Option` are also accepted)
- named keys are `Return`, `Escape`, `Tab`, `Space`, `Backspace`, `Delete`, `Up`, `Down`, `Left`, `Right`, `Home`, `End`, `PageUp`, `PageDown` and `F1` to `F12`
- with `Ctrl`, `Cmd` or `Alt`, state `Shift` explicitly (`Ctrl+Shift+/`; `Ctrl+?` parses as the same chord)
- without modifiers, the chord is the typed character itself (`g`, `G`, `$`, `?`), used in non-typing modes
- multi-press sequences separate chords with spaces (`g g`, `d w`, `Ctrl+X Ctrl+S`)

`parseKeys(text)` in `web/src/keys/chord.js` normalizes spellings or throws a descriptive error, and `chordOf(event)` reads a `keydown` event into the same canonical form.

### Built-in global commands

Default global commands defined in `web/src/keys/defaults.js`:

- editing and formatting: `alternatives`, `ai-alternatives`, `alternatives.next`, `alternatives.previous`, `text.tab`, `text.tabBack`, `ghost`, `bold`, `italic`, `stash`, `use`, `undo`, `redo`
- views, Lab, Review and panels: `palette`, `read`, `alternates`, `overflow`, `review`, `review.next`, `review.previous`, `review.apply`, `review.resolve`, `source`, `lab`, `lab.apply`, `lab.walk`, `shortcuts`, `view.fontLarger`, `view.fontSmaller`, `view.fontReset`
- files and sharing: `save`, `save-as`, `open`, `post`
- shell-owned window commands: `new`, `close`, `settings`, `minimize`, `quit`
- Vim toggle: `vim.toggle` (registered in `web/src/features/vim.js`, unbound by default)

## Keymap architecture

Key presses and menu bar clicks flow into one command dispatcher:

```mermaid
flowchart LR
    Key["keydown event"] --> Chord["chordOf() in chord.js"]
    Chord --> Map["keymap (active mode, then global)"]
    Map --> Cmd["commands.run(name)"]
    Menu["Menu bar item (menu.command)"] --> Cmd
```

| Part | Code | Responsibility |
| --- | --- | --- |
| Commands | `web/src/commands.js` | Maps command names to handlers, `enabled` checks and `yields` flags. Knows nothing about keys. |
| Chords | `web/src/keys/chord.js` | Pure chord parsing, formatting and `keydown` conversion. |
| Keymap | `web/src/keys/keymap.js` | Pure per-mode and `global` binding tables plus multi-key sequence state. |
| Defaults | `web/src/keys/defaults.js` | Built-in global command defaults and shortcuts-card labels. |
| Runtime catalog | `web/src/keys/catalog.js` | Pure builder that groups commands from `defaults.js` and `keymap` for **Settings**. |
| The Lab | `web/src/keys/lab.js` | Pure menu navigation transitions, key classification and button badge formatting. |
| Config | `web/src/keys/config.js` | Pure JSONC parser (`plainJSON`, `readConfig`) and commented file template generator. |
| Keyboard listener | `web/src/features/shortcuts.js` | Single `keydown` listener that resolves chords, manages held typing prefixes and updates labels. |
| Native store and writer | `Sources/WriteOn/KeyBindings.swift`, `KeyBindingsEditor.swift` | Reads, syncs and edits `keybindings.json` in place (`JSONCEditor`), enforces reserved/conflict rules (`KeyBindingsRules`) and converts chords into menu key equivalents. |
| Settings UI | `Sources/WriteOn/ShortcutsEditorView.swift`, `SettingsWindowController.swift` | Renders the grouped **Keys** card, captures recorded chords through `SettingsWindow`, and drives conflict and reset flows. |

The running page exposes the registries on `window.writeOn.commands` and `window.writeOn.keys`.

### Registering commands

```js
commands.register('view.fontLarger', () => grow(), { enabled: () => size < MAX });
commands.run('view.fontLarger');
commands.can(name);
commands.has(name);
commands.names();
```

Original commands keep single-word names (`bold`, `save`, `ghost`) for compatibility with user config files. Newer commands use a dotted namespace (`view.fontLarger`, `alternatives.next`, `text.tab`, `lab.apply`, `vim.wordForward`).

Setting `yields: true` lets a key pass through to default browser or editor handling whenever `enabled()` returns `false` (used by Overflow's `use`, `alternatives.next`, `alternatives.previous`, `text.tab`, `text.tabBack`, `lab.apply`, `lab.walk`, the `lab-walk` commands, `vim.normal` and `vim.cancel`). Any command without `yields: true` consumes its key even when disabled.

### Modes and event priority

The keymap holds one table per mode plus `global`. Lookups check the current mode first and fall back to `global`. The default mode is `insert`; enabling Vim mode adds `normal` and `visual` modes (`typing: false`), and **The Lab** registers the `lab-walk` mode table for walk-through buttons.

```js
const { keys, commands } = window.writeOn;

keys.defineMode('normal', {
	typing: false,
	unbound: (chord, event) => false,
});

commands.register('vim.left', () => move(-1));
commands.register('vim.insert', () => keys.setMode('insert'));
keys.keymap.addDefaults('normal', { 'vim.left': ['h', 'Left'], 'vim.insert': ['i'], 'vim.top': ['g g'] });
keys.keymap.addDefaults('insert', { 'vim.normal': ['Escape'] });

keys.setMode('normal');
keys.on(() => paint(keys.mode, keys.keymap.pending));
```

Key constraints for features that add modes or shortcuts:

- overlays take keys before the keymap: context menu, cards, Source view and the Lab popover register capture listeners before `main.js` calls `keys.listen()`, so they consume `Escape` and navigation keys first
- register every command in `main.js` before `keys.load(...)` runs so user entries in `keybindings.json` match known commands
- mode bindings take precedence over `global`: give mode-level `Escape` commands `yields: true` and an `enabled` guard so overlays still close first
- modes apply only inside `#editor`: inputs outside `#editor` (alternatives panel rows and **Overflow**) and non-editor controls (buttons and Source view) resolve `global` shortcuts only
- `document.documentElement.dataset.keys` mirrors the active mode for CSS rules such as `[data-keys='normal'] #editor`
- while a multi-key sequence is in progress (`g` of `g g`), `keys.keymap.pending` holds the prefix; in typing modes, printable prefixes held in `#editor` write back after 400 ms (`PENDING_TIMEOUT_MS`) if not completed
- `unbound(chord, event)` receives keys not matched by any binding, which Vim mode uses for numeric counts (`3w`) and to stop version keys from collapsing a visual selection when the cursor is not on a group
- `keys.perform(name, ...args)` invokes a command with arguments; keyboard presses invoke commands with no arguments

### Menu bar synchronization

`KeyBindings.swift` hands the raw `keybindings.json` text to the page over `keys.get`, and the page returns resolved single-press menu equivalents and the live command catalog over `keys.resolved` (preferring a `Cmd` chord when a command has multiple bindings). `MainMenu.show` updates every item tagged with `command.<name>`. When a change is made in **Settings > Shortcuts**, `KeyBindings` writes `keybindings.json`, updates `MainMenu` and **Settings** synchronously, and emits `keys.changed` to every open window.

For page commands, WebKit delivers key presses to the page before AppKit runs menu shortcuts, so the menu item displays the binding and provides mouse access. For shell-owned commands (`new`, `close`, `settings`, `minimize`, `quit`), a `Cmd` binding runs natively through the menu bar (working even with no window open), while a non-Command binding is intercepted by the page and forwarded via `app.command`.

To add a command to the menu bar, declare it in `Sources/WriteOn/MainMenu.swift` with `command("Title", "name")` and define its default keys in `web/src/keys/defaults.js` or `addDefaults`.

## The Lab

The Lab menu, proposal cards and walk-throughs work completely from the keyboard with Vim mode on or off (`web/src/features/lab.js`, pure logic in `web/src/keys/lab.js`).

- `lab` (`Cmd+K`, global, rebindable) opens and closes the Lab menu from anywhere in the window and leaves read mode. Opening the menu closes any open card or Source view so the menu never sits behind a modal sheet; if the alternatives panel is open, it stays open beside the menu and `Escape` closes the menu first (restoring focus to the panel) before a second `Escape` closes the panel.
- Inside `#labmenu`, the navigation keys are fixed (not rebindable; only `lab` is rebindable for opening and closing the menu). While open, `#labmenu` holds focus (`tabindex="-1"`) and handles keys in the capture phase before the keymap, Vim mode or WebKit: `Ctrl+J` or `Down` and `Ctrl+K` or `Up` move the single lit row across the guide and ideas (shared with pointer hover), `Tab` and `Shift+Tab` step through the trim levels (wrapping at the ends, starting one step from the pending level), `Return` runs the lit row or marked level, and `Escape` or the `lab` key closes the menu and restores focus and selection. Other editing keys and input-method composition are blocked while the menu is open; native app/window shortcuts pass through.
- On `#labcard`, `lab.apply` (`Cmd+Return`, `yields: true`) runs **Ghost all** or **Fix all** and `lab.walk` (`Cmd+Shift+Return`, `yields: true`) starts **Walk through**. Dismissing a non-walking pass card with `Escape` runs in the bubble phase after top overlays, after Vim (leaving `insert` or `visual` mode or cancelling a pending key first, then dismissing from plain `normal` mode or with Vim off) and after the alternatives panel.
- During a walk-through, single-key actions live in the `lab-walk` mode table (capture phase before Vim or the editor, all rebindable): `lab.ghost` (`g`), `lab.revive` (`r`), `lab.next` (`n`), `lab.cancel` (`c`) for trims; `lab.fix` (`f`), `lab.keep` (`k`) for typos; `Escape` returns to the proposal summary. Every button badge reflects your current bindings in `keybindings.json`.

```jsonc
{
  "keys": {
    "lab": ["Ctrl+L"],
    "lab.apply": ["Ctrl+G"],
    "lab.walk": ["Ctrl+W"]
  },
  "modes": {
    "lab-walk": { "lab.ghost": ["x"], "lab.revive": ["k"] }
  }
}
```

## Vim mode

Vim mode (`web/src/features/vim.js`, pure logic in `web/src/doc/vim.js`) is off by default. Turn it on in **Settings** (`Cmd+,`) under **Shortcuts > Vim mode**, or bind `vim.toggle` in `keybindings.json`. **Settings > Shortcuts** also includes a wrapped-line navigation toggle (`j`/`k` moving by visual wrapped lines instead of logical paragraphs).

| Mode | Commands and default keys |
| --- | --- |
| `insert` | `vim.normal` (`Escape`) |
| `normal` motions | `vim.left` (`h`), `vim.down` (`j`), `vim.up` (`k`), `vim.right` (`l`), `vim.wordForward` (`w`), `vim.wordBackward` (`b`), `vim.wordEnd` (`e`), `vim.lineStart` (`0`), `vim.firstNonBlank` (`^`), `vim.lineEnd` (`$`), `vim.top` (`g g`), `vim.bottom` (`G`) |
| `normal` insert entry | `vim.insert` (`i`), `vim.append` (`a`), `vim.insertLineStart` (`I`), `vim.appendLineEnd` (`A`), `vim.openBelow` (`o`), `vim.openAbove` (`O`) |
| `normal` operators and edits | `vim.delete` (`d`), `vim.change` (`c`), `vim.yank` (`y`), `vim.deleteChar` (`x`), `vim.putAfter` (`p`), `vim.putBefore` (`P`), `vim.undo` (`u`), `vim.redo` (`Ctrl+R`), `vim.cancel` (`Escape`) |
| `normal` visual entry | `vim.visual` (`v`), `vim.visualLine` (`V`) |
| `visual` | all motions above, `vim.delete` (`d`, `x`), `vim.change` (`c`), `vim.yank` (`y`), `vim.visual` (`v`), `vim.visualLine` (`V`), `vim.visualExit` (`Escape`), `alternatives.next` (`Tab`), `alternatives.previous` (`Shift+Tab`) |
| `global` | `vim.toggle` (unbound by default) |

Counts (`3w`, `10j`, `2dd`, `d2w`) and doubled operators (`dd`, `cc`, `yy`) reuse the registered motion and operator commands, so rebinding a motion or operator automatically updates combinations.

### Visual mode

Pressing `v` or `V` in normal mode starts a characterwise or linewise selection; pressing the same key again exits visual mode and pressing the other switches selection kind. Motions extend the cursor end with counts. Operators act immediately: `d` (or `x`) and `y` return to normal mode, and `c` enters insert mode.

Because visual mode updates the page's real selection, commands that act on selections (`alternatives`, `ai-alternatives`, `bold`, `italic`, `ghost`, `stash`) operate on the exact visual range and exit visual mode once focus leaves or text changes. Motions are bound separately in `normal` and `visual`.

### Version keys and Tab in the text

`alternatives.next` (`Ctrl+N`) and `alternatives.previous` (`Ctrl+P`) are `global` commands with `yields: true` (`web/src/features/alternatives.js`). They enable whenever no overlay (`source`, `lab` or a card) is open and the caret is on a group with more than one version, with Vim mode on or off. Anywhere else they yield so `Ctrl+N` and `Ctrl+P` move down and up a line as usual.

In Vim `visual` mode, `Tab` and `Shift+Tab` are also bound to `alternatives.next` and `alternatives.previous`. They cycle any single unambiguous alternative group intersecting the visual selection (`groupForSelection` in `web/src/doc/target.js`) and reselect the newly shown version (`alternatives.selecting`). If a visual selection spans multiple overlapping or distinct groups, narrow the selection first; when the selection hits no group, visual mode's `unbound` handler consumes those version keys so `Ctrl+N` does not collapse the selection. To bind `Tab` and `Shift+Tab` to versions in Vim `normal` mode, add a `modes` entry in `keybindings.json`:

```jsonc
{
  "modes": {
    "normal": {
      "alternatives.next": ["Tab"],
      "alternatives.previous": ["Shift+Tab"]
    }
  }
}
```

`text.tab` (`Tab`) and `text.tabBack` (`Shift+Tab`) are `global` commands with `yields: true` (`web/src/features/tab.js`). They enable only when focus is inside `#editor`, `keys.typing` is true (Vim mode off or Vim insert mode) and no Lab menu, Source view or card is open over the page:

- `text.tab` inserts a `\t` character (4 characters wide via `tab-size` on `#editor` and Source view), replacing any selection, as its own undo step
- `text.tabBack` does nothing and keeps focus in `#editor`
- outside `#editor` (panel rows, **Overflow**, Source view, buttons) both yield to standard browser focus movement
- in Vim normal mode, `Tab` does nothing (unbound in a `typing: false` mode)
- to give both keys back to browser focus movement inside `#editor`, unbind them with `"keys": { "text.tab": [], "text.tabBack": [] }`

In normal mode, the caret targets a group when the character under the block cursor belongs to it. In insert mode (or with Vim off), the caret targets a group anywhere from its start edge to its end edge, and tints the group once a key moves the caret there. Closing the alternatives panel or finishing an AI batch started by keyboard places the caret on that group ready for `Ctrl+N` or `Ctrl+P`.

Insert-mode bindings are ignored while Vim mode is off, and printable prefix write-back runs only inside `#editor` (never in **Overflow** or panel rows).
