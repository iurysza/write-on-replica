# Commands, keys and modes

This document covers how to customize shortcuts in **Settings > Shortcuts** or `keybindings.json`, and how the keymap, command table, menu bar, Lab keys and Vim modes work inside the app.

## Customizing keys

Shortcuts can be edited either in **Settings > Shortcuts** (`Cmd+,`) or by hand in:

```text
~/Library/Application Support/Write_On/keybindings.json
```

Both use `keybindings.json` as the single source of truth.

### Editing from Settings > Shortcuts

**Settings > Shortcuts** renders the live global app command catalog built at runtime by `web/src/keys/catalog.js` from `web/src/keys/defaults.js` and the active keymap, grouped by category. Vim mode motions are standard and not edited from Settings (the **Vim mode** and **Move by wrapped lines** toggles stay in the Vim card above).

- Click a row's shortcut pill, or focus it with `Tab` and `Up`/`Down` arrows and press `Return` or `Space`, then press the new key. `Escape` cancels recording, `Backspace` clears the binding, and `Shift+Backspace` resets the row to its default. Each row also has Clear and Reset buttons, alongside **Reset All** in the header.
- **Sole file writer:** `JSONCEditor` in `Sources/WriteOn/KeyBindingsEditor.swift` patches `keybindings.json` in place while preserving comments, UTF-8 BOMs, CRLF/LF line endings, trailing commas, unknown commands, custom modes and unknown top-level keys. Before every conflict check or write, `KeyBindings.syncFromDisk()` re-reads `keybindings.json` from disk so external edits are kept, never duplicated, and shown in **Settings** straight away. If the file on disk is not valid JSON or has an unexpected shape, **Settings** refuses to overwrite it until fixed by hand.
- **Conflicts:** recording a key already used in the same mode (or conflicting as a prefix with a multi-key sequence such as `g g`) shows an inline banner naming the conflicting command, with **Cancel** as the default button (`Return` and `Escape` cancel; click **Replace** to move the key).
- **Reserved keys:** keys owned by macOS (`Cmd+Tab`, `Cmd+Space`, ``Cmd+` ``, `Ctrl+Cmd+Q`, `Cmd+Alt+Escape`, `Cmd+Shift+/`, screenshot chords) or fixed menu items (`Cmd+X`, `Cmd+C`, `Cmd+V`, `Cmd+A`, `Cmd+H`, `Cmd+Alt+H`, `Cmd+;`, `Cmd+Shift+;`, `Ctrl+Cmd+F`) are refused with a reason. `Cmd+Q`, `Cmd+W`, `Cmd+,` and `Cmd+M` are reserved for **Quit**, **Close**, **Settings** and **Minimize** and refused on any other command with no Replace offered; those four commands can also never be cleared or left without a key. Plain typing keys without `Ctrl`, `Cmd`, `Alt` or a function key are refused in typing modes (`global`, `insert`), except `Tab` and `Shift+Tab` for yielding commands.
- **File-only features:** multi-key sequences (such as `g g` or `j k`), adding multiple shortcuts to one command, and mode-specific `"modes"` overrides (`normal`, `visual`, `insert`, `lab-walk`) stay in `keybindings.json` for backwards compatibility. **Settings** edits global app shortcuts and leaves hand-edited `"modes"` entries untouched.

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
- views, Lab, Review and panels: `palette`, `read`, `alternates`, `overflow`, `review`, `review.next`, `review.previous`, `review.apply`, `review.resolve`, `review.copySkill`, `source`, `lab`, `lab.apply`, `lab.walk`, `shortcuts`, `view.fontLarger`, `view.fontSmaller`, `view.fontReset`
- files and sharing: `save`, `save-as`, `open`, `post`
- shell-owned window commands: `new`, `close`, `settings`, `minimize`, `quit`
- Vim toggle: `vim.toggle` (registered in `web/src/features/vim.js`, unbound by default)


## The Lab shortcuts

- `Cmd+K` (`lab`): open or close the Lab menu. Inside the menu: `Ctrl+J`/`Ctrl+K` or `Up`/`Down` move rows, `Tab`/`Shift+Tab` cycle trim levels, `Return` runs, `Escape` closes.
- On proposal cards: `Cmd+Return` (`lab.apply`) runs **Ghost all** / **Fix all**; `Cmd+Shift+Return` (`lab.walk`) starts **Walk through**.
- During walk-through (`lab-walk` mode): `g` (`lab.ghost`), `r` (`lab.revive`), `n` (`lab.next`), `c` (`lab.cancel`) for trims; `f` (`lab.fix`), `k` (`lab.keep`) for typos; `Escape` returns to summary.

## Vim mode

Turn Vim mode on in **Settings** (`Cmd+,`) under **Shortcuts > Vim mode**, or bind `vim.toggle` in `keybindings.json`. **Settings > Shortcuts** also includes a wrapped-line toggle (`j`/`k` by visual wrapped lines).

| Mode | Commands and default keys |
| --- | --- |
| `insert` | `vim.normal` (`Escape`) |
| `normal` motions | `vim.left` (`h`), `vim.down` (`j`), `vim.up` (`k`), `vim.right` (`l`), `vim.wordForward` (`w`), `vim.wordBackward` (`b`), `vim.wordEnd` (`e`), `vim.lineStart` (`0`), `vim.firstNonBlank` (`^`), `vim.lineEnd` (`$`), `vim.top` (`g g`), `vim.bottom` (`G`) |
| `normal` insert entry | `vim.insert` (`i`), `vim.append` (`a`), `vim.insertLineStart` (`I`), `vim.appendLineEnd` (`A`), `vim.openBelow` (`o`), `vim.openAbove` (`O`) |
| `normal` operators and edits | `vim.delete` (`d`), `vim.change` (`c`), `vim.yank` (`y`), `vim.deleteChar` (`x`), `vim.putAfter` (`p`), `vim.putBefore` (`P`), `vim.undo` (`u`), `vim.redo` (`Ctrl+R`), `vim.cancel` (`Escape`) |
| `normal` visual & versions | `vim.visual` (`v`), `vim.visualLine` (`V`), `alternatives.next` (`Tab`), `alternatives.previous` (`Shift+Tab`) |
| `visual` | all motions above, `vim.delete` (`d`, `x`), `vim.change` (`c`), `vim.yank` (`y`), `vim.visual` (`v`), `vim.visualLine` (`V`), `vim.visualExit` (`Escape`), `alternatives.next` (`Tab`), `alternatives.previous` (`Shift+Tab`) |
| `global` | `vim.toggle` (unbound by default) |

Counts (`3w`, `10j`, `2dd`, `d2w`) and doubled operators (`dd`, `cc`, `yy`) reuse the registered motion and operator commands, so rebinding a motion or operator automatically updates combinations.


### Visual mode and version cycling

- `v` / `V` start characterwise or linewise visual selection; operators (`d`, `x`, `c`, `y`) and selection commands (`alternatives`, `ai-alternatives`, `bold`, `italic`, `ghost`, `stash`) act on the selection.
- `Ctrl+N` / `Ctrl+P` cycle versions when the caret is on an alternative group (and yield to normal cursor movement elsewhere). In Vim `normal` and `visual` modes, `Tab` / `Shift+Tab` also cycle versions on an underlined group (or a single intersected group in visual mode).
- `Tab` inserts a literal tab inside the editor when Vim is off or in insert mode (unbind `text.tab` / `text.tabBack` to restore browser focus movement).
