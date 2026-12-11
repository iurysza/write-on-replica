# User guide

This guide covers every editor feature, the Markdown file format, AI provider setup, updates and the places where this replica differs from Jason Fried's clips. For keyboard customization, see [Commands, keys and modes](keybindings.md).

## Writing and editing

The first window opens on a short welcome piece in read mode: just the text and a word count at the top left. Click the word count, or press `Ctrl+Shift+R`, to toggle the tools on and off. Every window after the first starts blank, and **Help > Welcome Document** opens the sample again.

### Command palette

Press `Cmd+P` (or choose **View > Command Palette**) from anywhere in the window to open the command palette. Type to fuzzy-search every command by name, command ID, group or active shortcut, move with `Down`/`Up`, `Ctrl+N`/`Ctrl+P` or `Ctrl+J`/`Ctrl+K`, press `Return` to run the selected command and press `Escape` (or `Cmd+P`) to close and restore your exact focus, caret and Vim visual selection. Recently used commands rise to the top of the list for the session, contextual Lab pass actions appear only while a pass is active, and non-runnable commands stay dimmed at the bottom for discovery. Custom shortcuts from `keybindings.json` update live in the palette and menu bar.

### Alternatives

Write On stores alternative versions of a word, sentence or paragraph directly in place:

- under the pointer: rest the pointer on underlined text and press the arrow keys (`Right` or `Down` for next, `Left` or `Up` for previous, wrapping around). Pressing `Delete` removes the showing version with an explosion animation. Each change plays a tick, and the tick plays at a lower pitch when you return to the version you started from. Typing gives the arrow keys back to the caret until you move the pointer again.
- under the caret: with the caret on any underlined text that has another version, press `Ctrl+N` for the next version and `Ctrl+P` for the previous one, wrapping around (with Vim mode on or off). In plain text, `Ctrl+N` and `Ctrl+P` move down and up a line as usual. Moving the caret onto underlined text by keyboard tints the group. `Tab` is not a version key except in Vim visual mode, where `Tab` and `Shift+Tab` (along with `Ctrl+N` and `Ctrl+P`) cycle the single alternative group intersecting the selection, requiring exact full-text selection only when two or more groups overlap.
- in the left panel: press `Ctrl+Shift+A` (or right-click and choose **Alternatives**) to open a row for each version. Type a new version in the empty row, or type `??` there to ask the AI for suggestions. A robot icon marks AI-written versions. See the [alternatives panel screenshot](images/panel.png).

Alternative marks always start on when a window opens. Clicking the three-dots button at the top hides underlines and dots for that window until it closes, and creating alternatives turns marks back on.

Groups do not nest. Making a larger group over smaller ones flattens the smaller groups back into plain text, and Undo restores them. Scope follows the selection: a full multi-sentence paragraph becomes a paragraph group, one or more whole sentences become a sentence group and anything else becomes a word group.

### Tabs in the text

With Vim mode off or in Vim insert mode, pressing `Tab` inside the editor inserts a tab character (4 characters wide), replacing any selection, as one undo step while keeping focus in the text. Pressing `Shift+Tab` inside the editor does nothing and keeps focus in the text. Both keys are disabled while the Lab menu, Source view or a card is open so nothing is written behind an overlay. Outside the text (panel rows, **Overflow**, Source view and buttons), `Tab` and `Shift+Tab` move between controls as usual. In Vim normal mode, `Tab` does nothing; in Vim visual mode, `Tab` and `Shift+Tab` switch versions. Tabs and leading spaces are preserved in the saved file, the **Markdown** tab, Copy and **Post to X**.

### Ghost text and Overflow

Press `Ctrl+/` to ghost the selection (or the word at the caret when nothing is selected). Ghosted text stays dimmed on the page so you can read the piece without it, and pressing `Ctrl+/` again revives it.

Press `Ctrl+Shift+D` to open **Overflow**, a side panel for passages you want nearby but not in the piece. Press `Ctrl+Shift+X` to stash the selection (or the current paragraph) at the end of **Overflow**. Inside **Overflow**, select text and press `Ctrl+Return` to move it into the page, or drag selected text directly onto the page.

### Review sidebar and the `writeon` CLI

Press `Ctrl+Shift+C` (or choose **View > Review**, or click the review button beside Overflow at the bottom right) to open the **Review** sidebar. Opening **Review** closes **Overflow**, and opening **Overflow** closes **Review**.

Review notes live alongside the document without touching the editor's DOM or Alternatives:

- **General comments** stay pinned at the top of the sidebar for whole-document feedback.
- **Inline comments and suggestions** tint the quoted passage in warm amber beneath the text (solid underline for comments, dashed underline for suggestions). Clicking an inline highlight or a right-margin paragraph bar focuses its card in the sidebar; clicking a card scrolls to the passage and pulses its highlight.
- **Paragraph annotations** mark the right margin of a paragraph so they stay clear of Alternatives bars on the left.
- **In-place suggestions** render a word-level diff preview with **Apply** and **Dismiss**. Applying a suggestion edits the text directly in place as one normal undoable step (`Cmd+Z` reverts both the text edit and the suggestion's status) and never creates an Alternatives group.
- Keyboard commands: `Ctrl+Shift+C` toggles the sidebar, `Ctrl+Shift+]` / `Ctrl+Shift+[` step through notes, `Ctrl+Shift+Return` applies the active suggestion and `Ctrl+Shift+E` resolves the active note. All review commands also appear in the `Cmd+P` Command Palette.
- Open review notes persist inside the trailing `<!-- write_on {...} -->` comment and remap automatically as you edit. Clearing all notes omits the `reviews` key completely so saved `.md` files stay clean, and Markdown export, Readable source view and **Post to X** never include review notes.

Agents and scripts can inspect open documents and leave review notes through the bundled `writeon` CLI (`Write_On.app/Contents/SharedSupport/bin/writeon`), which speaks newline-delimited JSON-RPC over `~/Library/Application Support/Write_On/control.sock` (mode `0600`). The CLI is strictly read-and-review-only: it never exposes direct text-editing or formatting commands.

```bash
writeon windows --json
writeon read --format json
writeon review comment --general --body "Tight opening; trim section 2." --author "Claude"
writeon review comment --block 2 --body "Consider splitting this paragraph."
writeon review suggest --quote "very good" --replace "crisp" --body "Stronger adjective"
echo '[{"quote":"filler","replace":"padding","body":"More concrete"}]' | writeon review batch --json
writeon review list --status open --json
writeon review focus <id>
writeon review resolve <id>
writeon review delete <id>
writeon review clear [--resolved]
writeon review open | close
```

Use `--window <id>` to target a specific window (defaults to the frontmost document) and `--socket <path>` (or `WRITEON_SOCKET`) to override the socket path.

An agent skill for the `writeon` CLI lives at [skills/writeon/SKILL.md](../skills/writeon/SKILL.md) (also bundled in `Write_On.app/Contents/SharedSupport/skills/writeon/`). Click **Skill** in the Review sidebar header, or run **Review: Copy Agent Skill** from the `Cmd+P` Command Palette, to copy short setup instructions that install it via `npx skills add https://github.com/iurysza/write-on-replica --skill writeon -g -y`.

### Bold, italic and spelling

Toggle bold with **Format > Bold** (`Ctrl+B` or `Cmd+B`) and italic with **Format > Italic** (`Ctrl+I` or `Cmd+I`) on the selection or the word at the caret. You can also type Markdown directly: `**words**` turns bold and `*words*` turns italic as you type the closing marker, removing the asterisks. Undo once to get the asterisks back. An asterisk surrounded by spaces stays literal, as in `5 * 3`.

Text typed at the edge of bold or italic text is plain. Copying and pasting inside Write On keeps bold and italic, while pasting from another app inserts plain text.

Spell checking, autocorrection and smart quotes are off by default regardless of macOS system preferences. Turn any of them on under **Edit > Spelling and Grammar** and **Edit > Substitutions**.

### Themes

Write On opens in its own dark theme. Open **Settings > Appearance > Theme** to choose **Light**, **Dark** or **System**, which follows the light or dark look of macOS as it changes.

Under **Colors**, pick one theme for the light look and one for the dark: the **Light** and **Dark** switch beside it shows each list, and the note under it names both picks and which is on screen. Click a theme, or Tab to the grid and use the arrow keys, `Home` and `End`. The page, the window, its title bar and **Settings** change at once, in every open window, and the picks persist across launches.

The bundled themes are Write On and Write On Light (the app's own), Catppuccin Mocha and Latte, Gruvbox Dark and Light, Nord, Rosé Pine, Solarized Dark and Light, and Tokyo Night and Tokyo Night Light. Each theme file names where its colors come from and their license.

#### Adding a theme

A theme is one JSON file in `web/themes/`. Its file name (lowercase letters, digits and hyphens) is what the settings keep; nothing else in the code needs to change.

```json
{
  "name": "Nord",
  "kind": "dark",
  "source": "Nord, by Sven Greb and contributors: https://github.com/nordtheme/nord",
  "license": "MIT",
  "colors": {
    "bg": "#2e3440",
    "text": "#d8dee9",
    "accent": "#88c0d0",
    "sentence-dot": "#b48ead",
    "paragraph-dot": "#d08770",
    "lab": "#bf616a"
  }
}
```

- `kind` is `light` or `dark` and decides which list the theme appears in.
- `source` and `license` say where the palette is from and under what terms. Only add palettes whose license allows reuse.
- `colors` are `#rrggbb` values. The six above are required: the ground, the text, the accent (selection, caret and word marks), the sentence and paragraph mark colors, and the Lab's color.
- Optional colors override what is otherwise mixed from those six: `panel`, `popover`, `popover-edge`, `edge`, `dim-icon`, `dim-text`, `faint`, `faint-lit`, `tip`, `lab-label`, `lab-dash`, `hover`, `paragraph-bar` and `ring`.

A file that is not a valid theme is left out of the grid. Run `node --test` after adding one: `tests/unit/theme.test.js` reads every file in `web/themes/` and fails if the text, marks, selection, ghost text or Lab colors do not stand out enough from the ground.

### Translucent window

**Settings > Appearance > Window > Translucent background** lets what is behind the window show through, blurred. It is off by default. **Strength** sets how much shows through; at every strength the theme's ground stays solid enough that the text keeps its contrast whatever is behind the window. The setting applies to every open window and persists across launches.

### Font, text size, column width and UI font size

The text of the piece starts in IBM Plex Mono at 20px in a 780px column.

Open **Settings > Appearance > Interface > UI font size** to choose **Small**, **Default** or **Large**. This scales cards, **The Lab**, Command Palette, **Review**, **Overflow**, the alternatives panel, Source view, context menus, tooltips, the word count and the Vim mode indicator across all open windows while leaving the editor's prose size untouched.

Open **Settings > Appearance > Font** to choose from a curated list (IBM Plex Mono, SF Mono, New York, Charter, Iowan Old Style, SF Pro and Avenir Next) or choose **Other...** to search every font installed on your Mac. The piece, its versions in the alternatives panel, **Overflow** and the Markdown view use the chosen font; menus, buttons and handwritten labels stay fixed. The font persists across launches and syncs to every open window. If a chosen font is no longer installed on the Mac, the text falls back to IBM Plex Mono until it returns, and **Settings** notes the fallback.

Choose **View > Larger Text** (`Cmd+=`) or **View > Smaller Text** (`Cmd+-`) to change text size in 2px steps between 12px and 40px, and **View > Default Text Size** (`Cmd+0`) to return to 20px. **Settings > Appearance > Text size** offers the same values. Line spacing scales proportionally and alternative marks stay aligned under their words. Text size persists across launches and syncs to every open window. Only the piece text changes size: panels, **Overflow** and the Markdown view stay fixed.

Open **Settings > Appearance > Text width** to narrow or widen the writing column, from **Narrow (600 px)** and **Compact (680 px)** through **Default (780 px)**, **Wide (920 px)** and **Wider (1120 px)** up to **Full** (the window width inside the gutters). Width changes apply immediately across every open window, persist across launches, and relayout alternative marks, the Vim block caret and Source view at once. Narrower windows still clamp the column inside the gutters.

### The Lab

Press `Cmd+K` (or click **LAB** at the bottom center of the window) to open or close **The Lab** from anywhere in the window. Opening it leaves read mode automatically. **The Lab** runs AI passes that mark or trim your draft without rewriting your sentences.

You can also scope **The Lab** to a selected passage instead of the whole draft (mouse selection, `Shift`+arrow selection, or Vim `v`/`V` visual selection):

- selecting **10 or more non-ghosted words** shows a scope toggle at the top of the Lab menu defaulting to **Selection** (`Selection · N words` vs **Whole piece**; press `Left`/`Right` or click to switch). The pass scans, queries the AI, counts trim percentages, and applies marks, cuts or typo fixes only inside the selection, and the Lab card displays a **Selection** badge. Switching trim levels while a scoped trim is active keeps that scope even after you clear the selection.
- selecting **fewer than 10 non-ghosted words** shows **Selection** disabled with a `10+ words` note and defaults to **Whole piece**.
- with no selection (a collapsed caret), no scope bar appears and **The Lab** runs on the whole piece as usual.

**The Lab** works completely by keyboard with Vim mode on or off:

- in the Lab menu, press `Ctrl+J` or `Down` and `Ctrl+K` or `Up` to move through the guide and 6 ideas, `Tab` or `Shift+Tab` to move along the 5 trim levels (wrapping at the ends, starting one step from the active level), `Left` or `Right` to toggle between **Selection** and **Whole piece** when an eligible selection is active, `Return` to run the lit choice and `Escape` (or `Cmd+K`) to close and restore focus and caret
- on a pass card, buttons show their active shortcuts: `Cmd+Return` runs **Ghost all** or **Fix all**, `Shift+Cmd+Return` starts **Walk through** and `Escape` dismisses the pass
- in Vim visual mode (`v` or `V`) during a Lab proposal, moving onto any marked passage, typo or faded trim highlights it, automatically shows its note above the text and in the Lab card, and adds contextual actions to the bottom bar: `Return` dismisses a mark, fixes a typo or toggles **Revive** / **Cut again** on a trim, and `Shift+Return` keeps the original on a typo; pressing `Escape` still exits visual mode first without dismissing the Lab pass
- during a walk-through, press `g`, `r`, `n` or `c` on a trim (**Ghost**, **Revive**, **Next**, **Cancel**), `f` or `k` on typos (**Fix**, **Keep**) and `Escape` to return to the proposal summary

Marking passes underline weak sentences, long sentences, convoluted phrasing, tone issues or filler in crimson and show a reason on hover. Click a mark to dismiss it; editing removes only the marks on changed words. The typo pass shows each proposed fix on hover, offers **Fix all** and lets you walk through fixes one at a time.

Trim passes preview 10%, 20%, 30% and 50% cuts from a single AI request per draft. The model reports which words each sentence could lose and how essential each sentence is, and Write On counts the target percentage locally:

- light trims remove padding words inside sentences first, then drop the least-needed whole sentences
- essential sentences are removed only in the 50% level, and last
- each heavier level includes everything cut by the lighter levels
- nothing changes until you accept, and accepted cuts are ghosted rather than deleted so you can revive any passage
- **Walk through** steps through each cut with **Ghost**, **Revive**, **Next** and **Cancel**

While a trim is active, the **Markdown** tab in Source view and **Post to X** use the trimmed text.

### Vim mode

Vim mode is off by default. Turn it on in **Settings** (`Cmd+,`) under **Shortcuts > Vim mode**, or bind the `vim.toggle` command in `keybindings.json`. Turn on **Move by wrapped lines** right below it to make `j` and `k` (including counts such as `2j` and `3k`) step one visual wrapped line at a time in normal and visual character mode, keeping your preferred horizontal position across wrapped lines and stepping cleanly across paragraph boundaries. Visual line mode (`V`) and operator motions (`dj`, `dk`, `yj`, `cj`) stay linewise on whole paragraphs. The toggle syncs across open windows and persists across launches.

When tools are visible, a mode indicator (`NORMAL`, `INSERT`, `VISUAL` or `VISUAL LINE`) appears under the word count. In read mode, the indicator stays hidden so the window shows only text, while the fixed block caret stays visible in normal and visual mode.

Press `Escape` in the editor to enter normal mode. Open overlays (the alternatives panel, menus, cards, Source view and Lab popovers) still take `Escape` first. Supported Vim bindings include:

- motions: `h`, `j`, `k`, `l`, `w`, `b`, `e`, `0`, `^`, `$`, `gg`, `G`, with numeric counts such as `3w` or `10j`
- insert entry: `i`, `a`, `I`, `A`, `o`, `O`
- operators and edits: `d`, `c` and `y` with motions, `dd`, `cc`, `yy`, `x`, `p`, `P`, `u` and `Ctrl+r` (wired to Write On's undo and redo history)
- visual selection: `v` selects by character and `V` selects by line. Motions extend the selection, `d` (or `x`), `c` and `y` act on it, and `Escape` or the same visual key exits visual mode.

Pressing `Ctrl+Shift+A` or `Ctrl+Shift+G` during visual mode creates alternatives for the exact visual selection. Pressing `Escape` in the panel returns the caret to that group in normal mode so `Ctrl+N` and `Ctrl+P` cycle its versions right away. While in visual mode, `Tab`, `Shift+Tab`, `Ctrl+N` and `Ctrl+P` cycle any single alternative group intersecting the selection (including a single character, a partial overlap, plain text enclosing one group or `V` on a line with one group) and reselect the newly shown version; when two or more groups overlap in the selection, select one group cleanly to cycle it.

Moving a line with `dd` then `p` keeps its heading, ghosted text and alternative groups. Duplicating a line with `yy` then `p` (or pasting a second time) keeps formatting and ghosted text without duplicating group IDs. Inputs outside the page (alternatives panel rows and **Overflow**) always remain in insert typing. Vim bindings stay standard and are not edited in **Settings > Shortcuts**; existing `"modes"` overrides in `keybindings.json` remain supported for backwards compatibility (see [Commands, keys and modes](keybindings.md)).

### Customizing shortcuts

Open **Settings > Shortcuts** (`Cmd+,`) to view and change global app shortcuts directly in the app. Commands are grouped by category, alongside the **Vim mode** and **Move by wrapped lines** toggles.

Click a command's shortcut pill (or navigate with `Tab` and the `Up`/`Down` arrow keys and press `Return` or `Space`), then press the new key. Press `Escape` to cancel recording, `Backspace` to clear a binding, `Shift+Backspace` to reset a row to its default, or use the Clear, Reset and **Reset All** buttons.

Changes write straight to `~/Library/Application Support/Write_On/keybindings.json`, preserving hand-written comments and unknown entries, and apply immediately in every open window and the menu bar. Hand edits to `keybindings.json` appear in **Settings** too.

- **Conflicts:** recording a key already used by another command in the same mode shows an inline prompt naming the current owner, with **Cancel** as the default button (`Return` and `Escape` cancel; click **Replace** to move the key).
- **Reserved keys:** macOS shortcuts (`Cmd+Tab`, `Cmd+Space`, ``Cmd+` ``, `Ctrl+Cmd+Q`, `Cmd+Alt+Escape`, `Cmd+Shift+/`, screenshot chords) and fixed menu shortcuts (**Cut**, **Copy**, **Paste**, **Select All**, **Hide**, **Hide Others**, **Spelling and Grammar**, **Enter Full Screen**) are refused with a reason. `Cmd+Q`, `Cmd+W`, `Cmd+,` and `Cmd+M` are reserved for **Quit**, **Close**, **Settings** and **Minimize** and refused on any other command (no Replace offered); those four commands can also never be cleared or left without a key. The same rule holds when reading hand-edited entries in `keybindings.json`: offending entries are ignored with defaults kept, the file is left untouched without a blocking dialog, and **Settings** notes the problem on the row with Reset enabled.
- **File-only edits:** multi-key sequences (such as `g g` or `j k`) and adding multiple shortcuts to one command stay in `keybindings.json`, while **Settings** displays them and lets you clear, replace with one press or reset them.

## The Markdown file

Write On saves each document as one ordinary Markdown file that any other text editor can read.

- Headings save as `# ` lines, bold saves as `**bold**`, italic saves as `*italic*` and literal asterisks that would otherwise parse as emphasis are escaped as `\*`.
- **Overflow** text follows a `<!-- overflow -->` marker line.
- Alternative groups (including which version is active) and ghosted spans live in a trailing `<!-- write_on {...} -->` HTML comment.
- A piece with no alternative groups and no ghosted text saves as plain Markdown with no `write_on` comment.

If you edit a saved file in another tool and reopen it in Write On, the app opens the updated text and preserves any alternatives whose words are still present.

Press `Ctrl+U` or click the `M↓` icon to open Source view. It opens on the **Markdown** tab: clean copyable Markdown of the active versions with ghosted text, **Overflow** and comments stripped (and with active Lab trim cuts applied when a trim is open). The **As saved** and **Readable** tabs inspect the raw file representation.

Every document auto-saves as you type (debounced so typing stays fast, and flushed when you close a window, quit, switch apps or put the Mac to sleep). Closing a window and quitting never prompt to save, and open windows reopen on the next launch.

Untitled documents are kept in `~/Library/Application Support/Write_On/Drafts` and return on the next launch. Closing a non-empty untitled window on purpose keeps it from reopening at launch while leaving it reachable under **File > Open Recent > Drafts**. Closing an empty untitled window discards it. **Save** (`Cmd+S` or `Ctrl+S`) and **Save As** (`Shift+Cmd+S`) stay optional: saving an untitled document asks for a location once, writes it there and removes its copy from `Drafts`. The edited dot and **Save** icon clear once edits are persisted.

A file-backed document auto-saves back to its file atomically, replacing only its text while keeping permissions, Finder tags and symlinks intact. If another app changed the file underneath, or the file was deleted, is read-only or its volume is unavailable, Write On leaves the file on disk untouched, keeps a fallback copy in `Drafts`, leaves the edited indicator lit and shows a non-blocking note above the **Save** icon. If a file opens with saved versions (`write_on` record) that could not be read, Write On leaves the file on disk untouched until you save by hand, keeping edits in `Drafts` with a non-blocking notice; after a manual **Save**, auto-save resumes. Explicit **Save** asks before replacing an externally changed file. Legacy crash-recovery drafts from earlier versions still reopen at launch unless already saved on disk.

The file layout follows what Jason Fried's third clip shows (52 seconds of one file). Interoperability with his unreleased app has never been tested.

## AI setup and privacy

AI alternatives and **The Lab** call a language model. Every other feature works offline with no API key.

Out of the box, Write On targets LunaRoute (`https://gw.lunaroute.com/v1`) with model `glm-5.3` over OpenAI's chat completions wire format. Open **Settings > AI** (`Cmd+,`) to configure any OpenAI-compatible or Anthropic-compatible provider or local server:

| Setting | What it does |
| --- | --- |
| **API key** | Saved in your macOS login keychain and nowhere else. |
| **Address** | Base URL such as `https://api.openai.com/v1`, `https://api.anthropic.com`, `https://openrouter.ai/api/v1` or `http://localhost:11434/v1` (a full endpoint path also works). |
| **Format** | **OpenAI-style** (`POST .../chat/completions`), **Anthropic-style** (`POST .../v1/messages`) or **Automatic**. Automatic checks `WRITEON_API_FORMAT` first, then chooses Anthropic for `anthropic.com` hosts or `/messages` paths and OpenAI for everything else. |
| **Model** | Type a model name or pick one from the list fetched from the provider's `/models` endpoint. |
| **Test connection** | Sends a short prompt and reports the active model, latency and which credential source was used. |

When **Address** or **Model** is left blank, placeholders show the active value from the environment or defaults, and **Automatic** shows which wire format it resolves to.

### Environment variables and lookup order

All four AI settings can come from environment variables: `WRITEON_API_KEY`, `WRITEON_BASE_URL`, `WRITEON_API_FORMAT` (`openai` or `anthropic`) and `WRITEON_MODEL`. Legacy names `LUNAROUTE_API_KEY` and `LUNAROUTE_BASE_URL` are also read.

Write On resolves each setting in this order:

1. Values saved in **Settings** (key in login keychain, other fields in preferences).
2. The app's own process environment.
3. Your login shell. The first time lookup reaches step 3, Write On runs your login shell once (`$SHELL -l -i`) so variables exported in `~/.zprofile` or `~/.zshrc` are found even when launched from Finder.

A key set in `LUNAROUTE_API_KEY` is sent only to LunaRoute (`lunaroute.com` or `LUNAROUTE_BASE_URL`) and never to another provider. For another provider, paste a key in **Settings** or set `WRITEON_API_KEY`. Local servers (such as Ollama on `localhost`) may be called without a key; only LunaRoute's default host requires one.

Plain `http` is allowed only for loopback, `.local` hosts, bare local hostnames and private network addresses. For any public host, Write On requires `https`. HTTP redirects are never followed. The API key never reaches the web view: the Swift shell makes every request and returns only text.

### Provider compatibility and token budgets

In OpenAI-style mode, requests send `Authorization: Bearer`, `max_tokens` and `reasoning_effort`, plus a strict `response_format` JSON schema for **The Lab**. If a service rejects `max_tokens` or `reasoning_effort`, Write On retries using `max_completion_tokens` or omitting `reasoning_effort`. For **The Lab** in OpenAI-style mode, the model must accept a JSON schema; AI alternatives need plain text only.

In Anthropic-style mode, requests send `x-api-key`, `anthropic-version: 2023-06-01`, `max_tokens`, a top-level `system` string and `output_config` for effort and Lab JSON schema (plus schema instructions in the system prompt). If a service rejects `effort`, `format` or `output_config`, Write On retries without the unsupported fields.

Learned parameter adaptations are cached per endpoint and model until the app quits. Trim requests allocate 8 to 14 tokens per word plus 2,400 tokens (up to 32,000) so reasoning models have room to think and output every sentence. Alternatives allocate 1,000 tokens plus 4 per word of the paragraph. If a reasoning model exhausts its token budget before emitting any visible text, Write On retries up to twice with double the room. Streams time out after 60 seconds of silence.

### What leaves your Mac

Nothing leaves your Mac until you invoke an AI feature, **Post to X** or **Check for Updates**:

- AI alternatives send the target paragraph and existing versions of that group
- **The Lab** sends the body paragraphs without headings or ghosted text (and **Overflow** is never sent)
- **Post to X** opens `https://x.com/intent/post` in your default browser with the clean piece in the query string (or copies it to the clipboard if it exceeds URL length limits); it does not call the X API
- there is no telemetry

### Tested models and observed timings

Upstream live testing ran against LunaRoute with `glm-5.3` (default), `glm-5.3-flash` and `muse-spark-open` in both wire formats. On 16 October 2026 with `glm-5.3`, five word alternatives took 1.5 to 4.3 seconds, a 500-word trim took 5 to 25 seconds (occasionally up to 53 seconds when reasoning ran long) and a typo pass took 2.5 to 8 seconds. With `glm-5.3-flash`, a 170-word trim took 4 to 26 seconds and a 1,600-word trim took 40 to 50 seconds. Direct Anthropic API servers have not yet been tested live; Anthropic wire handling is verified against a local stand-in (`tests/ui/ai-anthropic.js`). You can test your own provider with `scripts/ui-test.sh ai-live --ai live`.

## Releases and updates

This fork (`iurysza/write-on-replica`) does not publish prebuilt releases yet. Build from source with `scripts/build-app.sh` and update with `git pull` followed by `scripts/build-app.sh`. A build made from source cannot use **Write On > Check for Updates**.

Upstream v1.3.0 releases (without this fork's additions) exist at [joeysim/write-on-replica/releases](https://github.com/joeysim/write-on-replica/releases). Those upstream zips are signed with the upstream project's local certificate and are not notarized by Apple, so macOS quarantines downloaded copies until you remove the quarantine attribute:

```sh
xattr -dr com.apple.quarantine /Applications/Write_On.app
```

On an upstream release copy (v1.2.0 or later), **Write On > Check for Updates** checks GitHub (`WriteOnUpdates` in `packaging/Info.plist`), verifies the matching signing certificate and installs on relaunch. **Settings > General > Check for updates automatically** checks at most once a day on launch. Because local certificates do not share an Apple Developer Team ID, macOS asks once for your Keychain password after each update or rebuild before reading a saved API key.

## Design decisions and differences from the original clips

Jason Fried's three clips do not specify every interaction. Decisions made for the replica where the clips leave behavior open:

- cycling which version is shown is not an undo step, while adding, editing or deleting versions is
- AI alternatives request 5 suggestions for a word and 3 for a sentence or paragraph
- in the alternatives panel, `Up` and `Down` do not wrap, clearing a row removes its version and the last remaining version cannot be deleted
- opening a file reuses the window that already has it, else an unmodified untitled window, else a new window
- typing `# ` at the start of a line creates a heading and hides the hash mark

Known differences from the original clips:

- line spacing is 36px (not 36.4px) and **Overflow** line height is 22px (not 22.5px) because WebKit snaps line boxes to whole pixels
- selections extending past the end of a line paint slightly differently in WebKit
- Lab trims take 4 to 25 seconds for the first pass rather than 2 seconds, though cuts fade in as the stream arrives and switching between the 4 levels afterward is immediate
- trim cut selection is computed locally from the model's per-sentence ratings rather than chosen directly by the model
- two apparent scroll quirks from the clips are omitted: closing the panel does not jump the page to the top, and scrolling past the end of Source view does not scroll the page behind it
- proposal card widths for the 30% and 50% trim levels are extrapolated because the clips show only the first two levels
- Source view adds a leading **Markdown** tab ahead of **As saved** and **Readable**
