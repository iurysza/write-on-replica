# AGENTS.md

Operating guide for coding agents working in `write-on-replica` (Iury Souza's fork of Write On for macOS).

## Project at a glance

Write On is a native macOS writing app: a Swift/AppKit shell (`Sources/WriteOn/`) hosting one `WKWebView` that serves a zero-dependency web app (`web/`) at `writeon://app/`, plus a read-and-review-only CLI (`Sources/WriteOnCLI/`).

- **Zero dependencies:** No npm packages (`package.json` stays dependency-free), no JS bundler, and no external SwiftPM packages (`Package.swift`).
- **Bundle identifier:** `dev.iurysouza.writeon`.
- **Data directory:** `~/Library/Application Support/Write_On/` (`Drafts/`, `session.json`, `keybindings.json`, `control.sock`).

## Architecture and where code belongs

| Layer | Location | Owns | Tested with |
| --- | --- | --- | --- |
| Pure JS domain logic | `web/src/doc/`, `web/src/keys/`, `web/src/ai/` (`parse.js`, `prompts.js`), `web/src/theme.js`, `font.js`, `textsize.js`, `textwidth.js` | Document transforms, Markdown/record format, autosave state machine, review anchors, Vim motions, keymap/chord parsing, Lab proposals/trims, theme contrast | `npm test` (`tests/unit/*.test.js`) |
| Editor & UI features | `web/src/editor/`, `web/src/features/`, `web/src/fx/`, `web/styles/` | `contenteditable` rendering, SVG decor/underlays, overlays, panels, Review sidebar, Command Palette, Lab UI, Vim wiring | `scripts/ui-test.sh <scenario>` (`tests/ui/*.js`) |
| Swift/AppKit shell | `Sources/WriteOn/` | Windows, menus, Settings, Keychain, `FileStore`, `AIClient`, `ControlServer`, `UITestHarness` | `scripts/ui-test.sh` + `scripts/verify.sh` |
| Agent CLI | `Sources/WriteOnCLI/` | Zero-dep `writeon` CLI talking to `control.sock` | `scripts/test-cli-review.sh` |

Keep business logic pure and in `web/src/doc/`, `web/src/keys/`, or `web/src/ai/` whenever possible so it can be unit tested in Node without DOM or AppKit.

## Build, lint, and test commands

Run from the repository (or worktree) root:

```sh
npm run hooks                      # enable .githooks/pre-commit (runs lint + unit tests in <1s)
npm run lint                       # zero-dep static checks (syntax, boundaries, CSS, links, features.txt)
npm test                           # Node unit tests (tests/unit/*.test.js)
scripts/check-secrets.sh           # secret scan across working tree and git history
scripts/build-app.sh               # builds build/Write_On.app + Contents/SharedSupport/bin/writeon
scripts/ui-test.sh <name> --ai mock # one headless real-app UI scenario
scripts/verify.sh <feature>        # unit + build + doctor + mapped UI scenarios with evidence
scripts/test-cli-review.sh         # end-to-end writeon CLI + ControlServer suite
scripts/check.sh [scenario ...]    # full local gate: lint, unit, secrets, build, UI scenarios
```

### Important build and test notes

- **SwiftPM fallback:** `scripts/build-app.sh` uses SwiftPM by default and automatically falls back to direct `swiftc` compilation if Command Line Tools hits the Swift 6.3.2 `PackageDescription` manifest-link error (you can force it with `WRITEON_BUILD_MODE=swiftc`).
- **Web-only edits need no Swift rebuild:** `scripts/ui-test.sh` sets `WRITEON_WEB_ROOT` to your working copy's `web/` directory. Only edits under `Sources/` or `packaging/` require rebuilding `build/Write_On.app`.
- **APFS case-insensitivity:** macOS filesystems are case-insensitive by default. Never place a `writeon` binary beside `Contents/MacOS/WriteOn` or in the same `.build/` directory. The CLI target is named `WriteOnCLI` and installed to `Contents/SharedSupport/bin/writeon`.
- **UI harness details:** Read [.agents/skills/verify-write-on/SKILL.md](.agents/skills/verify-write-on/SKILL.md) before writing or debugging UI scenarios. Every new `tests/ui/<name>.js` must be listed in `tests/ui/features.txt`.
- **Do not touch the user's running app:** Never launch or quit `/Applications/Write_On.app`, never run `scripts/launch-check.sh` while another copy is open, never run `pkill WriteOn` (kill only `--ui-test` PIDs if a test hangs), and never request Accessibility or Screen Recording permissions.

## Non-negotiable invariants (recurring bug traps)

These rules come directly from past review catches and bugs in this repo:

1. **Theme colors live only in `web/styles/base.css`:** No other stylesheet in `web/styles/` may contain literal colors (`#hex`, `rgb()`, `rgba()`, `hsl()`, `hsla()`). Every color comes from CSS custom properties backed by `web/src/theme.js` (`tests/unit/theme.test.js` and `npm run lint` enforce this).
2. **Motion hygiene:** Never use `transition: all`. Prefer GPU-composited `transform` and `opacity`, keep typing/Vim motions instant, and respect `@media (prefers-reduced-motion: reduce)`.
3. **Keyboard and overlay Escape priority:** Overlays, menus, cards, and popovers that capture keys must register their capture listeners in `main.js` *before* `keys.listen()`, and must ignore `event.isComposing`. Passive overlays (like a non-walking Lab card) must let Vim exit `insert` or `visual` mode on the first `Escape` before dismissing the overlay. Register all commands before `keys.load(...)`.
4. **Grapheme-safe text movement:** Never step editor offsets by raw UTF-16 `offset ± 1`. Use grapheme helpers (`Intl.Segmenter`) so emoji and surrogate pairs are never split into lone surrogates.
5. **Autosave and flush races:** All file I/O in Swift serializes through `FileStore.ioQueue`; never mutate `diskKnownText` outside that queue. On the JS side, guard late autosave responses with `revision` and `epoch`. Keep damaged/unreadable `write_on` files held until an explicit Save.
6. **Clean Markdown output:** Omit the trailing `<!-- write_on {...} -->` comment completely when a document has no multi-variant groups, no ghosted spans, and no review notes.
7. **Review and CLI trust boundary:** `ControlServer.swift` is strictly allowlisted to read and review methods (`windows`, `doc.read`, `review.*`). Never expose direct text-mutating endpoints over the CLI/socket. Review suggestions are a separate system from Alternatives (`web/src/doc/review.js`, not `groups`).
8. **Swift/JS settings parity:** Any persisted setting in `AppSettings.swift` must use the same defaults, validation, and clamping on both the Swift and JS sides (`web/src/`). Remember that `UserDefaults` for `dev.iurysouza.writeon` is NOT moved by `CFFIXED_USER_HOME`; `--ui-test` uses in-memory settings and fails if persistent defaults change mid-run.
9. **AI output is untrusted:** Never apply raw model rewrites blindly. Validate verbatim spans, align pure deletions locally (`trim.js`), and retire fixed/decided Lab mark IDs explicitly so fixes cannot loop on repeated presses.

## Git and repository hygiene

- **Remotes:** `fork` is `iurysza/write-on-replica`. `origin` is upstream `joeysim/write-on-replica` (READ-ONLY). **Never push or open PRs to `origin` / `joeysim`.**
- **Worktrees for parallel work:** When running alongside other agents, work in an isolated `git worktree` rather than the primary checkout. Two agents sharing one checkout collide on `build/Write_On.app`, `build/results/ui/`, and the git index.
- **Commits:** Author as configured in git (`iury souza`), never add `Co-authored-by` or agent trailers.
- **Keep working trees clean:** Never commit third-party skill folders (`.claude/`, `.pi/`, `skills-lock.json`), temporary probe tests (`tests/ui/zz-*.js`), build outputs (`build/`, `.build/`), or secrets.
- **Docs to update with features:** Update `CHANGELOG.md` (Unreleased), `docs/using.md` / `docs/keybindings.md` when behavior or shortcuts change, and `tests/ui/features.txt` when adding scenarios.

## Deeper references

- [Architecture](docs/architecture.md) — Swift/web split, bridge methods, autosave lifecycle, AI trust model
- [Commands, keys and modes](docs/keybindings.md) — keymap layers, `keybindings.json`, Lab and Vim modes
- [Development and testing](docs/development.md) — scripts, headless UI scenarios, benchmarks, releases
- [Verification skill](.agents/skills/verify-write-on/SKILL.md) — driving the `--ui-test` harness and collecting evidence
