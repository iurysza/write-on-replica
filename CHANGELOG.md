# Changes

What each release of Write_On changed, newest first. Version numbers follow
[Semantic Versioning](https://semver.org). A change waits under "Unreleased" until the
release that brings it.

## Unreleased

- Added a repo agent skill (`skills/writeon/SKILL.md`, also bundled in `Contents/SharedSupport/skills/writeon/`) teaching coding agents how to inspect drafts and leave review comments/suggestions via the `writeon` CLI, plus a **Skill** button in the Review sidebar header and a **Review: Copy Agent Skill** Command Palette action (`review.copySkill`) that copies short `npx skills add` setup instructions.
- Bound `Ctrl+D` and `Ctrl+U` in **Vim Normal and Visual modes** to half-page scroll down and up
  (keeping `Ctrl+U` available for **Markdown Source** in Insert mode, when Vim is off, or to close
  the Source view).
- Improved **Alternatives** side-pane keyboard ergonomics:
  - Pressing the **Alternatives** shortcut (`Ctrl+Shift+A`) again while the side pane is open now toggles it closed.
  - Generating **AI Alternatives** (`Ctrl+Shift+G`) no longer auto-closes the side pane when suggestions finish streaming in Vim Normal or Visual mode.
  - Pressing `Tab` / `Shift+Tab` while the Alternatives side pane is focused now cycles cleanly across **Word**, **Sentence**, and **Paragraph** scopes.
- Added **Command-Only Rich Formatting (Stage 1)** so `#editor` stays free of raw Markdown syntax clutter while `.md` files on disk and the **M↓ Markdown** export emit clean standard Markdown:
  - Disabled typing auto-triggers (`# ` heading promotion and `**word**` / `*word*` auto-emphasis) so literal typed Markdown characters stay plain prose unless invoked via a command, and escaped literal syntax (`# `, `> `, `- `, `1. `, ```` ``` ````, `` `code` ``, `**bold**`, `*italic*`) on `.md` save so reopening preserves them as plain text.
  - Extended the flat `<p>` document model with inline `code` marks (`<code>`) and `code`, `quote`, `ul`, and `ol` block kinds alongside headings and paragraphs, with `toggleHeading` / `toggleBlockKind` helpers, smart Return continuation and empty-line exit, and Backspace-at-offset-0 demotion while keeping 1:1 character offsets for Alternatives, Ghosting, Review, Lab, and Vim.
  - Added theme-aware typography and styling across all 12 themes and translucent windows: scaled H1-H6 heading hierarchy, inline code chips, seamlessly merged rounded multi-line code blocks, continuous left-rail blockquotes, and pure-CSS hanging bullets and sequential numbered lists (`::before` + CSS counters) with zero characters inserted into text nodes.
  - Registered **Inline Code** (`Cmd+E`), **Heading 1-3** (`Cmd+Alt+1`/`2`/`3`), **Code Block** (`Cmd+Alt+C`), **Blockquote** (`Cmd+Alt+B`), **Bulleted List** (`Cmd+Alt+U`), and **Numbered List** (`Cmd+Alt+O`) across the **Format** menu, **Cmd+P** Command Palette, Keyboard Shortcuts card, and **Settings ▸ Shortcuts**.
- Added live search and **By Key** shortcut lookup to **Settings ▸ Shortcuts**:
  - A native `NSSearchField` (`Cmd+F` on the Shortcuts tab) filters commands live by label, group name, command ID, and bound shortcuts in canonical (`Cmd+B`, `Ctrl+/`, `Shift+Tab`) or macOS symbol (`⌘B`, `⌃/`, `⇧⇥`) form, hiding empty groups and showing `"No matching shortcuts."` when none match.
  - A **By Key** toggle captures any key chord (including `Cmd+W`, `Cmd+Q`, `Cmd+K`, `Ctrl+/`, `Tab`, and `Shift+Tab` without closing Settings, firing menus, or moving focus) to list every command bound to that chord, displays the pressed shortcut badge, shows `"No command bound to <key>."` when unbound, and stays armed for repeat lookups until Escape, toggling off, focusing search, starting row recording, switching tabs, or resigning key.
  - Modeled filter/capture state and the 5-step Escape priority ladder (cancel row recording, disarm By Key, clear active filter, cancel conflict banner, close Settings) as pure Swift state-machine transitions (`ShortcutsFilterState` / `ShortcutsEscape`) with full Swift unit and UI test coverage.
- Fixed multi-line and multi-paragraph characterwise selection rendering in `#underlay`: selection
  highlights now measure clamped `Text` node sub-ranges instead of raw cross-block
  `Range.getClientRects()` boxes so WebKit no longer leaks full-width `<p>` containers, double-tinted
  nested boxes, or blank `<p><br></p>` bars, and multi-line inline selections render as a calm,
  borderless flush wash with rounded outer corners while single-line pills and Vim Visual Line (`V`)
  unified editorial frames remain intact.
- Enabled **The Lab** hints, highlight, tooltip, and bottom-bar actions (`Return` / `Shift+Return`)
  in **Vim Normal mode** whenever the block caret is on a marked passage, typo, or trim cut
  (matching Visual mode while keeping Insert mode untouched).
- Refactored all 33 Swift and web state machines into explicit typed modules with pure transition
  functions, migrated `web/src/` to 100% strict TypeScript (Bun bundle + Deno typecheck +
  zero-finding Oxlint anti-slop enforcement), and added Swift/JS bridge parity and regression tests.
- Bound `Tab` and `Shift+Tab` to cycle alternatives in **Vim Normal mode** as well as Visual mode
  when the block caret is on an underlined group (keeping `Tab` as a literal tab in Insert mode and
  leaving focus in the editor when pressed off a group in Normal mode).
- Pressing `Escape` in **Settings** now closes the Settings window (after cancelling any active
  shortcut recording, conflict banner, open sheet, or IME composition first).
- UI copy polish, redesigned modal cards, Global-only Shortcuts editor, and UI font size setting:
  - Tightened chrome copy to crisp macOS-style labels and single-line captions across Settings (General, Appearance, AI, Shortcuts), Command Palette, Keyboard Shortcuts card, The Lab menu/guide/hints, context menu, and menus while preserving all command IDs and `keybindings.json` schema.
  - Removed Vim Normal / Visual / Insert mode tabs and Vim keybinding editing from **Settings ▸ Shortcuts** ("Vim is Vim") while keeping the **Vim mode** and **Move by wrapped lines** toggles and full backwards compatibility for existing `keybindings.json` mode entries.
  - Redesigned **The Lab** guide card and **Keyboard Shortcuts** card with a clean UI font stack, header with clickable `Esc` keycap pill, structured sections (**Proofread**, **Mark**, **Trim**), compact rows, and a single callout footer stating the no-rewrite promise, styled exclusively with CSS custom properties from `base.css`.
  - Added a persisted **UI font size** setting (**Small**, **Default**, **Large**) under **Settings ▸ Appearance ▸ Interface** that scales all web chrome (cards, Lab menu/card/tip, Command Palette, Review sidebar, Overflow, Alternatives panel, Source view, context menu, tooltips, word count, and Vim mode badge) across open windows without affecting editor prose size.

- Context audit & mechanical invariant enforcement: converted prose rules into executable static checks in `scripts/lint.mjs` (reduced-motion CSS coverage, keyboard/overlay wiring order and capture-phase `isComposing` guards, CLI read/review allowlist and `0600` socket permissions, `FileStore.ioQueue` `diskKnownText` discipline, WebKit/browser/asset/update trust boundaries, and APFS case-insensitivity safety) plus Swift/JS parity unit tests (`tests/unit/settings-parity.test.js`), fixed five drift bugs caught by those checks (four missing `isComposing` guards and missing reduced-motion CSS in `editor.css`), and pruned dead agent-facing prose following a blinded 18-run ablation eval.

- Fixed **The Lab ▸ Fix punctuation and typos** rejecting valid multi-word typo fixes (such as
  `"take a back"` → `"taken aback"` and context-quoted variants) and pure punctuation/capitalization
  fixes under the old word-diff cap, tightened the typo prompt to prefer minimal spans, and
  separated rejection reasons (`unmatched`, `rewrite`, `noChange`) so the Lab card no longer blames
  unmatched quotes when fixes were rejected as rewrites or no-ops.
- Vim visual mode support for **The Lab**, plus a typo-fix punctuation bug fix:
  - Fixed a bug in **The Lab**'s typo walk-through where fixes that only add or change boundary punctuation (such as `increased` → `increased.`) kept their mark alive and looped on repeated `f` presses. Fixed marks are now retired explicitly by ID, and boundary punctuation edits on typo marks also clear stale marks when edited by hand.
  - While a Lab proposal (marks, typos or trims) is active in Vim visual mode (`v` / `V`), selecting or landing a single character on a highlighted passage automatically focuses it, opens its tooltip above the passage, shows its reason or fix in the Lab card, and adds contextual bottom-bar actions with key badges: `Return` runs **Dismiss** (marks), **Fix** (typos) or **Revive** / **Cut again** (trims), and `Shift+Return` runs **Keep** (typos). Pressing `Escape` continues to leave visual mode first without closing the Lab pass.
- Added repository-level agent guidance (`AGENTS.md`), zero-dependency static checks
  (`npm run lint` / `scripts/lint.mjs`, wired into `scripts/check.sh`), automatic `swiftc`
  fallback in `scripts/build-app.sh` for CLT SwiftPM manifest-link failures, and updated
  documentation and verification skill references (`README.md`, `docs/keybindings.md`,
  `docs/development.md`, `.agents/skills/verify-write-on/`).
- Added a read-and-review-only local `writeon` CLI (`Sources/WriteOnCLI`, bundled at
  `Write_On.app/Contents/SharedSupport/bin/writeon`) and Unix-domain socket control server
  (`~/Library/Application Support/Write_On/control.sock`, mode `0600`) paired with a native
  **Review** sidebar (`Ctrl+Shift+C`, **View ▸ Review**) for document-level comments,
  right-margin paragraph annotations, inline quote highlights, and in-place suggestions.
  Review highlights draw in `#underlay` without mutating `#editor` DOM, stay theme-aware across
  all 12 themes, pulse on arrival/focus with reduced-motion support, sync with clicks and
  keyboard navigation (`Ctrl+Shift+]`, `Ctrl+Shift+[`, `Ctrl+Shift+Return`, `Ctrl+Shift+E`),
  and apply suggestions in place as normal undoable `Cmd+Z` edits completely separate from
  Alternatives. Review notes persist inside `<!-- write_on {...} -->` only when non-empty and
  never leak into Readable source view, Markdown export, or Post to X.
- Scoped passes in **The Lab**: select 10 or more non-ghosted words (by mouse, `Shift`+arrows, or
  Vim `v`/`V` visual mode) before opening **The Lab** (`Cmd+K`, **LAB** button, or Command Palette)
  to scan, query the AI, trim, mark, and fix typos strictly inside the selected passage. The Lab
  popover shows a compact **Selection** / **Whole piece** toggle (`Left`/`Right` or click) when text
  is selected, defaulting to **Selection** at 10+ words and disabling **Selection** with a word-count
  hint below 10 words, while staying hidden on a collapsed caret. Scoped passes sweep the scan line
  only over the selected text bounds, display a **Selection** badge on the Lab card, count trim
  percentages against the selected word total, isolate trim cache keys by block/offset range,
  preserve active pass scope when switching trim levels, and leave all surrounding text untouched.
- Added a `Cmd+P` Command Palette (**View ▸ Command Palette**) for triggering any command from
  anywhere in the window (Read mode, Normal/Insert/Visual Vim modes, Overflow, or over open
  cards and popovers). Commands pull dynamically from the live keymap catalog with live active
  shortcut badges, fuzzy/prefix/substring ranking with matched-character highlighting, session
  MRU recency, dimmed discovery rows for unavailable actions, contextual Lab pass actions when
  active, and exact focus, caret, Overflow and Vim visual selection preservation on Escape and
  command execution.
- Refined UI motion and reduced-motion accessibility across panels, popovers, tooltips,
  themes, Settings, and AI flows: shared strong ease-out and drawer curves (`--ease-out`,
  `--ease-in-out`, `--ease-drawer`), faster asymmetric drawer exits, interruptible
  origin-aware Lab popover and context menu transitions, instant subsequent toolbar
  tooltips, subtle `:active` button press feedback, crisper 130ms alternative swaps,
  feathered Lab scan beam, smooth trim/ghost/hover opacity transitions, reading-order Lab
  mark arrival pulses, AI alternative completion dot pulse, smooth light/dark theme
  transitions (including native translucent window tint), subtle Settings section
  crossfade, and `prefers-reduced-motion` support across CSS, JS, and AppKit while keeping
  high-frequency keyboard actions instant.
- Vim mode's fixed block caret now stays visible in Normal and Visual mode even when Read mode
  is on, with a crisp visual-mode frame above selections across all themes. In Vim visual
  mode, `Tab`, `Shift+Tab`, `Ctrl+N` and `Ctrl+P` now cycle any single alternative group
  intersecting the selection (single-character `v`, partial overlaps, plain text enclosing one
  group, or `V` on a line with one group), requiring exact full-text selection only when two or
  more groups overlap.
- Adjustable writing column width in **Settings ▸ Appearance ▸ Text**. Choose from Narrow
  (600 px), Compact (680 px), Usual (780 px), Wide (920 px), Wider (1120 px) or Full (window
  width inside the gutters). Width changes sync live across every open window, persist across
  relaunches, and immediately relayout alternative marks, the Vim block caret and Source view.
- Optional Vim visual-line vertical navigation in **Settings ▸ Shortcuts ▸ Vim** (**Move by
  wrapped lines**, off by default). When enabled, `j` and `k` (with counts) step one visual
  wrapped line at a time in Normal and Visual character mode while keeping preferred horizontal
  position across wrapped lines and stepping cleanly across paragraph boundaries; Visual Line
  (`V`) and linewise operators (`dj`, `dk`, `yj`, `cj`) continue to act on whole paragraphs.
  Syncs live across open windows and persists across relaunches.
- Themes and a translucent window background in **Settings ▸ Appearance**. Pick Light, Dark
  or Match system, with one colour theme for light (Write On Light, Catppuccin Latte,
  Gruvbox Light, Solarized Light, Tokyo Night Light) and one for dark (Write On, Catppuccin
  Mocha, Gruvbox Dark, Nord, Rosé Pine, Solarized Dark, Tokyo Night). The default dark look
  stays unchanged when nothing is chosen. Each theme is a single JSON file in `web/themes/`
  (adding one takes one file and no other code); missing or broken theme files fall back to
  the usual palette and say so in Settings. A translucent, blurred window background (off
  by default) with a strength slider lets the desktop show through while keeping text
  readable at every strength. Changes apply across every open window and survive relaunch.
- Keybindings can now be customized directly in **Settings ▸ Shortcuts**. Commands are
  grouped from the live keymap (including per-mode Vim bindings under Global, Normal, Visual
  and Insert tabs). Click a row (or use Tab, arrow keys, Return/Space, Escape, Backspace and
  Shift+Backspace) to record a new key, clear it, or reset one row or all. Conflicts prompt
  with Cancel as the default button; keys owned by macOS or fixed menu items plus `Cmd+Q`,
  `Cmd+W`, `Cmd+,` and `Cmd+M` on other commands are refused with a reason, and Quit, Close,
  Settings and Minimize always keep a shortcut. Hand-edited entries in `keybindings.json`
  that assign `Cmd+Q`, `Cmd+W`, `Cmd+,` or `Cmd+M` to another command or leave Quit, Close,
  Settings or Minimize without a key are ignored on read without rewriting the file or
  showing a blocking dialog: defaults stay in force and **Settings ▸ Shortcuts** notes the
  problem inline on the row with Reset enabled. Changes re-read `keybindings.json` before
  writing, preserve comments, line endings, UTF-8 BOMs and unknown entries, apply at once
  across all open windows and the menu bar, and stay in step with hand edits.
- The Lab is completely keyboard driven. ⌘K opens and closes the Lab menu from anywhere in
  the window (and leaves read mode). In the menu, Ctrl+J/Ctrl+K or ↑/↓ move through the
  guide and ideas, Tab and Shift+Tab move along the trim levels (wrapping at the ends),
  Return runs the lit choice, and Esc closes and puts the caret back in the text. Every
  button on the Lab card and walk-through shows its key: ⌘↵ for Ghost all / Fix all
  (`lab.apply`), ⇧⌘↵ for Walk through (`lab.walk`), Esc to cancel or step back, and
  `g`/`r`/`n`/`c` (`f`/`k`/`Esc` for typos) during a walk-through. Works the same with Vim
  mode on or off, and every command can be rebound in `keybindings.json`.
- Auto Save. Every document now saves automatically as you type (debounced so typing stays
  fast, and flushed on window close, quit, focus loss and Mac sleep), with no "Save?" prompt
  on close or quit. Untitled documents live in `~/Library/Application Support/Write_On/Drafts`
  and reopen on the next launch; closing a non-empty untitled window on purpose keeps it
  reachable under File ▸ Open Recent ▸ Drafts, while closing an empty untitled window discards
  it. File-backed documents auto-save atomically back to their file; if the file changed
  outside Write On, was deleted, cannot be written, or opened with unreadable saved versions
  (`write_on` record), the file on disk is left untouched and edits are kept in `Drafts` with
  a non-blocking note until you save by hand (after which auto-save resumes). Cmd+S and Save
  As remain optional, and the window edited dot and Save icon clear once edits are persisted.
- The font of the text can be changed: Settings ▸ Appearance ▸ Font. A short list (IBM Plex
  Mono, SF Mono, New York, Charter, Iowan Old Style, SF Pro, Avenir Next), then Other… for
  any font on the Mac, with a search field. The piece, its versions in the panel, Overflow
  and the Markdown view follow; menus and buttons do not. It is kept between launches, every
  window follows, and a font that is no longer on the Mac falls back to IBM Plex Mono.
- Settings is laid out anew: a sidebar of four sections (General, Appearance, AI, Shortcuts)
  and grouped cards, in the system's light or dark. Every setting there was is still there.
  Shortcuts says where `keybindings.json` is and reveals it in Finder.
- The marks of alternatives are always on when the app opens. The three-dots button at the
  top hides the underlines and dots, and "off" used to be remembered from one launch to the
  next: text with alternatives then looked like plain text, with only the caret's tint on
  it. The button now holds for its window, until the window closes. An "off" stored by an
  earlier version is ignored.
- Alternatives by keys alone. With the caret on anything underlined, the text is tinted,
  Ctrl+N shows its next version and Ctrl+P the one before, with Vim mode on or off. In plain
  text the two keys go down and up a line, as before. Tab is not a key for versions, except
  in Vim's visual mode, where Tab and Shift+Tab go through the versions of the group under
  the cursor end of the selection. Both are commands (`alternatives.next`,
  `alternatives.previous`) whose keys can be changed, for one mode or for all.
- Tab types a tab in the text. It used to move the keyboard out of the text to the next
  control and type nothing. Now, with Vim mode off or in its insert mode, Tab writes a tab
  character, four characters wide, in place of the selection if there is one; one undo
  takes it away, and the keyboard stays in the text. Shift+Tab types nothing there and the
  keyboard stays too. Outside the text (the panel, Overflow, the M↓ card, buttons) both keys
  move between controls as before. In Vim's normal mode Tab does nothing. The tab is kept
  in the saved file, when the file is opened again, in the M↓ card and in what is copied.
  Both are commands (`text.tab`, `text.tabBack`) whose keys can be changed.
- A tab or spaces typed at the start of a line are kept in the Markdown tab of the M↓ card,
  in its Copy and in Post to X and LinkedIn. They used to be cut off there (the saved file
  always had them). Only the gap that ghosted words leave at the start of a line is closed.
- Vim mode's block caret is one character wide on the first letter of a line that a
  paragraph wrapped to. It used to be as wide as the whole line and two lines high there.
- Vim mode has a visual mode: `v` selects by character and `V` by line, the motions extend
  the selection, `d` (or `x`), `c` and `y` act on it, and Esc leaves it with nothing
  changed. The mode label reads `VISUAL` or `VISUAL LINE`. Alternatives (Ctrl+Shift+A) and
  AI alternatives (Ctrl+Shift+G) take exactly what is selected; when the panel closes, the
  caret is on the new group in normal mode, ready for Ctrl+N. Its keys are in a `visual` table
  in `keybindings.json`.
- Optional Vim mode, off by default and toggled in Settings (⌘,). Adds normal and insert
  modes with a quiet mode indicator under the word count, motions (`h j k l`, `w b e`,
  `0 ^ $`, `gg G`, counts), insert entries (`i a I A o O`), operators (`d c y` with
  motions, `dd cc yy`, `x`, `p P`), and `u` / `Ctrl+r` undo/redo. Built on the keymap
  layer so every Vim command can be rebound in `keybindings.json`, while keeping Esc
  priority for panels, menus, cards and source view.
- The text of the piece can be larger or smaller: View ▸ Larger Text (⌘=), Smaller Text (⌘-)
  and Usual Text Size (⌘0), or Settings ▸ Text size. From 12px to 40px, two at a time. It is
  kept between launches, and every window follows. The shortcuts card lists the three keys,
  as you have them.
- Every key can be changed. Write On ▸ Open Keybindings File… makes
  `~/Library/Application Support/Write_On/keybindings.json`, with every command and its
  usual keys in it. A command can be given other keys, or none. The menu bar, the labels
  and the shortcuts card show the keys as you have them. Without the file nothing changes.
- Pressing Esc now closes the alternatives panel even after clicking back into the page
  (on the target word, a blank line or the margin), and from the Overflow field (returning
  focus to the page). Topmost overlays still take Esc first, and Esc during input-method
  composition is ignored.
- AI alternatives for a paragraph now send the paragraph's existing versions in the prompt
  so the model avoids repeating them.
- For those who work on the app: `scripts/bench-all.sh` measures typing, launch and the
  scrolling of a long piece several times over and gives the median of each. Nothing in the
  app changed.

## 1.3.0 (2026-12-01)

- Write On runs on Apple silicon Macs only, because macOS is ending its support for Intel.
  On an Intel Mac, keep 1.2.3, and do not install this version: Check for Updates in 1.2.x
  installs it, and then it does not open.
- Bold and italic. Format ▸ Bold and Italic, Ctrl+B and Ctrl+I (or ⌘B and ⌘I) act on the
  selection or the word at the caret. Typing `**words**` or `*words*` does the same. The file
  saves them as Markdown.
- A plain Markdown file from 1.2.3 or earlier with `*word*` or `**word**` in it now opens
  with the word in italic or bold, without the asterisks. A file with alternatives keeps its asterisks.
- The note for 1.1.1 was wrong about the Keychain. After each update, it asks once for your
  password before the new version reads your key, even if you chose Always Allow before.
  The certificate is not from Apple, so the Keychain ties the key to each build.

## 1.2.3 (2026-11-02)

- Nothing in the app changed. This release gives Check for Updates in 1.2.2 a later
  version to install, so that the menu item can be tried on a real update.

## 1.2.2 (2026-11-02)

- Check for Updates no longer stops the app when it finds a later release. In 1.2.0 and
  1.2.1 the menu item did, because the app showed "Downloading" from outside the main
  thread. From 1.2.0, install this version yourself. From 1.2.1 you can also turn on
  Check for updates automatically in Settings and open the app again: that check does
  not stop it.

## 1.2.1 (2026-11-02)

- Settings has "Check for updates automatically", off until you turn it on. Then the app
  asks GitHub when it opens, once a day at most, and says nothing unless a later release is
  ready to install. Not Now on such an offer keeps that version quiet until the next one.

## 1.2.0 (2026-11-02)

- Write On ▸ Check for Updates… installs a later release. The app downloads the release
  and checks that it is signed with the same certificate as your copy. macOS then opens it
  without asking, and no Terminal command is needed. Install and Relaunch quits as Quit
  does, and opens the app again with your documents. The app asks GitHub only when you
  choose the item. Install this version itself the way you installed the last one.
- The app calls itself Write On: in the menu bar, the app switcher, Finder, About and its
  messages. Its file is still Write_On.app, so Terminal commands and updates work as before.

## 1.1.1 (2026-10-22)

- In the Markdown tab and in Post to X, a sentence whose first words are ghosted now starts
  with a capital. The page keeps its letters, so revived words read as they did.
- While the AI says nothing for 5 seconds, the Lab card says which model it waits for, and
  for how long: "Waiting for glm-5.3… 12 s".
- The app in a release has the project's own certificate now, not an ad hoc signature.
  macOS sees each release with this certificate as the same app. So the Keychain asks once
  for permission to read your key, and not again after each update. It asks one more time
  when you update from 1.1.0 or earlier.

## 1.1.0 (2026-10-20)

- The default model is now `glm-5.3`. Before, it was `glm-5.3-flash`.
- In Settings, you can pick the model from a list. The app gets the list from the AI
  service, with the same key. The list shows only the models that can answer this app.
- While the Lab shows a trim, the Markdown tab and Post to X use the piece with the trim's
  cuts made. The tab says so beside its size. Before, they ignored the trim.
- The Lab keeps a trim when you open the alternatives panel on a word, and when you close
  it. Before, the panel put the trim away. A change to the words still puts it away.
- When the AI reads only part of the piece for a trim, the app asks again. It now uses
  both answers together. Before, it used only the second answer, and a trim could cut
  much less than its level.
- If the AI still reads less than half of the sentences, the card tells you how much it
  read. The next level that you choose asks the AI again.
- The typo pass also finds slips in headings.
- "Ghost all" (until now "Make the cuts") ghosts the faded words. It no longer deletes
  them, so Ghost can bring any of them back. It also changes no letters: a sentence whose
  first words go keeps its lowercase start.
- On a trim card, "Done" is now "Cancel". It puts the trim away and ghosts nothing. The
  card's line now reads "Faded words would be ghosted. Click one to revive it."
- A walk through a trim offers Ghost, Revive, Next and Cancel, in place of Cut, Keep and
  Stop. Each choice shows at once. When every passage has a choice, the walk ghosts the
  chosen ones in one step. Cancel puts away all the choices of the walk.
- The typo pass and the marking passes work more often with the real models. When an
  answer quotes nothing from the text, the Lab asks again. The typo pass also asks
  again when the AI finds no slips. On a draft with five slips, the typo pass found
  nothing in 8 of 18 tries before, and in 1 of 12 after.
- The Lab now reads a quote that the AI gives with its paragraph number, or under the
  wrong paragraph number.
- The typo pass discards a "fix" that changes more than four words. One model proposed to
  take nine words out of a sentence.
- When the AI quotes words that are not in the text, the card says so. Before, it said
  that the AI found no slips, or marked nothing.
- When a trim's answer runs out of room, the Lab uses the sentences that came. If they are
  fewer than half, it asks again. A mark or typo pass asks again too. Before, the card
  only said that the AI ran out of room.
- AI alternatives give the model room to think before it answers. Models that think first,
  such as `muse-spark-open`, often gave no words before.
- AI alternatives go in as soon as all of them have come. Before, the app waited for the
  model to stop writing, and threw them away if the model then ran out of room.
- When an answer for alternatives breaks off, the app keeps the suggestions that came
  whole.

## 1.0.3 (2026-10-15)

- In a release, About shows the source commit in place of the build number.

## 1.0.2 (2026-10-15)

- On a Mac where nothing says what a Markdown file is, the Open window showed every `.md`
  file grayed out. It takes `.md`, `.markdown` and `.txt` files on any Mac.

## 1.0.1 (2026-10-14)

- The Lab's typo pass keeps its marks through an edit. Mending a slip by hand takes away
  that slip's mark and leaves the others on their words, and so do an undo and a redo.
  The marking passes do the same.
- Walking through the typos, Fix makes each fix as you go, a step of its own to undo.
  It used to only move on, and nothing changed until Fix all.
- When the Lab took a mark away, the caret could jump, so that what you typed next landed
  elsewhere in the paragraph. It stays where it was.

## 1.0.0 (2026-10-14)

The first release.
