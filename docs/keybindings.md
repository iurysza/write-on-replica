# Commands, keys and modes

This document covers two topics: how to customize shortcuts in `keybindings.json`, and how the keymap, command table, menu bar and Vim modes work inside the app.

## Customizing keys

Every built-in shortcut can be changed or removed in a hand-edited file:

```text
~/Library/Application Support/Write_On/keybindings.json
```

Choose **Write On > Open Keybindings File** (or open **Settings > Shortcuts** and reveal the file in Finder) to create `keybindings.json` with every command and its default bindings commented out. Remove `//` from a line and edit its array:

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

- `keys` edits the `global` table and `modes` edits mode-specific tables (`insert`, `normal`, `visual`)
- comments (`//` and `/* ... */`) and trailing commas are allowed
- a single binding may be written as a string (`"read": "F5"`) or an array (`["F5"]`); an empty array (`[]`) unbinds the command
- a command you name gets exactly the keys you write in place of its defaults; commands you omit keep their defaults
- assigning a key to one command removes that key from any default binding that previously held it
- Write On reads the file at launch and again whenever you return to the app; invalid entries (unknown commands, bad chords, duplicate keys or invalid JSON) are reported in an alert while valid entries remain active
- the menu bar, hover tooltips and the shortcuts card update to display your active bindings

Standard macOS menu items such as **Cut**, **Copy**, **Paste**, **Hide** and **Enter Full Screen** stay under system bindings.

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
- views and panels: `read`, `alternates`, `overflow`, `source`, `lab`, `shortcuts`, `view.fontLarger`, `view.fontSmaller`, `view.fontReset`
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

| Part | File | Responsibility |
| --- | --- | --- |
| Commands | `web/src/commands.js` | Maps command names to handlers, `enabled` checks and `yields` flags. Knows nothing about keys. |
| Chords | `web/src/keys/chord.js` | Pure chord parsing, formatting and `keydown` conversion. |
| Keymap | `web/src/keys/keymap.js` | Pure per-mode and `global` binding tables plus multi-key sequence state. |
| Defaults | `web/src/keys/defaults.js` | Built-in global command defaults and shortcuts-card labels. |
| Config | `web/src/keys/config.js` | Pure JSONC parser (`plainJSON`, `readConfig`) and commented file template generator. |
| Keyboard listener | `web/src/features/shortcuts.js` | Single `keydown` listener that resolves chords, manages held typing prefixes and updates labels. |
| Native shell | `Sources/WriteOn/KeyBindings.swift` | Reads and creates `keybindings.json` and converts chords into macOS menu key equivalents. |

The running page exposes the registries on `window.writeOn.commands` and `window.writeOn.keys`.

### Registering commands

```js
commands.register('view.fontLarger', () => grow(), { enabled: () => size < MAX });
commands.run('view.fontLarger');
commands.can(name);
commands.has(name);
commands.names();
```

Original commands keep single-word names (`bold`, `save`, `ghost`) for compatibility with user config files. Newer commands use a dotted namespace (`view.fontLarger`, `alternatives.next`, `text.tab`, `vim.wordForward`).

Setting `yields: true` lets a key pass through to default browser or editor handling whenever `enabled()` returns `false` (used by Overflow's `use`, `alternatives.next`, `alternatives.previous`, `text.tab`, `text.tabBack`, `vim.normal` and `vim.cancel`). Any command without `yields: true` consumes its key even when disabled.

### Modes and event priority

The keymap holds one table per mode plus `global`. Lookups check the current mode first and fall back to `global`. The default mode is `insert`; enabling Vim mode adds `normal` and `visual` modes (`typing: false`).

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

- overlays take keys before the keymap: context menu, cards, Source view and the Lab popover register capture listeners before `main.js` calls `keys.listen()`, so they consume `Escape` and arrow navigation first
- register every command in `main.js` before `keys.load(...)` runs so user entries in `keybindings.json` match known commands
- mode bindings take precedence over `global`: give mode-level `Escape` commands `yields: true` and an `enabled` guard so overlays still close first
- modes apply only inside `#editor`: inputs outside `#editor` (alternatives panel rows and **Overflow**) and non-editor controls (buttons and Source view) resolve `global` shortcuts only
- `document.documentElement.dataset.keys` mirrors the active mode for CSS rules such as `[data-keys='normal'] #editor`
- while a multi-key sequence is in progress (`g` of `g g`), `keys.keymap.pending` holds the prefix; in typing modes, printable prefixes held in `#editor` write back after 400 ms (`PENDING_TIMEOUT_MS`) if not completed
- `unbound(chord, event)` receives keys not matched by any binding, which Vim mode uses for numeric counts (`3w`) and to stop version keys from collapsing a visual selection when the cursor is not on a group
- `keys.perform(name, ...args)` invokes a command with arguments; keyboard presses invoke commands with no arguments

### Menu bar synchronization

`KeyBindings.swift` hands the raw `keybindings.json` text to the page over `keys.get`, and the page returns resolved single-press menu equivalents over `keys.resolved` (preferring a `Cmd` chord when a command has multiple bindings). `MainMenu.show` updates every item tagged with `command.<name>`.

For page commands, WebKit delivers key presses to the page before AppKit runs menu shortcuts, so the menu item displays the binding and provides mouse access. For shell-owned commands (`new`, `close`, `settings`, `minimize`, `quit`), a `Cmd` binding runs natively through the menu bar (working even with no window open), while a non-Command binding is intercepted by the page and forwarded via `app.command`.

To add a command to the menu bar, declare it in `Sources/WriteOn/MainMenu.swift` with `command("Title", "name")` and define its default keys in `web/src/keys/defaults.js` or `addDefaults`.

## Vim mode

Vim mode (`web/src/features/vim.js`, pure logic in `web/src/doc/vim.js`) is off by default. Turn it on in **Settings** (`Cmd+,`) under **Shortcuts > Vim mode**, or bind `vim.toggle` in `keybindings.json`.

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

In Vim `visual` mode, `Tab` and `Shift+Tab` are also bound to `alternatives.next` and `alternatives.previous`. They act on the group under the cursor end of the selection and reselect the newly shown version (`alternatives.selecting`). When the cursor end is not on a group, visual mode's `unbound` handler consumes those version keys so `Ctrl+N` does not collapse the selection. To bind `Tab` and `Shift+Tab` to versions in Vim `normal` mode, add a `modes` entry in `keybindings.json`:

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
