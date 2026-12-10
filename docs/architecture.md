# Architecture

Write On is a native macOS Swift and AppKit shell wrapped around a zero-dependency web editor inside a `WKWebView`. The shell owns windows, files, settings, the keychain, the menu bar and network traffic. The web page owns the document model, editing surface, visual overlays, modal keyboard layer and AI prompt logic.

A narrow message bridge (`Bridge.swift` and `web/src/native.js`) is the only channel between the two halves. Nothing in the page touches disk, reads API keys or opens network connections directly.

## System overview

The repository contains 15 Swift source files in `Sources/WriteOn/`, 58 ES modules in `web/src/`, 6 stylesheets in `web/styles/`, 23 unit test suites in `tests/unit/`, 77 UI scenarios in `tests/ui/` and 18 scripts in `scripts/`. Neither side uses third-party packages or a JavaScript bundler.

```mermaid
flowchart LR
    subgraph Page["Web page (WKWebView, web/)"]
        Features["features/ and fx/"]
        Editor["editor/ (DOM and SVG decor)"]
        Pure["doc/, ai/ and keys/ (pure JS)"]
        NativeJS["native.js"]
        Features --> Editor
        Features --> Pure
        Editor --> Pure
        Features --> NativeJS
    end

    subgraph Shell["Swift shell (AppKit, Sources/WriteOn/)"]
        Bridge["Bridge.swift"]
        DocWin["DocumentWindowController.swift"]
        AppDel["AppDelegate.swift and MainMenu.swift"]
        Assets["AssetSchemeHandler.swift"]
        Files["FileStore.swift"]
        Keys["KeyBindings.swift and AppSettings.swift"]
        AI["AIClient.swift, AIWire.swift and Credentials.swift"]
        Updates["Updates.swift"]
        Bridge <--> DocWin
        DocWin --> AppDel
        DocWin --> Assets
        DocWin --> Files
        DocWin --> Keys
        DocWin --> AI
        AppDel --> Updates
    end

    subgraph External["macOS and network"]
        Disk["Markdown files, Drafts and session.json"]
        Keychain["Login keychain and login shell"]
        AIService["AI service (OpenAI or Anthropic wire)"]
        Browser["Default browser (x.com/intent/post only)"]
        GitHub["GitHub Releases"]
    end

    NativeJS -- "native.call (18 methods)" --> Bridge
    Bridge -- "bridge.emit (9 events) and bridge.ask (1)" --> NativeJS
    Files --> Disk
    AI --> Keychain
    AI --> AIService
    DocWin --> Browser
    Updates --> GitHub
```

Three design principles govern the codebase:

- the document is plain data (`blocks`, `groups` and `overflow`), and the DOM inside `#editor` is a projection of that data
- all document rules, file parsing, keymap matching and AI response validation live in pure JavaScript modules tested directly in Node (`node --test`)
- untrusted boundaries are enforced in Swift: the page never receives API keys, and AI outputs are checked against the writer's actual text before the editor acts on them

### Sandbox and trust boundaries

The shell restricts what the `WKWebView` can load, store or reach (`Sources/WriteOn/DocumentWindowController.swift:204-224`, `450-471`):

- `AssetSchemeHandler` serves bundled assets only at `writeon://app/`, resolves symlinks and rejects any path outside the web root (`Sources/WriteOn/AssetSchemeHandler.swift:31-42`)
- `decidePolicyFor navigationAction` allows only `writeon://app` and cancels every other navigation (`Sources/WriteOn/DocumentWindowController.swift:451-462`)
- `createWebViewWith` returns `nil`, preventing popups or child web views (`Sources/WriteOn/DocumentWindowController.swift:464-471`)
- `configuration.websiteDataStore` is `.nonPersistent()`, so WebKit writes no cookies, caches or local storage to disk (`Sources/WriteOn/DocumentWindowController.swift:209`)
- `browser.open` accepts only `https://x.com/intent/post` and rejects every other URL (`Sources/WriteOn/DocumentWindowController.swift:353-359`)
- API keys remain in `Credentials` and `AIClient`; the page sends prompt payloads over `ai.start` and receives streamed text deltas

## Startup lifecycle

Launching the app coordinates native window creation with asynchronous page initialization so the user never sees a blank white flash or unstyled controls before read mode is applied.

```mermaid
sequenceDiagram
    participant Main as main.swift
    participant App as AppDelegate
    participant Win as DocumentWindowController
    participant Web as web/src/main.js

    Main->>App: setActivationPolicy(.regular or .accessory) and run()
    App->>App: locateWebRoot(), build MainMenu, check --ui-test
    App->>App: restoreStarts() (session.json and Drafts), open Finder URLs or untitledStart()
    App->>Win: init(webRoot, settings, store, keys, asking, ai, start)
    Win->>Win: register 18 bridge handlers and load writeon://app/index.html
    App->>Win: show() (defers up to 1 s until pageIsReady)
    Web->>Win: Promise.all(settings.get, keys.get, doc.start)
    Win-->>Web: interface flags, keybindings.json text, start payload
    Web->>Web: paint ui flags, remove is-booting, wire features and vim
    Web->>Web: keys.listen(), keys.load(), files.show(start)
    Web->>Win: keys.resolved (menu shortcuts and config problems)
    Win->>App: MainMenu.show(keys.menu)
    Web->>Win: app.ready (after document.fonts.ready)
    Win->>Win: present window and focus webView
```

If the WebKit content process terminates mid-session, `webViewWebContentProcessDidTerminate` cancels in-flight AI requests for that window and reloads `writeon://app/index.html` (`Sources/WriteOn/DocumentWindowController.swift:484-489`). On the reload, `takeStart()` notices `startTaken == true` and restores unsaved work from the window's draft in `Drafts` or re-reads the saved file (`Sources/WriteOn/DocumentWindowController.swift:515-531`).

## The Swift shell

`Sources/WriteOn/` builds as one SwiftPM executable target (`Package.swift:4-11`) targeting macOS 13 and Apple silicon (`scripts/build-app.sh:14`).

| File | Responsibility |
| --- | --- |
| `main.swift` | Creates `NSApplication`, switches activation policy to `.accessory` for `--ui-test` runs and starts the run loop (`main.swift:10-11`). |
| `AppDelegate.swift` | Owns the open `DocumentWindowController` list, `MainMenu`, `AppSettings`, `FileStore`, `KeyBindings`, `Credentials`, `AIClient`, `SettingsWindowController` and `Updates`. Coordinates session restoration (`restoreStarts`), window cascading (`+24, -24`), file and closed-draft routing, keybinding reload on activation (`applicationDidBecomeActive`), and silent flushes on resign-active, Mac sleep (`NSWorkspace.willSleepNotification`) and quit (`applicationShouldTerminate`). |
| `DocumentWindowController.swift` | One controller per window. Hosts `EditorWindow` and `EditorWebView`, registers the 18 production bridge handlers, enforces navigation policy, tracks `dirty`, `fileURL`, `diskKnownText`, `autosaveProblem` and `flags`, and runs auto-save, `flush(closing:then:)` and explicit save flows. |
| `Bridge.swift` | Implements `WKScriptMessageHandlerWithReply` for page-to-shell requests (`on`), `evaluateJavaScript` for shell-to-page events (`emit`) and `callAsyncJavaScript` for shell-to-page questions (`ask`). |
| `AssetSchemeHandler.swift` | Serves `writeon://app/...` from `WRITEON_WEB_ROOT`, the app bundle's `Resources/web/` or `./web/` (`locateWebRoot`, lines 18-29) with `Cache-Control: no-store`. |
| `FileStore.swift` | Owns the serial `ioQueue`, reads files (UTF-8, detected encoding, Latin-1 fallback, `read`, line 123), writes atomically while preserving attributes and symlinks (`write`, line 136), manages recent documents, `Drafts/<id>.json` (`keep`, line 217; `closedDrafts`, line 268) and `session.json` (`saveSession`/`loadSession`, lines 274-291), and defines `Asking` and `Panels`. |
| `AppSettings.swift` | Stores preferences in `UserDefaults.standard` or an in-memory map for tests: interface flags (`read`, `sound`, `vim`, `textSize`, `font`), AI overrides (`ai.address`, `ai.model`, `ai.format`) and update metadata. Clamps `textSize` to 12 through 40 in steps of 2 (`textSize(from:)`, lines 124-132) and validates writing font names (`fontName(from:)`, lines 166-171). |
| `SettingsWindowController.swift` | Builds the four-section AppKit **Settings** window (`General`, `Appearance`, `AI` and `Shortcuts`) with grouped cards, persists API keys through `Credentials`, queries `/models` asynchronously, runs **Test connection**, reveals `keybindings.json` and broadcasts `sound`, `vim`, `textSize` and `font` changes to every open window. |
| `Credentials.swift` | Wraps `KeychainSecret` and `MemorySecret`, resolves keys and AI env vars across Settings, process environment and `LoginShell.read()`, and enforces LunaRoute key isolation. |
| `AIClient.swift` | Manages concurrent streaming tasks keyed by `"\(owner)/\(id)"`, blocks redirects (`Stays`), blocks non-local `http` (`isNearby`), adapts to provider refusals (`Ways`), doubles token budgets on silent truncation and redacts keys from error strings. |
| `AIWire.swift` | Translates neutral `AIWire.Asked` requests to OpenAI chat completions or Anthropic messages, builds auth headers, detects refusal fields and parses SSE streams or whole JSON replies. |
| `KeyBindings.swift` | Reads and creates `~/Library/Application Support/Write_On/keybindings.json`, caches resolved menu shortcuts and converts chord strings to `NSEvent.ModifierFlags` (`equivalent`, lines 75-93). |
| `MainMenu.swift` | Builds the macOS menu bar and updates item shortcuts dynamically from resolved keybindings by matching `command.<name>` identifiers (`show`, lines 27-35). |
| `Updates.swift` | Checks `WriteOnUpdates` in `Info.plist`, downloads release zips over HTTPS, verifies the designated code-signing requirement against the running app and installs on quit. |
| `UITestHarness.swift` | Dormant unless launched with `--ui-test`. Registers `test.*` bridge handlers, injects `tests/ui/_harness.js`, dispatches native AppKit and WebKit input events and guards against activation or `UserDefaults` mutation. |

`EditorWebView` overrides `undo(_:)` and `redo(_:)` to route **Edit > Undo** and **Edit > Redo** into the page's document history instead of WebKit's native undo stack (`Sources/WriteOn/DocumentWindowController.swift:38-52`). `AppDelegate.typingDefaults` disables WebKit spell checking, grammar checking and smart substitutions by default so the user's literal characters stay intact unless turned on in the **Edit** menu (`Sources/WriteOn/AppDelegate.swift:50-60`).

## The web editor

The web layer in `web/` consists of `web/index.html`, 6 stylesheets in `web/styles/` and 58 ES modules under `web/src/`. `web/styles/base.css` defines the measured palette (`#050a1c` background, `rgb(245, 209, 192)` text, `rgb(129, 124, 212)` accent), bundled fonts (`IBM Plex Mono` and `Caveat`), the `--write` font custom property and layout variables (`--column: 780px`, `--gutter: 44px`, `--line: 36px`).

```mermaid
flowchart TD
    Main["main.js (composition root)"]
    State["state.js (UI flags on body) and commands.js"]
    Features["features/ (20 feature controllers)"]
    FX["fx/ (sound.js, explosion.js, flee.js)"]
    Editor["editor/ (editor.js, dom.js, selection.js, decor.js, wobble.js)"]
    Doc["doc/ (15 pure modules: blocks, format, model, history, autosave, vim, trim...)"]
    AI["ai/ (prompts.js, parse.js, client.js)"]
    Keys["keys/ (chord.js, keymap.js, defaults.js, lab.js, config.js)"]
    Native["native.js (bridge client and browser shim)"]

    Main --> Features
    Main --> Editor
    Main --> FX
    Main --> State
    Features --> Editor
    Features --> Doc
    Features --> AI
    Features --> Keys
    Features --> State
    Features --> FX
    Features --> Native
    Editor --> Doc
    AI --> Native
```

### Module groups

- `web/src/` top-level modules (7 modules): `main.js` wires the app and exposes `window.writeOn`; `native.js` implements the bridge client and browser shim; `state.js` mirrors UI flags onto `<body>`; `commands.js` holds the command registry; `sample.js` builds the welcome and blank documents; `textsize.js` and `font.js` hold pure text-size and font-stack helpers shared with Swift conventions.
- `web/src/doc/` (15 pure modules, no DOM): `model.js` defines alternative groups (`{ scope, variants, active, ai? }`); `blocks.js` implements block splits, merges, deletions, emphasis, group updates and `normalizeBlocks`; `format.js` converts between HTML, blocks, plain text and the Markdown file format; `history.js` maintains undo and redo snapshots with typing coalescing; `autosave.js` implements the pure auto-save scheduler and revision state machine (`AUTOSAVE_DEBOUNCE_MS`, `AUTOSAVE_MAX_MS`, `holdFile`, `prepareFlush`); `emphasis.js` handles `**bold**` and `*italic*` syntax; `vim.js` implements grapheme-aware Vim motions, operators and visual ranges; `trim.js` and `proposal.js` compute Lab trims and track Lab marks across edits; `target.js`, `ghost.js`, `overflow.js`, `text.js`, `ids.js` and `tone.js` handle targeting, counting, safe IDs and tick tones.
- `web/src/editor/` (5 modules): `editor.js` owns the live `{ blocks, groups, overflow }` state and `contenteditable` root; `dom.js` maps blocks to `<p>` elements and back; `selection.js` converts DOM ranges to `{ block, offset }` positions; `decor.js` paints SVG underlines, dots, margin bars and hover/caret tints in separate overlay and underlay layers; `wobble.js` generates deterministic hand-drawn SVG stroke paths using FNV-1a and mulberry32.
- `web/src/ai/` (3 modules): `prompts.js` builds prompts, token budgets and strict JSON schemas for alternatives and the 7 Lab kinds; `parse.js` streams line-based suggestions, parses partial JSON lists and validates Lab quotes against the document; `client.js` tracks active `ai.start` requests over `native`.
- `web/src/keys/` (5 modules): `chord.js` parses and formats key chords; `keymap.js` stores per-mode and `global` bindings and tracks multi-key sequences; `defaults.js` defines the 33 built-in commands and default shortcuts; `lab.js` holds pure Lab menu navigation transitions, key classification and badge formatting; `config.js` strips JSONC comments and trailing commas and renders the commented `keybindings.json` template.
- `web/src/features/` (20 modules): `alternatives.js`, `panel.js`, `ai-alternatives.js`, `lab.js`, `overflow.js`, `ghost.js`, `emphasis.js`, `files.js`, `sourceview.js`, `share.js`, `readmode.js`, `textsize.js`, `font.js`, `tab.js`, `shortcuts.js`, `vim.js`, `contextmenu.js`, `cards.js`, `tooltips.js` and `reach.js`. `font.js` sets `--write` on `<html>`, verifies font availability via two-fallback width probing (`resolves`) and dispatches `loadingdone` and `resize` so SVG marks, block caret and Source view re-measure. `tab.js` registers `text.tab` and `text.tabBack` so `Tab` writes a tab character inside `#editor` when typing is active and no overlay covers the page.
- `web/src/fx/` (3 modules): `sound.js` synthesizes Web Audio ticks, booms and thumps; `explosion.js` renders reversible particle bursts on `#fx`; `flee.js` moves the LinkedIn button away from the pointer.

### Dual-path editing and normalization

`createEditor` in `web/src/editor/editor.js:52-120` uses two paths to keep typing fast while preserving document invariants:

1. Simple character typing and single-paragraph deletions are handled natively by WebKit inside `contenteditable`, then read back from the mutated `<p>` via `readBlock` (`web/src/editor/dom.js`) and reconciled into `blocks`.
2. Structural edits (Return, line joins, multi-line deletes, paste, typing at the edge of a group or ghost span, and every feature or Vim command) run through `editor.change(label, fn, opts)` (`web/src/editor/editor.js:109-120`), which clones `groups`, applies pure transforms from `web/src/doc/blocks.js`, normalizes via `doc.normalizeBlocks`, records one `History` snapshot (unless `record: false`) and patches only changed `<p>` nodes in `render(blocks)` (`web/src/editor/editor.js:70-91`).

`normalizeBlocks` (`web/src/doc/blocks.js:515`) guarantees that alternative groups never nest, orphaned group IDs are dropped, duplicated IDs are cleaned and each group's active variant stays synchronized with the text shown in the paragraph.

`decor.js` reads character bounding boxes from the DOM without injecting markup into the text (`web/src/editor/decor.js:88-100`). It draws underlines and dots in `#decor` above the text and hover or keyboard-caret tints in `#underlay` below the text, aligning 3px dots to physical display pixels (`dotGrid`, lines 39-51) and scaling offsets when `textSize` changes.

## The message bridge

`Sources/WriteOn/Bridge.swift` and `web/src/native.js` implement three message patterns. When opened outside the macOS app (for example via `scripts/dev-server.sh`), `web/src/native.js:18-53` substitutes an in-browser `shim` backed by `localStorage` and canned AI suggestions.

### Page to shell (`native.call` -> `bridge.on`)

All 18 production handlers are registered in `DocumentWindowController.registerBridgeHandlers()` (`Sources/WriteOn/DocumentWindowController.swift:322-427`):

| Method | Direction payload and reply | Purpose |
| --- | --- | --- |
| `app.info` | `{}` -> `{ inApp, version }` | Reports app environment and `CFBundleShortVersionString`. |
| `app.ready` | `{}` -> `null` | Signals fonts loaded and initial document rendered; reveals deferred window. |
| `settings.get` | `{}` -> interface dictionary | Loads remembered flags (`read`, `sound`, `vim`, `textSize`, `font`). |
| `settings.set` | `{ ...changes }` -> `null` | Persists interface flags and broadcasts `textSize` to other windows. |
| `clipboard.write` | `{ text }` -> `null` | Writes text to `NSPasteboard` (or an isolated pasteboard in `--ui-test`). |
| `browser.open` | `{ url }` -> `null` | Opens `https://x.com/intent/post` in the default browser; rejects all other URLs. |
| `doc.start` | `{}` -> `{ kind, text?, name? }` | Returns initial window content (`welcome`, `blank`, `file`, `draft`, or `recovered`). |
| `doc.state` | `{ dirty, name, flags, can }` -> `null` | Syncs window title, edited dot, menu checkmarks and Undo/Redo state. |
| `file.save` | `{ text, as? }` -> `{ saved }` | Explicit save (prompting on Save As, first save, or external file change). |
| `file.open` | `{}` -> `null` | Opens `NSOpenPanel` and routes selected files via `AppDelegate.open`. |
| `doc.autosave` | `{ text, name, empty, pristine, holdFile, revision }` -> `{ status, note? }` | Auto-saves edits to the backing file or `Drafts/<id>.json` on `FileStore.ioQueue`. |
| `ai.start` | `{ id, messages, maxTokens, effort, schema? }` -> `null` | Starts a streaming AI request in `AIClient` scoped to the window's `id`. |
| `ai.cancel` | `{ id }` -> `null` | Cancels an in-flight AI request for this window. |
| `ai.model` | `{}` -> `{ model }` | Returns the active model name so the Lab card can show what it waits for. |
| `keys.get` | `{}` -> `{ text }` | Reads raw `keybindings.json` text (or `null` if absent). |
| `keys.resolved` | `{ menu, problems, template }` -> `null` | Updates `MainMenu` shortcuts, caches the config template and alerts on invalid entries. |
| `app.command` | `{ name }` -> `null` | Executes shell-owned commands (`new`, `close`, `settings`, `minimize`, `quit`) when rebound off Command keys. |
| `log` | `{ level, message }` -> `null` | Forwards uncaught page errors and `console.error` to shell `stderr` (`pageLogScript`, lines 430-445). |

### Shell to page (`bridge.emit` -> `native.on`)

The shell pushes 9 events over `window.__writeon.emit(event, payload)` (`Sources/WriteOn/Bridge.swift:80-86`):

| Event | Emitter | Payload |
| --- | --- | --- |
| `ai.delta` | `AIClient.start` (`AIClient.swift:68`) | `{ id, text }` streamed response chunk |
| `ai.done` | `AIClient.start` (`AIClient.swift:79`) | `{ id }` stream completed cleanly |
| `ai.error` | `AIClient.start` (`AIClient.swift:77`) | `{ id, message, cutShort }` human-readable failure |
| `file.opened` | `DocumentWindowController.load` (`DocumentWindowController.swift:549`) | `{ text, name }` loads a file into a pristine window |
| `draft.opened` | `DocumentWindowController.loadDraft` (`DocumentWindowController.swift:574`) | `{ kind, text, name }` loads an untitled or recovered draft into a pristine window |
| `doc.autosaved` | `DocumentWindowController.flush` (`DocumentWindowController.swift:797`) | `{ status, revision, note? }` reports the outcome of a shell-initiated flush |
| `menu.command` | `DocumentWindowController.command` (`DocumentWindowController.swift:891`) | `{ name }` runs a command chosen from the menu bar |
| `keys.changed` | `DocumentWindowController.keysChanged` (`DocumentWindowController.swift:896`) | `{ text }` reloads `keybindings.json` on app activation |
| `settings.changed` | `AppDelegate` (`AppDelegate.swift:21, 24, 30, 529`) | `{ sound }`, `{ vim }`, `{ font }` or `{ textSize }` syncs open windows |

### Shell to page question (`bridge.ask` -> `native.answer`)

One bidirectional question is driven by the shell: on window close, app quit, focus loss or Mac sleep, `DocumentWindowController.flush` calls `bridge.ask("flush")` (`Sources/WriteOn/DocumentWindowController.swift:769`, with a 3-second timeout so a hung web process cannot stall close or quit). `web/src/features/files.js:119` answers with `autosave.prepareFlush()`, returning the latest serialized snapshot, revision and `holdFile` state so the shell writes pending edits on `FileStore.ioQueue` before closing or exiting.

## Documents and saving

In memory, a document is a `DocState` object `{ html, groups, overflow }` (`web/src/doc/format.js:20`). On disk, `serialize(state)` (`web/src/doc/format.js:417`) writes standard Markdown readable by any editor, followed by optional HTML comments:

```markdown
# Heading

Visible paragraph with **bold**, *italic* and the active version of each group.

<!-- overflow -->

Text stashed in the Overflow panel.

<!-- write_on {"version":1,"html":"<p># Heading</p>...","groups":{...}} -->
```

When a document has no alternative groups (or only single-variant groups) and no ghosted text, `serialize` omits the `<!-- write_on ... -->` comment completely (`web/src/doc/format.js:363-417`). When opening a file edited in another program, `parse(fileText)` (`web/src/doc/format.js:536`) reconciles the visible Markdown against the saved `write_on` record, keeping alternatives whose text still appears in the file and returning a status note when anything was dropped.

### Auto-save, session restore and safe writes

`web/src/doc/autosave.js`, `web/src/features/files.js`, `Sources/WriteOn/DocumentWindowController.swift`, `Sources/WriteOn/AppDelegate.swift` and `Sources/WriteOn/FileStore.swift` handle persistence without blocking typing or showing save prompts on close or quit:

- On every recorded edit, `files.js` calls `autosave.markChanged()` and marks `dirty = true` so the **Save** icon lights after `SETTLE_MS = 420` ms (`web/src/features/files.js:12, 60-77`). `createAutosaveController` (`web/src/doc/autosave.js:7-57`) debounces writes for 800 ms (`AUTOSAVE_DEBOUNCE_MS`) and caps continuous-typing delay at 3 seconds (`AUTOSAVE_MAX_MS`), tracking `revision` and `epoch` so a late reply never clears a newer edit or leaks across a document switch.
- Auto-saves call `doc.autosave` (`DocumentWindowController.swift:378`), and window close, app quit (`applicationShouldTerminate`, `AppDelegate.swift:618`), focus loss (`applicationDidResignActive`, `AppDelegate.swift:153`) and Mac sleep (`NSWorkspace.willSleepNotification`, `AppDelegate.swift:86, 158`) call `flush(closing:then:)` (`DocumentWindowController.swift:746`). All file reads and writes serialize through `FileStore.ioQueue` so overlapping auto-saves and explicit saves cannot race on `diskKnownText`.
- Untitled documents write atomically to `~/Library/Application Support/Write_On/Drafts/<id>.json` (`FileStore.keep`, line 217). Open windows are recorded in `session.json` (`FileStore.saveSession`, line 274) and restored on the next launch by `AppDelegate.restoreStarts()` (`AppDelegate.swift:164`). Closing an empty untitled window discards its draft; closing a non-empty untitled window marks `closed = true` so it does not auto-reopen at launch while remaining accessible under **File > Open Recent > Drafts** (`FileStore.closedDrafts`, line 268).
- File-backed documents auto-save atomically via `FileStore.write` (`FileStore.swift:136`), which resolves symlinks, stages into `.itemReplacementDirectory` and calls `replaceItemAt` to preserve permissions, Finder tags and symlinks.
- Before overwriting a backing file, the shell compares `diskKnownText[url]` against disk on `FileStore.ioQueue`. If another process changed the file, or the file disappeared, cannot be written, or opened with an unreadable `write_on` record (`holdFile = true`, `web/src/features/files.js:93`), auto-save leaves the file on disk untouched, writes a fallback copy to `Drafts`, keeps `dirty = true` and shows a non-blocking tooltip above the **Save** icon. An explicit **Save** (`Cmd+S`, prompting before replacing an externally changed file) clears the hold and resumes auto-save.

## AI calls and the keychain

All AI features (panel `??`, `Ctrl+Shift+G` and the Lab) send neutral requests over `ai.start` and consume `ai.delta`, `ai.done` and `ai.error`. The page does not know which provider, wire format or credential is active.

```mermaid
sequenceDiagram
    participant Page as web/src/ai/client.js
    participant Win as DocumentWindowController
    participant Client as AIClient
    participant Creds as Credentials
    participant Wire as AIWire
    participant API as Remote or local AI service

    Page->>Win: native.call("ai.start", { id, messages, maxTokens, effort, schema })
    Win->>Client: start(params, for: window.id)
    Client->>Creds: resolve address, wire, model and key (off main thread)
    Creds-->>Client: Keychain -> env -> LoginShell.read() (cached once)
    Client->>Wire: body(asked, model, lunaRoutes) and apply Ways adaptations
    Client->>API: POST stream (URLSession with Stays no-redirect delegate)
    alt 400 or 422 on unsupported field
        API-->>Client: refusal body
        Client->>Wire: refuses(part) and fit(part, body)
        Client->>API: retry adapted request and cache in Ways
    end
    loop SSE line (split on 0x0A only)
        API-->>Client: data line
        Client->>Wire: hear(line) -> text, finished or cutShort
        Client->>Win: emit("ai.delta", { id, text })
        Win->>Page: window.__writeon.emit("ai.delta", ...)
    end
    alt cutShort before any text emitted
        Client->>API: retry with 2x maxTokens (up to 4x, capped at 32000)
    else finished
        Client->>Win: emit("ai.done", { id })
    end
```

### Credential resolution and isolation

`Credentials` (`Sources/WriteOn/Credentials.swift:67-159`) looks up configuration in three layers:

1. **Settings**: API key stored as a generic password in the login keychain (`service: "com.thesimhons.writeon"`, `account: "LunaRoute API key"`, `AppDelegate.swift:13`), plus `ai.address`, `ai.format` and `ai.model` in `AppSettings`.
2. Process environment: `WRITEON_API_KEY`, `WRITEON_BASE_URL`, `WRITEON_API_FORMAT`, `WRITEON_MODEL`, plus legacy `LUNAROUTE_API_KEY` and `LUNAROUTE_BASE_URL`.
3. Login shell: `LoginShell.read()` (`Credentials.swift:162-211`) runs `$SHELL -l -i -c` once on a background thread (with a 5-second timeout and `\036`/`\037` record separators) so Finder-launched copies pick up variables from `~/.zprofile` and `~/.zshrc`.

Three security guards protect keys in transit (`Sources/WriteOn/AIClient.swift`):

- `key(lunaRoutes:)` ensures `LUNAROUTE_API_KEY` is sent only to `lunaroute.com` (or `LUNAROUTE_BASE_URL`) and never to another provider (`Credentials.swift:104-110`, `AIClient.swift:279-311`).
- `isNearby` rejects plain `http://` for any host outside loopback, `.local`, bare local hostnames or private IPv4/IPv6 ranges (`AIClient.swift:278, 325-343`).
- `Stays` blocks HTTP redirects (`AIClient.swift:247-251`), and `words(of:without:)` strips the active API key from any server error message before forwarding it to the UI (`AIClient.swift:525-530`).

### Wire adaptation and Lab verification

`AIWire` (`Sources/WriteOn/AIWire.swift`) supports two wire formats: OpenAI chat completions (`POST .../chat/completions` with `Authorization: Bearer`) and Anthropic messages (`POST .../v1/messages` with `x-api-key` and `anthropic-version: 2023-06-01`). In `Automatic` mode, Anthropic is chosen for `anthropic.com` hosts or `/messages` paths and OpenAI for everything else (`AIWire.swift:30-37`).

Providers differ on optional parameters (`max_tokens` vs `max_completion_tokens`, `reasoning_effort`, Anthropic `output_config`). When a service returns HTTP 400 or 422 naming one of those fields, `AIClient.ask` retries with `AIWire.fit` and caches the working adaptation per endpoint and model in `Ways` (`AIClient.swift:227-243, 387-402`). If a reasoning model exhausts `maxTokens` before emitting any visible text, `AIClient` retries once or twice with double the room up to 32,000 tokens (`AIClient.swift:403-408`). Streams are read byte-by-byte splitting strictly on LF (`0x0A`) so raw U+2028 or U+2029 characters inside JSON strings do not break lines (`AIClient.swift:453-468`).

On the page side, `web/src/ai/prompts.js` and `web/src/ai/parse.js` treat every model reply as untrusted:

- alternatives clean list prefixes, quotes and commentary, reject duplicates and apply word-length bounds (`acceptSuggestions`, `parse.js:90`)
- Lab marking and typo passes verify that every quoted span exists verbatim in the writer's paragraph and reject typo fixes that alter more than 4 words (`parseLabResponse`, `parse.js:302`)
- Lab trims ask the model once per draft what each sentence could lose and how essential it is (1 to 5); `web/src/doc/trim.js` verifies every cut is pure deletion (`alignDeletion`, line 54) and computes the 10%, 20%, 30% and 50% levels locally (`chooseCuts`, line 241)

## Keys, modes and commands

Keyboard input and menu bar actions converge on one command table (`web/src/commands.js`). Every feature registers named commands before `keys.load()` runs (`web/src/main.js:51-97`).

- `web/src/features/shortcuts.js` installs one `keydown` listener after overlays (context menu, cards, source view, Lab popover) so open overlays always take `Escape` and navigation keys first (`main.js:95`).
- `web/src/keys/keymap.js` checks the active mode (`insert`, `normal`, `visual` or `lab-walk`) before `global`, supports multi-press sequences (such as `g g` or `j k`) and uses a 400 ms `PENDING_TIMEOUT_MS` write-back timer so aborted printable sequences in `insert` mode still type their letters (`shortcuts.js:26, 59-89`).
- `web/src/features/vim.js` defines `normal` and `visual` modes (`typing: false`) on top of the keymap and delegates all text edits to `editor.change()` and `web/src/doc/vim.js`.
- `KeyBindings.swift` reads `~/Library/Application Support/Write_On/keybindings.json` at launch and on `applicationDidBecomeActive`, sends raw text to the page and receives resolved menu equivalents back over `keys.resolved` so `MainMenu.show` updates every menu item (`KeyBindings.swift:47-54`, `MainMenu.swift:27-35`).

See [Commands, keys and modes](keybindings.md) for the complete command list, `keybindings.json` format, visual mode details and version/Tab rules.

## Testing and verification

Verification has two tiers plus a single orchestrator script:

1. Unit tests (`node --test`): 23 files in `tests/unit/*.test.js` import the pure modules in `web/src/doc/`, `web/src/ai/`, `web/src/keys/`, `web/src/editor/wobble.js`, `web/src/fx/flee.js`, `web/src/fx/sound.js`, `web/src/textsize.js` and `web/src/font.js` directly in Node without a browser or Swift build.
2. Headless UI scenarios (`scripts/ui-test.sh` and `UITestHarness.swift`): 77 scenarios in `tests/ui/*.js` run inside the real compiled macOS app launched with `--ui-test`. The app sets `.accessory` activation policy (`main.swift:10`), places its window at `(-30000, -30000)` with `alphaValue = 0` and `ignoresMouseEvents = true` (`DocumentWindowController.swift:254-272`), disables WebKit window occlusion detection (`DocumentWindowController.swift:228-229`) and dispatches native AppKit and WebKit mouse and key events.
3. Feature verification (`scripts/verify.sh`): maps features to scenarios via `tests/ui/features.txt`, runs `node --test`, builds the app (or runs `WRITEON_BUILD`), executes requested or all 76 offline scenarios (excluding `ai-live`) and saves `SUMMARY.md`, `summary.json`, logs and PNG snapshots in one evidence directory.

Isolation guards in `AppDelegate.swift:74-109`, `UITestHarness.swift:70-118` and `scripts/ui-test.sh:25-94` ensure scripted runs never disturb the developer's machine: settings live in memory (and any change to persistent `UserDefaults` fails the run), drafts and `keybindings.json` live under `build/results/ui/<scenario>/`, `CFFIXED_USER_HOME` isolates `~/Library`, the keychain is replaced by `MemorySecret`, `AIClient` refuses non-localhost addresses unless `--ai live` is explicit, and any unexpected app activation fails the run.

See [Development and testing](development.md) for commands, benchmark runners, signing, versioning and manual verification steps.

## Known trade-offs and edge cases

The architecture makes several explicit trade-offs:

- private WebKit SPI: outside tests the app uses one unpublished key (`drawsBackground = false` on `WKWebView`, `DocumentWindowController.swift:217`). Inside `--ui-test`, `UITestHarness.swift` and `DocumentWindowController.swift:228` call private WebKit testing selectors (`_setWindowOcclusionDetectionEnabled:`, `_simulateMouseMove:` and related helpers). These can change across macOS releases and prevent App Store distribution as-is.
- keychain partition checks: builds signed with a local certificate or ad hoc get a per-build `cdhash:` Keychain partition, so macOS prompts once for your Keychain password after each rebuild or update. Only an Apple Developer certificate shares a `teamid:` partition across builds.
- unresolved edge cases from upstream review:
  - editing a group's text in the page until it matches another variant leaves two identical variants
  - a body paragraph whose exact text is `<!-- overflow -->` is read as the Overflow separator when reopened
  - dragging text from the page into Overflow takes 2 undos to reverse
  - emptying the only row in the alternatives panel leaves the row blank until the next edit
  - the recovered-work tooltip also appears if the WebKit content process restarted without a full app crash

## Upstream design specs

Historical upstream design specifications live in `docs/superpowers/specs/`:

- [2026-10-11-write-on-replica-design.md](superpowers/specs/2026-10-11-write-on-replica-design.md): original pixel, typography and audio measurements from Jason Fried's clips, plus section 9 listing the decisions the clips left open
- [2026-11-30-apple-silicon-only-design.md](superpowers/specs/2026-11-30-apple-silicon-only-design.md): upstream move to Apple silicon builds from v1.3.0
- [2026-11-30-bold-italic-design.md](superpowers/specs/2026-11-30-bold-italic-design.md): inline bold and italic behavior and Markdown round-tripping

Many source comments in `Sources/WriteOn/` and `web/src/` cite section numbers from the 11 October 2026 spec. Where the fork adds behavior not in those upstream specs (auto-save and session restore, keybindings, keyboard-driven Lab, Vim mode, font and text-size settings, keyboard alternative cycling, `verify.sh`), this document and [Commands, keys and modes](keybindings.md) are the current source of truth.
