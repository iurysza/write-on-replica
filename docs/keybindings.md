# Commands, keys and modes

How a key press becomes something the app does, and how to add to it. For the person
using the app, the README's [Your own keys](../README.md#your-own-keys) says how to change
the keys.

```
key press ─▶ chord ("Ctrl+Shift+R") ─▶ keymap (mode, then global) ─▶ command name ─▶ commands.run
                                                                          ▲
menu bar item ────────────────────────────────────────────────────────────┘
```

| Part | File | What it is |
| --- | --- | --- |
| Commands | `web/src/commands.js` | Names and what they do. Knows nothing of keys. |
| Chords | `web/src/keys/chord.js` | How a key is written, and read off a key event. Pure. |
| Keymap | `web/src/keys/keymap.js` | Keys to commands, a table for each mode. Pure. |
| Defaults | `web/src/keys/defaults.js` | The keys the app comes with. |
| The Lab | `web/src/keys/lab.js` | Menu navigation transitions and button badge formatting. Pure. |
| The file | `web/src/keys/config.js` | Reads `keybindings.json`, and writes the one to start from. Pure. |
| Runtime catalog | `web/src/keys/catalog.js` | Groups commands from `defaults.js` and the active keymap for Settings. Pure. |
| The keyboard | `web/src/features/shortcuts.js` | The one `keydown` listener that asks the keymap. |
| The shell | `Sources/WriteOn/KeyBindings.swift`, `KeyBindingsEditor.swift`, `ShortcutsEditorView.swift` | Where the file is, the menu bar's keys, the sole JSONC writer/rules (`KeyBindingsEditor.swift`), and the Settings ▸ Shortcuts UI. |

The page has all of it as `window.writeOn.commands` and `window.writeOn.keys`.

## Commands

```js
commands.register('view.fontLarger', () => grow(), { enabled: () => size < MAX });
commands.run('view.fontLarger'); // false if there is no such command, or it cannot run now
commands.can(name); commands.has(name); commands.names();
```

A command is a name and a function. The names the app began with are single words
(`bold`, `save`, `ghost`) and stay as they are, since files of keys name them. A new one
says where it belongs: `view.fontLarger`, `vim.wordForward`.

`yields: true` is for a command that holds in one place only (`use`, Overflow's
Ctrl+Return): when it cannot run, its key goes on to whatever else would have it. Any other
command keeps its key from the text whether or not it can run.

## Keys

A chord is one press, written `Ctrl+Shift+R`, `Cmd+B`, `Alt+Left`, `Escape`, `F5`.

- The modifiers are `Ctrl`, `Cmd`, `Alt` and `Shift`. Case does not matter, and `Control`,
  `Command`, `Meta`, `Option` are read too.
- The named keys are `Return`, `Escape`, `Tab`, `Space`, `Backspace`, `Delete`, `Up`,
  `Down`, `Left`, `Right`, `Home`, `End`, `PageUp`, `PageDown`, `F1` to `F12`.
- With Ctrl, Cmd or Alt, the key is the key and Shift is said: `Ctrl+Shift+/`. (`Ctrl+?`
  is read as the same thing.)
- Without them the chord is the character typed, so Shift is in the character: `g`, `G`,
  `$`, `?`. These are for a mode in which typing is not writing.
- Several presses in a row have spaces between them: `g g`, `d w`, `Ctrl+X Ctrl+S`.

`parseKeys(text)` gives a key its one spelling or throws saying what is wrong, and
`chordOf(event)` gives the chord of a `keydown` in the same spelling.

## Modes

The keymap has a table of keys for each mode, and one, `global`, that holds in every mode.
A key is looked up in the table of the mode the keyboard is in, then in `global`. The app
has one mode, `insert`, with nothing in it: all its keys are in `global`.

```js
const { keys, commands } = window.writeOn; // in a feature: initX({ keys, commands, … })

// 1. What the mode is like. typing: false keeps a key that has no command from being written.
keys.defineMode('normal', {
  typing: false,
  unbound: (chord, event) => false, // asked about each key nothing has; true: dealt with
});

// 2. Its commands, and their default keys in it.
commands.register('vim.left', () => move(-1));
commands.register('vim.insert', () => keys.setMode('insert'));
keys.keymap.addDefaults('normal', { 'vim.left': ['h', 'Left'], 'vim.insert': ['i'], 'vim.top': ['g g'] });
keys.keymap.addDefaults('insert', { 'vim.normal': ['Escape'] });

// 3. Going in and out.
keys.setMode('normal');
keys.mode; // 'normal'
keys.on(() => paint(keys.mode, keys.keymap.pending)); // the mode, the keys, or a key part-way changed
```

What to know:

- **What is open over the page has its keys first.** The context menu, the cards, the source
  view and the Lab's menu take Escape (and the menu the arrows and Return) while they are
  open, before the keymap is asked, whatever a mode binds. `main.js` calls `keys.listen()`
  after all of them are made for that reason; a feature that takes keys while open the same
  way (a capture listener on `window` that stops the key) must be made before it too.
- **Register in `main.js` before `keys.load(…)`**, as the features there do. That is where
  the person's file is read, and a command it names has to exist by then.
- A mode's keys win over `global` ones, so `Escape` in `insert` is taken before the panels
  see it. Give a command like that `yields: true` and an `enabled` that says when it is
  wanted, and the key goes on to them the rest of the time.
- The mode holds in the text. In a field of its own (a row of the panel, Overflow, the
  Lab's box) the keyboard is in `insert` whatever the mode, so those are written in as ever.
  A button or the source view that has the keyboard uses `global` keys only too: its Tab,
  Space and Return are its own.
- `document.documentElement.dataset.keys` is the mode, for CSS: `[data-keys='normal'] #editor { … }`.
- While a longer key is part-way (`g` of `g g`), `keys.keymap.pending` is `'g'`. The next
  press completes it, or starts again as a key of its own.
- `unbound` is where a count goes (`3 w`), or anything else that is not one key to one command.
- A command is run with no arguments from a key. `keys.perform(name, ...args)` passes some.

## The person's file

`~/Library/Application Support/Write_On/keybindings.json`, made by
Write On ▸ Open Keybindings File… with every default in it, commented out.

```jsonc
{
  "keys": {
    "bold": ["Cmd+B"],          // these and no others
    "post": [],                 // none
    "read": "F5"                // one may be written without the [ ]
  },
  "modes": {
    "normal": { "vim.left": ["h", "Left"] }
  }
}
```

- `keys` is the `global` table, `modes` the others. Comments and a comma after the last
  entry are allowed.
- A command that is named gets exactly the keys written for it, in place of its defaults.
  One that is not named keeps its defaults.
- A key the person gives to a command is taken from any default that had it.
- What cannot be used (a command that does not exist, a key that is not one, a key given
  twice, a file that is not JSON) is said in a message and left out. The rest holds.

The shell reads the file's text and hands it over (`keys.get`); the page works out the
keys and tells the shell what the menu bar is to show (`keys.resolved`), along with the live
command catalog built from `defaults.js` and the active keymap. When the app comes to the
front (or Settings opens/focuses) and the file has changed, the shell sends the text again
(`keys.changed`) and refreshes Settings.

### Editing from Settings ▸ Shortcuts

Settings ▸ Shortcuts displays the live catalog (`web/src/keys/catalog.js`) grouped by
category across four mode tabs (`Global`, `Normal`, `Visual`, `Insert`). Recording, clearing,
resetting a row, or Reset All edits `keybindings.json` in place using `JSONCEditor` in
`Sources/WriteOn/KeyBindingsEditor.swift` (the sole writer of `keybindings.json`), which
preserves comments, CRLF/LF line endings, trailing commas, unknown commands, custom modes
and extra top-level properties. Before every conflict check or write, Settings re-reads
`keybindings.json` from disk so external edits are kept and never duplicated. If the file on
disk is not valid JSON or has an unexpected shape, Settings refuses to overwrite it until
fixed by hand.

- **Conflicts:** Recording a key already bound in the same mode (or conflicting as a prefix
  with a multi-key sequence like `g g`) shows an inline banner naming the conflicting command
  with **Cancel** (default; Return or Escape cancels) and **Replace**.
- **Reserved keys:** Keys owned by macOS (`Cmd+Tab`, `Cmd+Space`, ``Cmd+` ``, `Ctrl+Cmd+Q`,
  `Cmd+Alt+Escape`, `Cmd+Shift+/`, screenshot chords) or fixed menu items (`Cmd+X/C/V/A`,
  `Cmd+H`, `Cmd+Alt+H`, `Cmd+;`, `Cmd+Shift+;`, `Ctrl+Cmd+F`) are refused with a reason.
  `Cmd+Q`, `Cmd+W`, `Cmd+,` and `Cmd+M` are reserved for their own commands (Quit, Close,
  Settings, Minimize) and refused on any other command with no Replace offered; those four
  commands can also never be cleared or left without a key. Plain typing keys without
  `Ctrl`/`Cmd`/`Alt` or a function key are refused in typing modes (`global`, `insert`),
  except `Tab`/`Shift+Tab` for yielding commands.
- **File-only features:** Multi-key sequences (such as `g g` or `j k`) and adding multiple
  alternate bindings to one command stay in `keybindings.json` (Settings shows them and lets
  you clear, replace with a single press, or reset them to defaults).

## The menu bar

An item shows the key of its command: one press, the one with Command if there are several.
The page still gets a key first, as WebKit lets it, and runs the command. The exceptions
are the commands the shell does itself (`new`, `close`, `settings`, `minimize`, `quit`):
with a Command key that the menu shows, the menu has them, so they work with no window open;
with any other key the page takes it and asks the shell (`app.command`).

To put a command in the menu, add it in `MainMenu.swift` with `command("Title", "name")`.
Its key comes from the keymap, so it is given in `defaults.js` or `addDefaults`, not there.

## Vim mode

Vim mode (`web/src/features/vim.js`, pure logic in `web/src/doc/vim.js`) is built on this
key layer and is off by default. Turn it on in Settings (⌘,) under **Shortcuts ▸ Vim mode**, or bind
the global `vim.toggle` command in `keybindings.json`.

When enabled, it defines the `normal` and `visual` modes (`typing: false`) and registers its commands
before `keys.load(...)`, so every Vim key can be rebound in `keybindings.json`:

| Mode | Commands and default keys |
| --- | --- |
| `insert` | `vim.normal` (`Escape`) |
| `normal` (motions) | `vim.left` (`h`), `vim.down` (`j`), `vim.up` (`k`), `vim.right` (`l`), `vim.wordForward` (`w`), `vim.wordBackward` (`b`), `vim.wordEnd` (`e`), `vim.lineStart` (`0`), `vim.firstNonBlank` (`^`), `vim.lineEnd` (`$`), `vim.top` (`g g`), `vim.bottom` (`G`) |
| `normal` (insert) | `vim.insert` (`i`), `vim.append` (`a`), `vim.insertLineStart` (`I`), `vim.appendLineEnd` (`A`), `vim.openBelow` (`o`), `vim.openAbove` (`O`) |
| `normal` (operators and edits) | `vim.delete` (`d`), `vim.change` (`c`), `vim.yank` (`y`), `vim.deleteChar` (`x`), `vim.putAfter` (`p`), `vim.putBefore` (`P`), `vim.undo` (`u`), `vim.redo` (`Ctrl+R`), `vim.cancel` (`Escape`) |
| `normal` (visual) | `vim.visual` (`v`), `vim.visualLine` (`V`) |
| `visual` | every motion above with the same keys, `vim.delete` (`d`, `x`), `vim.change` (`c`), `vim.yank` (`y`), `vim.visual` (`v`), `vim.visualLine` (`V`), `vim.visualExit` (`Escape`), `alternatives.next` (`Tab`), `alternatives.previous` (`Shift+Tab`) |
| `global` | `vim.toggle` (unbound by default) |

Counts (`3w`, `10j`, `2dd`, `d2w`) and operator doubling (`dd`, `cc`, `yy`) work through
the same commands, so rebinding a motion or operator automatically updates combinations
like `d <motion>`. Example `keybindings.json` entry:

```jsonc
{
  "keys": {
    "vim.toggle": ["Ctrl+Shift+V"]
  },
  "modes": {
    "insert": { "vim.normal": ["Escape", "j k"] },
    "normal": { "vim.wordForward": ["f"] },
    "visual": { "vim.visualExit": ["Escape", "q"] }
  }
}
```

### Visual mode

`v` and `V` in normal mode start a selection by character or by line; in visual mode the
same key ends it and the other changes its kind. A motion moves the cursor end, with counts
as in normal mode. An operator acts on the selection at once and the mode is over: `d` and
`y` return to normal mode, `c` goes to insert. The selection is the page's own, so every
command that acts on a selection (`alternatives`, `ai-alternatives`, `bold`, `ghost`,
`stash`) acts on exactly it, and the mode ends when one of them takes the keyboard or
changes the text. A motion is bound in `normal` and in `visual` separately: a key changed in
one is not changed in the other.

### Ctrl+N and Ctrl+P on a group

`alternatives.next` (`Ctrl+N`) and `alternatives.previous` (`Ctrl+P`) are `global` commands
with `yields: true`. They are enabled only while the caret is on a group that has another
version, with nothing open over the page; the rest of the time the keys go on to do what
they do (down and up a line in the text). Tab is not theirs: in the text it types a tab
(below), and in normal mode it does nothing. Only the `visual` table gives them `Tab` and
`Shift+Tab` as well, and there they
act on the group under the cursor end of the selection; visual mode then selects that group
as it now reads (`alternatives.selecting`, in features/alternatives.js). With the cursor on
no group, visual mode keeps the keys of the two commands from the text, so the selection
stays as it is. A `modes` table of the person's own gives Tab to them in another mode:
`"modes": { "normal": { "alternatives.next": ["Tab"], "alternatives.previous": ["Shift+Tab"] } }`.

`text.tab` (`Tab`) and `text.tabBack` (`Shift+Tab`) are `global` commands with
`yields: true` too (features/tab.js). They are enabled only while the keyboard is in the
text and typing is writing: Vim mode off, or its insert mode, with no card over the page.
`text.tab` writes a tab character in place of the selection, as one step to undo;
`text.tabBack` does nothing, which keeps the keyboard in the text. Everywhere else (a row
of the panel, Overflow, the Lab's box, the source view, a button) they are not enabled and
the two keys are the browser's, which moves to the next control or the one before. In
normal mode Tab does nothing, as any key without a command does there, and the `visual`
table has the two keys for versions. Neither is on the card of shortcuts: they are typing,
like Return. A tab is four characters wide (`tab-size` on `#editor` and on the source
view). `"keys": { "text.tab": [], "text.tabBack": [] }` gives both keys back to the browser.
In normal mode the caret is on a group when the character under it is in one; as a line
(insert mode, or Vim mode off) from the group's one edge to the other. That group is tinted
as the one under the pointer is, once a key has moved the caret there. After the panel or an AI batch started from the keyboard,
the caret is put on the group it was for.

`vim.normal` and `vim.cancel` register with `yields: true` so Escape still closes open
panels, menus, cards, source view and Lab popovers/walkthroughs first. Fields outside
`#editor` (panel rows and Overflow) use global shortcuts only and stay in insert typing.
In `#editor` during a typing mode like `insert`, a printable key that starts a multi-key
sequence (such as `j` in `j k`) is written back if the next key does not complete the
sequence or after a short pause, and insert-mode bindings are ignored while Vim mode is
off. Only `#editor` writes held keys back; a `global` sequence starting with a plain
letter is not written back in other fields such as Overflow or panel rows.

## The Lab

The Lab menu and cards work completely from the keyboard with Vim mode on or off:

- `lab` (`Cmd+K`, global, rebindable) opens and closes the Lab menu from anywhere in the
  window (and leaves read mode). Opening the menu closes any open card or Markdown/Source
  view so the menu never sits behind a modal sheet; if the alternatives panel is open, the
  panel stays open beside the menu and `Escape` closes the menu first (returning focus to
  the panel) before a second `Escape` closes the panel.
- While `#labmenu` is open, it takes focus (`tabindex="-1"`) so input methods and dead keys
  cannot type into the text behind it, and its capture listener handles keys before the
  keymap, Vim mode or WebKit. The in-menu keys are fixed (not rebindable): `Ctrl+J` / `Down`
  and `Ctrl+K` / `Up` move the single lit row through the guide and six ideas (shared with
  pointer hover), `Tab` / `Shift+Tab` move along the five trim levels (wrapping at the ends,
  starting one step from the pending level), `Return` runs the lit row or marked level, and
  `Escape` (or the `lab` key) closes and restores focus and selection. Other editing keys
  and composing keystrokes are blocked while the menu is open.
- On `#labcard`, `lab.apply` (`Cmd+Return`, `yields: true`) runs Ghost all / Fix all and
  `lab.walk` (`Cmd+Shift+Return`, `yields: true`) starts Walk through. Dismissing a
  non-walking pass card with `Escape` runs in the bubble phase after top overlays, after Vim
  (so `Escape` still leaves `insert` or `visual` mode or cancels a pending key first, and
  dismisses the pass only from plain `normal` mode or with Vim off), and after the
  alternatives panel.
- During a walk-through, single-key actions live in the `lab-walk` mode table and are taken
  in the capture phase before Vim or the editor: `lab.ghost` (`g`), `lab.revive` (`r`),
  `lab.next` (`n`), `lab.cancel` (`c`) for trims; `lab.fix` (`f`), `lab.keep` (`k`) for
  typos; `Escape` returns to the proposal summary. Each button displays its current binding
  from `keybindings.json`.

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
