![Write On banner](docs/images/banner.png)

# Write On for macOS

Write On is a native macOS writing app where alternatives for a word, a sentence or a whole paragraph stay in place under the text so you can flip through them where they stand. It adds ghosted text, an Overflow side panel, AI suggestions, a Lab that marks and trims drafts without rewriting them, optional Vim mode and a single plain Markdown file that stores everything.

Write_On is Jason Fried's idea, design and name from [his post on X](https://x.com/jasonfried/status/2105403067793584590). This is an unofficial replica, not connected with him or endorsed by him. Joey Simhon wrote the original macOS replica at [joeysim/write-on-replica](https://github.com/joeysim/write-on-replica).

This repository is Iury Souza's fork at [iurysza/write-on-replica](https://github.com/iurysza/write-on-replica). Over upstream v1.3.0, this fork adds:

- auto-save as you type, with no save prompts on close or quit, untitled drafts stored in the app folder and open windows restored on relaunch
- a searchable **Command Palette** (`Cmd+P`) covering global, editor, view, Lab and review commands
- interactive keybinding customization in **Settings > Shortcuts** synced directly with `keybindings.json`, plus a modal keymap layer
- optional Vim mode (normal, insert and visual modes, plus an optional visual wrapped-line toggle for `j`/`k`)
- keyboard cycling of alternatives under the caret (`Ctrl+N` and `Ctrl+P`, plus `Tab` and `Shift+Tab` in Vim visual mode for any single unambiguous intersected group) and `Tab` typing a tab in the text
- full keyboard control of **The Lab** (`Cmd+K` to open and close, `Ctrl+J`/`Ctrl+K` or arrow keys for ideas, `Tab`/`Shift+Tab` for trim levels, `Return` to run, card and walk-through keys, and scoped passes on selections of 10+ words)
- a native **Review** sidebar (`Ctrl+Shift+C`) with in-text highlights, paragraph annotations, general notes, and undoable in-place suggestions driven by a read-and-review-only `writeon` CLI over a mode-`0600` local Unix socket
- a four-section **Settings** window with selectable writing fonts, adjustable text size (`12px` to `40px`), and adjustable text column width (`Normal`, `Wide`, `Full`)
- light and dark themes, one file each in `web/themes/`, that can follow the system, an optional translucent window background, and refined transitions with `prefers-reduced-motion` support
- a zero-dependency static linter (`npm run lint`), repeat-run benchmark script (`scripts/bench-all.sh`) and evidence-capturing verification script (`scripts/verify.sh`)

![Write On editor showing the welcome piece with tools enabled and the pointer on a word with alternatives](docs/images/tools.png)

## Build and run

This fork has no published releases yet. Build the app from source on your Mac.

You need:

- a Mac with Apple silicon running macOS 13 or later
- the Xcode Command Line Tools (`xcode-select --install`) with Swift 5.9 or later (full Xcode is not needed)
- Node 22 or later only if you want to run the unit tests (no npm packages are installed)

Build and open the app:

```sh
scripts/build-app.sh
open build/Write_On.app
```

Drag `build/Write_On.app` into Applications to keep it. To update a local build, run `git pull` and run `scripts/build-app.sh` again. `scripts/build-app.sh` automatically falls back to direct `swiftc` compilation if Command Line Tools hits the Swift 6.3.2 SwiftPM manifest link error (see [Development and testing](docs/development.md#prerequisites-and-build-layout)). Upstream v1.3.0 builds without this fork's additions are on [joeysim/write-on-replica/releases](https://github.com/joeysim/write-on-replica/releases).

The first window opens on a short welcome piece in read mode. Click the word count at the top left, or press `Ctrl+Shift+R`, to turn the tools on. Every later window starts blank, and **Help > The Welcome Piece** brings the sample back.

## What it does

Write On layers five tools onto a plain text surface, keeping your writing in one Markdown file.

- Alternatives stay under the text as hand-drawn underlines for words and sentences, or a margin bar for paragraphs. Rest the pointer on underlined text and press the arrow keys to cycle versions, or place the caret on underlined text and press `Ctrl+N` or `Ctrl+P` (`Tab` and `Shift+Tab` also cycle versions in Vim visual mode). Open the left panel (`Ctrl+Shift+A`) to add versions or type `??` for AI suggestions.
- Ghosted text (`Ctrl+/`) dims a word or passage so you can read the piece without it and revive it later.
- **Overflow** (`Ctrl+Shift+D`) opens a side panel for notes and stashed passages (`Ctrl+Shift+X`) saved inside the same file.
- **The Lab** (`Cmd+K`) runs AI passes from the keyboard that underline weak sentences, filler or typos and preview 10%, 20%, 30% and 50% trims. Accepted trims ghost cuts instead of deleting them, and the Lab never rewrites your prose.
- Formatting and customization include bold and italic (`Ctrl+B` or `Cmd+B`, `Ctrl+I` or `Cmd+I`, or typing `**bold**` and `*italic*`), `Tab` typing a tab in the text, themes, a translucent window background, selectable writing fonts and text size (`12px` to `40px`) in **Settings > Appearance**, and an interactive **Keys** editor synced with `keybindings.json` alongside optional Vim mode in **Settings > Shortcuts**.
- Saving writes one ordinary Markdown file with Overflow after `<!-- overflow -->` and alternatives in a trailing `<!-- write_on {...} -->` comment. Documents auto-save as you type with no save prompts on close or quit: untitled pieces stay in `~/Library/Application Support/Write_On/Drafts` and reopen on relaunch, file-backed documents save back to their file automatically, and **Save** / **Save As** stay optional.

## Main shortcuts

As in the original clips, the app's own shortcuts use Control on macOS, alongside standard Command keys for files, editing, the Lab and text size. Every action is also in the menu bar, and right-clicking text opens **Alternatives**, **AI Alternatives**, **Ghost** and **Stash**.

| Shortcut | Action |
| --- | --- |
| `Cmd+P` | Open the searchable Command Palette |
| `Ctrl+Shift+R` or click word count | Toggle read mode |
| `Ctrl+Shift+A` | Open the alternatives panel for the selection or word |
| `Ctrl+Shift+G` | Request AI alternatives for the selection or word |
| `Ctrl+N` / `Ctrl+P` | Cycle versions when the caret is on underlined text (in plain text, move down or up a line) |
| `Tab` | Type a tab in the text (Vim insert or Vim off), or cycle versions in Vim visual mode |
| `Ctrl+/` | Ghost or revive the selection or word |
| `Ctrl+B` / `Cmd+B`, `Ctrl+I` / `Cmd+I` | Toggle bold or italic |
| `Ctrl+Shift+X` | Stash the selection or paragraph in Overflow |
| `Ctrl+Shift+D` | Toggle the Overflow panel |
| `Ctrl+Shift+C` | Toggle the Review sidebar (`Ctrl+Shift+]` / `[` navigate, `Ctrl+Shift+Return` apply, `Ctrl+Shift+E` resolve) |
| `Ctrl+Return` | Move selected Overflow text into the page |
| `Ctrl+U` or `M↓` icon | Open the Markdown and saved-file view |
| `Cmd+K` | Open or close the Lab menu (`Ctrl+J`/`Ctrl+K` or arrows for ideas, `Tab`/`Shift+Tab` for trim levels, `Return` to run, `Escape` to close) |
| `Ctrl+S` / `Cmd+S`, `Ctrl+O` / `Cmd+O` | Save to a file (optional) or open a file |
| `Ctrl+Shift+P` | Open X's compose page with the piece |
| `Cmd+=`, `Cmd+-`, `Cmd+0` | Increase, decrease or reset text size |
| `Cmd+,` | Open **Settings** |

Open **Settings > Shortcuts** to record, clear or reset shortcuts directly in the app, or choose **Write On > Open Keybindings File** to reveal `~/Library/Application Support/Write_On/keybindings.json`. Both stay in step.

## Documentation

Read the guides in `docs/` for full user instructions, architecture and contributor details:

- [User guide](docs/using.md): auto-save, Lab keyboard flow, themes and how to add one, shortcut customization, fonts, text size, AI providers and **Settings**, the Markdown file format, Vim mode, design decisions and differences from the original clips
- [Commands, keys and modes](docs/keybindings.md): the **Settings > Shortcuts** editor, `keybindings.json`, reserved keys, command names, modal keymaps, Lab keys and Vim bindings
- [Architecture](docs/architecture.md): the Swift shell, the `WKWebView` editor, the message bridge, auto-save and session restore, AI networking and the keychain, and verification
- [Development and testing](docs/development.md): scripts, linting, unit tests, `scripts/verify.sh`, headless UI scenarios, benchmarks, signing, versioning and manual checks
- [Agent guide](AGENTS.md): repository invariants, build/test commands and review traps for coding agents
- [Changelog](CHANGELOG.md): release history and unreleased fork changes

## Credits and license

Write_On is Jason Fried's idea, design, name and interface wording from [his post on X](https://x.com/jasonfried/status/2105403067793584590). This project is unofficial, not connected with him and not endorsed by him. No code, video clip, frame or essay of his is in this repository.

Joey Simhon created this replica at [joeysim/write-on-replica](https://github.com/joeysim/write-on-replica) and holds the MIT copyright on the upstream codebase. Iury Souza maintains this fork at [iurysza/write-on-replica](https://github.com/iurysza/write-on-replica).

Bundled fonts in `web/fonts/` are IBM Plex Mono (IBM Corp.) and Caveat (The Caveat Project Authors), each under the SIL Open Font License 1.1. The palettes of the bundled themes in `web/themes/` (Catppuccin, Gruvbox, Nord, Rosé Pine, Solarized and Tokyo Night) are their authors' work under the MIT license; each file names its source. The FNV-1a hash and mulberry32 generator in `web/src/editor/wobble.js` are public-domain algorithms. The X and LinkedIn icons in `web/index.html` are their owners' trademarks. No third-party Swift or JavaScript packages are used.

The code and documentation in this repository are released under the [MIT license](LICENSE), copyright 2026 Joey Simhon. The license covers only what was written for this project, not Write_On's name or design.
