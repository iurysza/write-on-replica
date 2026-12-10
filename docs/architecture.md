---
description: Maps Write On's native/web split, component boundaries, message bridge, auto-save lifecycle, AI trust model, and test isolation.
---

# Write On architecture

Write On separates native macOS integration from text editing. A Swift and AppKit shell (`Sources/WriteOn/`) owns windows, files, preferences, the keychain, the menu bar and all network traffic. A zero-dependency web page (`web/`) running inside a `WKWebView` owns the document model, editing surface, visual overlays, modal keymap and AI prompt logic.

A narrow message bridge (`Bridge.swift` and `web/src/native.js`) is the only channel between the two halves. Neither side uses third-party packages or a JavaScript bundler.

## System context

```mermaid
flowchart LR
    subgraph Page["Web page (WKWebView, web/)"]
        Features["Features and FX"]
        Editor["Editor surface and SVG decor"]
        Pure["Pure domain logic (doc/, ai/, keys/)"]
        NativeJS["Bridge client (native.js)"]
        Features --> Editor
        Features --> Pure
        Editor --> Pure
        Features --> NativeJS
    end

    subgraph Shell["Swift shell (AppKit, Sources/WriteOn/)"]
        Bridge["Bridge"]
        Window["DocumentWindowController"]
        App["AppDelegate and MainMenu"]
        Assets["AssetSchemeHandler"]
        Files["FileStore"]
        Prefs["KeyBindings, AppSettings, Settings"]
        AI["AIClient, AIWire, Credentials"]
        Updates["Updates"]
        Bridge <--> Window
        Window --> App
        Window --> Assets
        Window --> Files
        Window --> Prefs
        Window --> AI
        App --> Updates
    end

    subgraph External["macOS and network"]
        Disk["Markdown files, Drafts, session.json"]
        Keychain["Login keychain and login shell"]
        AIService["AI service (OpenAI or Anthropic)"]
        Browser["Default browser (x.com/intent/post)"]
        GitHub["GitHub Releases"]
    end

    NativeJS -- "native.call" --> Bridge
    Bridge -- "bridge.emit and bridge.ask" --> NativeJS
    Files --> Disk
    AI --> Keychain
    AI --> AIService
    Window --> Browser
    Updates --> GitHub
```

Three rules hold across the whole app:

- the document is plain data (`blocks`, `groups` and `overflow`), and the DOM inside `#editor` is a rendering of it
- document transforms, file parsing, auto-save scheduling, keymap matching and AI response validation live in pure JavaScript modules tested directly in Node (`node --test`)
- untrusted boundaries live in Swift: the page never holds API keys, and AI replies are verified against the writer's actual text before the editor acts on them

## Component boundaries

| Boundary | Code | Owns | Does not own |
| --- | --- | --- | --- |
| App lifecycle and menus | `AppDelegate.swift`, `MainMenu.swift` | Launch restoration, window list, menu bar shortcuts, quit and sleep flushes | Document contents or editing state |
| Document window | `DocumentWindowController.swift` | One `EditorWindow` and `EditorWebView`, navigation lockdown, bridge handlers, flush and save flows | File parsing or UI chrome inside the page |
| Asset serving | `AssetSchemeHandler.swift` | Serving `web/` at `writeon://app/` with symlink and root-prefix checks | Any path outside the web root |
| Message bridge | `Bridge.swift`, `web/src/native.js` | Request/reply (`native.call`), shell events (`bridge.emit`), shell questions (`bridge.ask`) and browser dev shim | Business logic |
| Persistence | `FileStore.swift`, `web/src/doc/autosave.js`, `web/src/features/files.js` | Serialized `ioQueue`, atomic `replaceItemAt` writes, `Drafts/`, `session.json` and auto-save scheduling | Document markup structure |
| AI transport and secrets | `Credentials.swift`, `AIClient.swift`, `AIWire.swift` | Keychain/env/login-shell lookup, wire translation, provider adaptation, SSE streaming and key redaction | Prompt text or response validation |
| Settings and updates | `AppSettings.swift`, `SettingsWindowController.swift`, `ShortcutsEditorView.swift`, `Updates.swift` | Preferences, four-section AppKit Settings window, shortcut recorder UI, HTTPS release signature verification | Editing behavior |
| Themes | `Themes.swift`, `web/src/theme.js`, `web/src/features/theme.js`, `web/themes/` | Theme files, which theme is in force (`WindowLook`), window ground and blur, page color properties and contrast rules | Layout or editing behavior |
| Document model | `web/src/doc/` | Pure blocks, groups, review anchors/remapping/wordDiff (`review.js`), Markdown round-tripping, undo history, Vim motions and Lab trims | DOM or AppKit |
| Editing surface | `web/src/editor/` | `contenteditable` sync, selection mapping, SVG underlines/tints and underlay review highlights (`decor.js`) | File I/O or network |
| Features and effects | `web/src/features/`, `web/src/fx/` | Alternatives, panel, Review sidebar, Lab, Overflow, Ghost, Source view, Vim, Tab, font/size, theme, sound and explosions | Direct disk or keychain access |
| Local control socket and CLI | `Sources/WriteOn/ControlServer.swift`, `Sources/WriteOnCLI/main.swift` | Mode-`0600` Unix domain socket JSON-RPC (`control.sock`) and zero-dependency `writeon` CLI strictly allowlisted to read + review methods | Direct text editing or formatting mutations |
| Keyboard layer | `web/src/keys/`, `web/src/commands.js`, `KeyBindings.swift`, `KeyBindingsEditor.swift` | Command registry, chord parsing, per-mode keymaps, runtime catalog (`catalog.js`) and `keybindings.json` sync and surgical JSONC edits | Document transforms |
| UI test harness | `UITestHarness.swift`, `tests/ui/_harness.js` | Offscreen `--ui-test` execution, native input synthesis and isolation guards | Production runtime behavior |

`EditorWebView` overrides `undo(_:)` and `redo(_:)` so **Edit > Undo** and **Edit > Redo** use the page's document history instead of WebKit's native stack. `AppDelegate.typingDefaults` disables WebKit spell checking and smart substitutions by default so typed characters stay literal unless enabled from the **Edit** menu.

## Startup lifecycle

Native window presentation waits briefly for the page to read preferences, load the document and finish font loading so read mode paints without flashing controls.

```mermaid
sequenceDiagram
    participant Main as main.swift
    participant App as AppDelegate
    participant Win as DocumentWindowController
    participant Web as web/src/main.js

    Main->>App: setActivationPolicy and run()
    App->>App: locateWebRoot, build MainMenu, restoreStarts()
    App->>Win: create window, register bridge handlers, load writeon://app/index.html
    App->>Win: show() (defers until app.ready or 1 s timeout)
    Web->>Win: settings.get, keys.get, doc.start
    Win-->>Web: preferences, keybindings.json text, start payload
    Web->>Web: paint UI flags, wire features and Vim, load keymap, show document
    Web->>Win: keys.resolved (menu equivalents and config errors)
    Win->>App: MainMenu.show(keys.menu)
    Web->>Win: app.ready (after document.fonts.ready)
    Win->>Win: present window and focus webView
```

If the WebKit content process terminates mid-session, `webViewWebContentProcessDidTerminate` cancels in-flight AI requests for that window and reloads `writeon://app/index.html`. On reload, `takeStart()` detects the restart and restores the window's latest draft or saved file.

## Document model and editing loop

In memory, a document is `{ blocks, groups, overflow }`. `web/src/editor/editor.js` uses two edit paths to keep typing fast while keeping invariants intact:

1. Plain character typing and single-paragraph deletions run natively inside `contenteditable`, then `readBlock` (`web/src/editor/dom.js`) reads the mutated `<p>` back into `blocks`.
2. Structural edits (Return, line joins, multi-line deletes, paste, typing at group or ghost edges, and all feature or Vim commands) run through `editor.change()`, which transforms cloned data via `web/src/doc/blocks.js`, runs `normalizeBlocks`, records a snapshot in `History` and diffs only changed `<p>` elements in `render()`.

`normalizeBlocks` prevents nested alternative groups, strips orphaned or duplicate group IDs and keeps each group's active variant aligned with the rendered text. `decor.js` reads character rects from the DOM without injecting markup into text, drawing pen-stroke underlines and pixel-snapped dots in `#decor` above the text and hover or caret tints in `#underlay` below it.

## Message bridge

`Bridge.swift` (`WKScriptMessageHandlerWithReply`) and `web/src/native.js` carry all communication between page and shell. Outside the macOS app (such as `scripts/dev-server.sh`), `web/src/native.js` falls back to an in-browser shim backed by `localStorage`.

### Page to shell (`native.call`)

| Group | Methods | Role |
| --- | --- | --- |
| App and UI | `app.info`, `app.ready`, `app.command`, `log` | Version/runtime info, ready signal, rebound shell commands (`new`, `close`, `settings`, `minimize`, `quit`), stderr error forwarding |
| Preferences and keys | `settings.get`, `settings.set`, `keys.get`, `keys.resolved` | Interface flags (`read`, `sound`, `vim`, `textSize`, `font`, `themeMode`, `themeLight`, `themeDark`, `translucent`, `translucency`), the theme in force (`theme`), `keybindings.json` loading and menu bar sync |
| System | `clipboard.write`, `browser.open` | Pasteboard writes and allowlisted `https://x.com/intent/post` handoff |
| Documents | `doc.start`, `doc.state`, `doc.autosave`, `file.save`, `file.open` | Initial content, dirty/title/menu state, background auto-save, explicit Save/Save As and Open panel |
| AI | `ai.start`, `ai.cancel`, `ai.model` | Streaming AI requests scoped per window, cancellation and active model name |

### Shell to page (`bridge.emit` and `bridge.ask`)

- `bridge.emit` pushes `ai.delta`, `ai.done`, `ai.error`, `file.opened`, `draft.opened`, `doc.autosaved`, `menu.command`, `keys.changed` and `settings.changed` (`sound`, `vim`, `font`, `textSize`, `theme`, `translucent`, `translucency`).
- `bridge.ask("flush")` is the shell's synchronous-style question on window close, app quit, focus loss and Mac sleep (bounded by a 3-second timeout so a hung web process cannot stall close or quit). `web/src/features/files.js` replies with `autosave.prepareFlush()`, handing over the latest serialized snapshot, revision and `holdFile` flag.
- `bridge.ask("cli.*")` serves `ControlServer.swift` for strictly allowlisted read and review requests (`cli.windowInfo`, `cli.doc.read`, `cli.review.*`), routed per window by `DocumentWindowController.controlID` (`w1`, `w2`, …). During `--ui-test` runs the control server stays disabled unless `--control-socket <path>` is passed explicitly.

## Themes and the translucent window

Every color the page uses is a custom property in `web/styles/base.css`; the other stylesheets name no color, which `tests/unit/theme.test.js` enforces. A theme is one JSON file in `web/themes/` (see [Adding a theme](using.md#adding-a-theme)). `web/src/theme.js` is the pure part: it validates a file (`themeFrom`), mixes the optional colors from the required ones (`DERIVED`), turns a theme into property values (`propertiesOf`) and measures contrast (`readings`, `groundAt`). `Themes.swift` reads the same files for the shell.

The shell decides which theme is in force. `AppSettings` keeps the mode (`themeMode`) and one pick per look (`themeLight`, `themeDark`); `AppDelegate.look` combines them with the system's appearance into a `WindowLook`, and `AppDelegate.showLook` applies it to every window and emits `settings.changed`. `DocumentWindowController.apply(look:)` sets the window's ground and its light or dark appearance. The page (`web/src/features/theme.js`) is told only the theme's name, fetches its file and sets the properties on `<html>`. In the default dark theme it sets nothing, so the page is exactly what `base.css` says, and `app.ready` waits for the theme so the window never shows in other colors first. A kept theme whose file is gone falls back to the app's own theme of that kind.

For a translucent window the page paints no ground (`html.is-translucent`). The shell stacks an `NSVisualEffectView` and a tint view in the theme's ground color under the web view. `groundAt` gives the tint's opacity for a strength: it never goes below the opacity at which the text keeps its contrast over a pure white or pure black backdrop, so readability does not depend on what is behind the window.

**Settings** draws its own ground, sidebar and cards from the theme in force (`SettingsLook`), with system controls in the theme's light or dark appearance.

## Documents, auto-save and session restore

`web/src/doc/format.js` serializes every document as ordinary Markdown followed by an optional `<!-- overflow -->` section and a trailing `<!-- write_on {...} -->` comment holding alternative groups and ghosted spans. Plain documents with no multi-variant groups and no ghosted text omit the `write_on` comment completely. Opening a file edited externally reconciles the saved metadata against the current Markdown and drops only alternatives whose words are gone.

Persistence runs without blocking typing or showing "Save?" dialogs on close or quit:

- `web/src/doc/autosave.js` debounces edits (`AUTOSAVE_DEBOUNCE_MS = 800`, capped at `AUTOSAVE_MAX_MS = 3000` during continuous typing) and tracks `revision` and `epoch` so late responses never clear newer edits or leak across document switches.
- Window close, quit (`applicationShouldTerminate`), focus loss (`applicationDidResignActive`) and Mac sleep (`NSWorkspace.willSleepNotification`) flush pending edits via `DocumentWindowController.flush`. Every read and write serializes through `FileStore.ioQueue` so auto-saves and explicit saves cannot race on `diskKnownText`.
- Untitled documents save to `~/Library/Application Support/Write_On/Drafts/<id>.json`. Open windows are recorded in `session.json` and restored by `AppDelegate.restoreStarts()`. Closing an empty untitled window discards its draft; closing a non-empty untitled window marks it closed so it does not auto-reopen at launch while staying reachable under **File > Open Recent > Drafts**.
- File-backed documents auto-save atomically through `FileStore.write` (resolving symlinks and staging into `.itemReplacementDirectory` before `replaceItemAt` to preserve permissions, Finder tags and symlinks).
- If a backing file changed externally (`diskKnownText` mismatch), disappeared, cannot be written, or opened with an unreadable `write_on` record (`holdFile = true`), auto-save leaves the file on disk untouched, stores a fallback copy in `Drafts`, keeps the edited indicator lit and displays a non-blocking note until an explicit **Save** completes.

## AI calls and credentials

AI features (`??`, `Ctrl+Shift+G` and **The Lab**) send neutral requests over `ai.start` and receive streamed text deltas. The page never sees credentials or provider wire details.

```mermaid
sequenceDiagram
    participant Page as web/src/ai/client.js
    participant Win as DocumentWindowController
    participant Client as AIClient
    participant Creds as Credentials
    participant Wire as AIWire
    participant API as AI service

    Page->>Win: ai.start
    Win->>Client: start(params, owner)
    Client->>Creds: Keychain -> env -> LoginShell.read()
    Client->>Wire: build OpenAI or Anthropic request and apply Ways cache
    Client->>API: POST stream (no redirects)
    alt 400 or 422 on unsupported field
        API-->>Client: refusal
        Client->>Wire: fit(part) and cache in Ways
        Client->>API: retry adapted request
    end
    loop SSE line (LF-delimited)
        API-->>Client: data line
        Client->>Wire: hear(line)
        Client->>Win: emit ai.delta
        Win->>Page: ai.delta
    end
    alt cutShort before any text emitted
        Client->>API: retry with 2x maxTokens (up to 32000)
    else finished
        Client->>Win: emit ai.done
    end
```

`Credentials` resolves configuration in order: **Settings** (API key in the login keychain under `dev.iurysouza.writeon`, address/format/model in `AppSettings`), process environment (`WRITEON_*` and legacy `LUNAROUTE_*`), then a one-time background login shell lookup (`$SHELL -l -i`, 5-second timeout) so Finder-launched copies pick up `~/.zprofile` and `~/.zshrc`.

`AIWire` translates between OpenAI chat completions and Anthropic messages. When a provider refuses optional fields (`max_tokens`, `reasoning_effort`, Anthropic `output_config`), `AIClient` adapts and caches the working shape per endpoint and model in `Ways`. Streams split strictly on LF (`0x0A`) so raw U+2028/U+2029 inside JSON strings do not break frames.

On the page side, `web/src/ai/parse.js` and `web/src/doc/trim.js` treat model output as untrusted: alternatives strip commentary and duplicates, Lab marks and typo fixes must quote verbatim text from the draft, and trims verify every cut is pure deletion (`alignDeletion`) before computing the 10%, 20%, 30% and 50% levels locally (`chooseCuts`).

## Keys, modes and verification

Keyboard input and menu bar items share one command registry (`web/src/commands.js`). Overlays register capture listeners before `shortcuts.js` installs the keymap listener so open menus, cards and popovers take `Escape` first. `web/src/keys/catalog.js` sends the live grouped command catalog to `KeyBindings.swift` over `keys.resolved`; `ShortcutsEditorView.swift` and `KeyBindingsEditor.swift` (`JSONCEditor`, `KeyBindingsRules`) handle recording, reserved-key and conflict checks, and surgical `keybindings.json` writes, syncing back to `MainMenu` and every open window via `keys.changed`. See [Commands, keys and modes](keybindings.md) for the full keymap, Keys editor, Lab and Vim design.

Verification combines pure Node unit tests (`tests/unit/`), headless real-app UI scenarios driven through `UITestHarness.swift` (`tests/ui/`) and the `scripts/verify.sh` orchestrator mapped by `tests/ui/features.txt`. Scripted runs launch as `.accessory` processes with offscreen click-through windows, in-memory settings and keychain (`MemorySecret`), `CFFIXED_USER_HOME` filesystem isolation, localhost-only AI networking (unless `--ai live`) and assertions that fail any run that activates the app or mutates persistent `UserDefaults`. See [Development and testing](development.md) for commands and workflows.

## Data and trust boundaries

- `AssetSchemeHandler` serves only `writeon://app/`, resolves symlinks and rejects paths outside the web root.
- `DocumentWindowController` cancels all navigations outside `writeon://app`, blocks child web views and uses a `.nonPersistent()` `WKWebsiteDataStore`.
- `browser.open` allows only `https://x.com/intent/post`.
- `LUNAROUTE_API_KEY` is sent only to `lunaroute.com` or `LUNAROUTE_BASE_URL` and never to another provider.
- Plain `http://` is permitted only for loopback, `.local`, bare local hostnames and private IP ranges; HTTP redirects are blocked (`Stays`); error strings strip the active API key before reaching the UI.
- **Check for Updates** (`Updates.swift`) uses HTTPS exclusively and installs only zips matching the running bundle's designated code-signing requirement.

## Constraints and trade-offs

- Outside tests, the web view uses one unpublished AppKit/WebKit key (`drawsBackground = false`); inside `--ui-test`, `UITestHarness.swift` and `DocumentWindowController.swift` call private WebKit testing selectors (`_setWindowOcclusionDetectionEnabled:`, `_simulateMouseMove:` and related helpers). These can change across macOS releases and block App Store distribution as-is.
- Local or ad-hoc signatures receive a per-build `cdhash:` Keychain partition, so macOS prompts once for your Keychain password after each rebuild or update unless signed with an Apple Developer certificate.
- Known minor edge cases carried from upstream review: editing a group's text in the page to match another variant leaves duplicate variants; a paragraph whose exact text is `<!-- overflow -->` parses as the Overflow divider on reopen; dragging from the page into Overflow takes two undos to reverse; emptying the sole row in the alternatives panel leaves it blank until the next edit; and a WebKit content-process restart shows the recovered-work tooltip.

## Upstream design specs

Historical upstream design specs live in `docs/superpowers/specs/` (original clip measurements and section 9 decisions from `2026-10-11-write-on-replica-design.md`, plus the Apple silicon and bold/italic specs). Source comments reference section numbers from the 11 October 2026 spec. For fork additions (auto-save, keybindings, keyboard-driven Lab, Vim mode, fonts, text size, themes and `verify.sh`), this document and [Commands, keys and modes](keybindings.md) are the current source of truth.
