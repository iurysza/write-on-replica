# Module overviews

What each major module does and how it fits the rest of the app. These notes used to be the header comments of the files they describe. They moved here so the code carries no prose that can drift from it. If you change how a module fits the system, update its entry.

## Page (web/src)

### Editor

- **`editor/editor.ts`**: the editing surface. The document lives here as blocks and groups (see `doc/format.ts` and `doc/model.ts`). The DOM under `root` is a rendering of it. Two kinds of edit keep them together:
  - The browser handles typing and deleting inside one paragraph, and the editor reads the result back.
  - Everything that changes structure or must respect marks is done on the blocks and rendered. That covers Return, joining lines, deleting across lines, pasting, typing at the edge of a group or ghost run, and all commands.

  Every change, of either kind, goes through one history and ends by normalizing the document. Groups therefore never end up duplicated, orphaned or out of step with their text.
- **`editor/dom.ts`**: blocks to DOM and back. In the page every block is a single flat `<p>`:
  - Headings carry `data-h`, code blocks `data-code`, blockquotes `data-quote`, and lists `data-list="ul"` or `data-list="ol"`.
  - Paragraph groups carry `data-vid`.
  - Runs are text wrapped in `<span data-vid>` and `<span data-ghost>`, nested the way `doc/format.ts` writes them.
  - Bold, italic and inline code use `<strong>`, `<em>` and `<code>`.
- **`editor/selection-paint.ts`**: a custom selection layer painted inside `#underlay`.
  - Multi-paragraph and Vim Visual Line selections render as one padded frame with a left margin rail.
  - Partial and inline selections render as merged rounded pills.
  - The native DOM selection stays active underneath for copy, paste, drag and commands.
- **`fx/explosion.ts`**: explosions, drawn on a canvas over the whole window. A burst is built once, from a seed, as a list of things with fixed numbers: pieces of text, balls of fire, sparks, debris, embers and smoke. The position of each one at any moment follows from those numbers and the time alone. So a burst looks the same every time, can be drawn at any moment for a scenario to inspect, and can run backward, which is how undo puts a blown-up alternative back.

### Shell boundary and commands

- **`native.ts`**: the page's only door to the shell. Inside the app every call goes over the bridge. In an ordinary browser a small shim answers instead, so the page can be developed without the app.
- **`types/bridge.ts`**: the typed contract between the Swift shell and the WKWebView. Message names must match `web/src/bridge-contract.ts`, and `scripts/lint.mjs` enforces that.
- **`types/json.ts`**: what crosses a boundary into the page: JSON from a file, `localStorage`, the model, or a message from the Swift shell. Every such value is a `JsonValue` until a decoder in this file, or a parser built from them, turns it into a domain type. These guards are the one place the page asks a raw value what it is. The rest of the code branches on domain values.
- **`commands.ts`**: named commands, meaning what a key, a menu item or the menu bar asks the page to do. Features register what they can do. Asking for a command that nothing has registered, or that says it cannot run just now, does nothing. Which keys ask for which command is in `keys/keymap.ts`.

### Keys

- **`keys/keymap.ts`**: which keys ask for which command. Each mode has a table of keys, and one table, `global`, applies in every mode. A key is looked up in the table of the current mode, then in `global`. Keys come from two places:
  - the defaults, which the app and its features provide
  - the person's own `keybindings.json`, which replaces the default keys of each command it names

  A key the person assigns is taken away from any default that had it. Nothing here knows about the page; `features/shortcuts.ts` connects it.
- **`keys/catalog.ts`**: builds the live command catalog for **Settings > Shortcuts** from `keys/defaults.ts` and the active keymap, so Swift never keeps a hard-coded copy of the commands. Editing `keybindings.json`, checking reserved keys and resolving conflicts all live in `Sources/WriteOn/KeyBindingsEditor.swift`, which is the only writer of `keybindings.json`.

### Document model

- **`doc/vim.ts`**: pure Vim motions and edits over the block document model.
  - Each block is one logical line (see `doc/blocks.ts`).
  - A position is `{ block, offset }` in UTF-16 code units. It is always stepped and clamped on grapheme cluster boundaries, so emoji, ZWJ sequences, flags and combining marks are never split.
  - Nothing here touches the DOM or editor state. Every edit returns new blocks, a caret position and, when it removes or yanks text, the register entry to keep.
- **`doc/proposal.ts`**: what a Lab pass proposes. A proposal is held beside the document and is never part of it until the writer accepts it. It holds the passages a trim would cut, the passages a marking pass points at, and the fixes the typo pass would make. The model is offered the paragraphs without their ghosted text, which the writer has already set aside. What comes back has been checked by `ai/parse.ts` and refers to that offered text. This module ties it back to the blocks.
- **`doc/trim.ts`**: checking a trim and counting it out. The AI is asked to return each sentence with words removed, and nothing it sends is trusted. `alignDeletion` accepts a shortened text only if it can be reached from the original by deleting tokens, and reports exactly which stretches were deleted. Any rewording is refused. The end of the file chooses what each trim level takes, from what the sentences could lose and from the sentences themselves. The Lab fades those stretches.

### AI

- **`ai/client.ts`**: the page's side of an AI request. The shell does the asking because it holds the key. The page starts a request over the bridge and receives the answer as events, a piece at a time:

  ```text
  page  -> shell   ai.start  { id, messages, maxTokens, effort, schema? }
  shell -> page    ai.delta  { id, text }      as the answer streams
                   ai.done   { id }
                   ai.error  { id, message, cutShort }   one line a person can read;
                             cutShort if the answer ran out of room after it began
  page  -> shell   ai.cancel { id }
  page  -> shell   ai.model  {} -> { model }   the name of the model in force
  ```
- **`ai/prompts.ts`**: what the app asks the model. Pure functions take text and return the messages, the limits and, for the Lab, the JSON shape the answer must have. Nothing here talks to the network. The shell does that, with a key the page never sees.
- **`ai/parse.ts`**: reading what the model sends back. Nothing here trusts the answer. Suggestions are cleaned and de-duplicated. Lab results are checked against the text they claim to be about before the app acts on them.

### Features

- **`features/lab.ts`**: the Lab. A popover over the LAB button offers passes the model can make over the piece: four trims, five kinds of mark, and a hunt for typos. The model never rewrites anything.
  - For a trim, the model is asked what each sentence could lose and how much the piece needs it. This module counts out what the chosen level calls for and fades it in place.
  - For a mark, the model points and says why.
  - For typos, the model points and offers the correction.

  Whatever the model sends back is accepted only where it is the writer's own text, cut or quoted (`ai/parse.ts`, `doc/trim.ts`). Nothing changes until the writer accepts it.
- **`features/panel.ts`**: the alternatives panel, which shows the variants of one group as a list of editable rows. The row showing in the page is the active one. Arrow keys and clicks move it, and typing in an empty row writes a new alternative. The group being worked on is the target. A word with no alternatives becomes a group of one while it is the target, so it is marked in the page and has a row to sit in. `alternatives.adopt` and `alternatives.release` handle that.
- **`features/vim.ts`**: basic Vim mode, built on the keymap layer (see [keybindings.md](keybindings.md)). It is off by default (`ui.get('vim')`).
  - When enabled, it defines the `normal` mode on `keys`.
  - It registers every motion, insert entry and operator as a named command before `keys.load`, so `keybindings.json` can rebind any of them.
  - All edits go through `editor.change` and `doc/blocks.ts`, so alternatives, ghosting, undo and autosave stay intact.
- **`features/review.ts`**: the Review sidebar, in-text highlight interaction, in-place suggestion application, and the CLI's read and review bridge handlers. Suggestions are separate from alternatives (`data-vid` groups). Applying a suggestion edits the document directly, as one normal undo step.
- **`features/overflow.ts`**: Overflow, a panel down the right of the window for writing the writer wants nearby but not in the piece. Its text belongs to the document: it is saved in the same file and shares the page's one history. `doc/overflow.ts` works out what moves between the two and how the gaps close behind it.
- **`features/ghost.ts`**: ghost text, which dims a passage in place so the piece can be read without it, and brings it back later. `doc/ghost.ts` works out what the command acts on. The dimming itself is a rule in `styles/editor.css`.
- **`features/files.ts`**: files. The shell does the reading and writing. The page knows what the document is, so it says what to write, debounces autosaves so typing stays fast, and hands over its latest text whenever the shell flushes (on close, quit, focus loss or sleep).
- **`features/palette.ts`**: the Cmd+P command palette, a keyboard-first launcher for any command. It pulls commands from the live keymap catalog. Before moving focus to the search field it snapshots command availability, focus and selection. It restores focus and selection before running the command, so editor, Overflow and Vim visual commands act on the exact state the writer left.
- **`features/dom.ts`**: typed lookups of the page's fixed elements in `web/index.html`. A missing element means a broken page, so these throw at once instead of leaving a null to fail later in a listener.

### Appearance settings

Each of these is chosen in Settings and kept with the other settings, so it holds from one launch to the next. Every open window follows when it changes. The stylesheets read each one from a custom property on `<html>`.

- **`theme.ts`**: what a theme is. A theme is one small file of named colors in `web/themes`. This module defines everything about themes that is not a color:
  - which names a file must give and which it may
  - how missing colors are worked out from the ones given
  - how the page is told, through the custom properties of `styles/base.css`
  - how far a translucent window may let the desktop through
  - what a theme must meet for its text and marks to be readable

  It never touches the page. `tests/unit/theme.test.js` runs it over every file in `web/themes`.
- **`features/theme.ts`**: the app's colors in use: the theme chosen in Settings, and whether the window is translucent. The shell decides which theme a window is in. It knows the light and dark choices and whether the system is in light or dark appearance. The page is told the theme's name, reads its file from `web/themes` and sets its colors on `<html>`, over those of `styles/base.css`. The default theme sets nothing, because `base.css` already has its colors. A translucent window has no background of the page's own: the shell paints the theme's background behind the page, at the strength set in Settings.
- **`features/font.ts`**: the font of the piece, in `--write`. The editor, the versions in the alternatives panel, Overflow and the source view use it. A font that is missing on this Mac, because it was removed or the settings came from another Mac, leaves the text in the default font.
- **`features/textsize.ts`**: the size of the piece's text, in `--size` and `--line` (the distance between lines). Commands make it larger, smaller or back to the default. The marks are drawn to the same scale (`editor/decor.ts`).
- **`features/textwidth.ts`**: the width of the writing column, in `--column`. Narrower windows still clamp the page inside the gutters (`web/styles/editor.css`).
- **`features/uisize.ts`**: the interface font size (**Settings > Appearance > Interface**), in `--ui-scale`. It scales interface text and leaves the piece's text to the text size setting.

## Shell (Sources)

- **`WriteOn/DocumentLifecycle.swift`**: one document window's lifecycle, as a pure value-type state machine. The controller holds a `DocumentState`, feeds it `DocumentEvent`s and carries out the `DocumentEffect`s it gets back. Nothing here touches AppKit, WebKit or the disk, so every transition is unit-tested (`tests/swift/lifecycle_machines_test.swift`). The three parts of the state are the single source of truth:
  - `identity`: what the document is (untitled, recovered or a file). A file problem can only exist for a file, so "no file, but conflicted" cannot be represented.
  - `persistence`: how far the disk has caught up with the page.
  - `lifecycle`: open, closing, closed with writes still queued, or closed.
- **`WriteOn/AIWire.swift`**: how the shell speaks to each kind of AI service: where requests go, how one is worded, how the key travels with it, and how the answer is read. The page knows none of this. It asks in its own terms (`ai.start`), and the shell words the request for whichever service is configured.
- **`WriteOn/AppSettings.swift`**: what the app remembers between launches. The page keeps its interface choices here (read mode, sound, Vim mode) as one small dictionary. A scripted run gets its own in-memory store, so tests neither see nor disturb what the person using the app has chosen.
- **`WriteOn/UITestHarness.swift`**: runs one scenario from `tests/ui` inside the real web view and exits with its result. The scenario is JavaScript evaluated in the page. Through the bridge it can take snapshots and ask for native mouse and key events. Those events travel the same path as a person's: AppKit, WebKit's event handling, then the DOM.
- **`WriteOnCLI/main.swift`**: `writeon`, the local command-line tool for reading and reviewing. It talks to Write On's local Unix-domain socket using newline-delimited JSON-RPC. It has no external dependencies and never edits or formats text directly.

## Tests and tooling

- **`tests/swift/*.swift`**: transition tests for the pure Swift state machines: the document and app lifecycles, `UpdateMachine`, `RequestDeduplicator`, the control server's socket lock, `Credentials` with its login-shell cache, the settings generation, the key bindings cache, the Shortcuts banner and the Shortcuts filter. They are not built by SwiftPM. `tests/unit/swift-machines.test.js` builds them together with the app sources they test.
- **`tests/unit/swift-machines.test.js`**: builds and runs those Swift tests against the app's own Foundation-only sources. The binary is cached under `.build/swift-tests/`, keyed by the SHA-256 of its inputs, so a repeat run only executes it.
- **`tests/ui/ai-gateway.js`**: the shell's AI client and its settings, tested against a stand-in for the gateway (`tests/ui/support/fake-gateway.mjs`). The stand-in answers each request as the request asks: well, badly, slowly or not at all. No request leaves the Mac and no real key is used. The run gets the stand-in's address and a key the stand-in knows, and the client refuses any other address. This file covers OpenAI's chat completions and everything the two protocols share: which key, which address, and what a scripted run may reach.
- **`tests/ui/ai-anthropic.js`**: the shell's AI client speaking Anthropic's Messages API. Like Anthropic's own service, the stand-in refuses a request that has no version header, has no `max_tokens`, or puts a system message among the messages.
- **`scripts/screenshots.js`**: takes the README's pictures. `scripts/screenshots.sh` runs it the same way a UI scenario is run.
- **`.github/workflows/release.yml`**: publishes a release when its tag is pushed (`scripts/release.sh` pushes it). It can also be run by hand, from the Actions tab, for a tag whose release went wrong. The workflow then:
  1. builds the app from the tagged commit on GitHub's own Mac and tests it
  2. packages it the way `scripts/package.sh` does, and runs it once more from the zip
  3. publishes it with what `CHANGELOG.md` says about that version

  When the repository's secrets hold the project's signing identity, the app is signed with it, as on the Mac that made it. Otherwise it is signed ad hoc.
