# Development and testing

This guide covers building Write On from source, running unit tests, headless UI scenarios and `scripts/verify.sh`, measuring performance, signing, versioning and manual verification.

## Prerequisites and build layout

Build requirements:

- Apple silicon Mac running macOS 13 or later (tested on macOS 26)
- Xcode Command Line Tools (`xcode-select --install`) with Swift 5.9 or later (Xcode is not required)
- Node 22 or later for unit tests and stand-in servers (zero npm packages are installed)
- `python3` from Command Line Tools for test and benchmark summaries

Build outputs and test artifacts go under `build/` (ignored by git), alongside SwiftPM build artifacts in `.build/`:

```text
build/
  Write_On.app            working-copy build
  dev/Write_On.app        optional second build (via WRITEON_APP)
  releases/<version>/     release zip and bundle from scripts/package.sh
  results/                outputs from ui-test.sh, verify.sh, bench.sh and screenshots.sh
```

Set `WRITEON_APP=build/dev/Write_On.app` ahead of `scripts/build-app.sh`, `scripts/check.sh`, `scripts/verify.sh`, `scripts/ui-test.sh` or `scripts/bench.sh` to build and test a second copy while keeping `build/Write_On.app` open.

Two developer hooks stay enabled in every build: Safari's Web Inspector can attach to the `WKWebView` from Safari's **Develop** menu, and setting `WRITEON_WEB_ROOT` loads `web/` directly from disk rather than from inside the app bundle. Because `scripts/ui-test.sh` sets `WRITEON_WEB_ROOT` to your working copy, edits under `web/` require no Swift rebuild.

On Command Line Tools with Swift 6.3.2, SwiftPM can fail during manifest linking (`PackageDescription.SwiftVersion`, `ld: symbol(s) not found`). `scripts/build-app.sh` detects this automatically and falls back to compiling `Sources/WriteOn/*.swift` (`-module-name WriteOn`) and `Sources/WriteOnCLI/*.swift` (`-module-name WriteOnCLI`) directly with `swiftc`, then bundles `WriteOn` into `Contents/MacOS/WriteOn` and `WriteOnCLI` into `Contents/SharedSupport/bin/writeon` (keeping the CLI out of `Contents/MacOS/` avoids case-insensitive APFS collisions between `WriteOn` and `writeon`). Set `WRITEON_BUILD_MODE=swiftc` to skip SwiftPM upfront, or pass a custom wrapper via `WRITEON_BUILD` when running `scripts/verify.sh`.

For coding agents working in this repo, see [AGENTS.md](../AGENTS.md) for architecture boundaries, invariants, and verification rules.

## Scripts reference

| Script | Purpose |
| --- | --- |
| `npm run hooks` | Point `core.hooksPath` at `.githooks` so commits run fast static lint and Node unit tests automatically. |
| `npm run lint` | Run zero-dependency static checks (`scripts/lint.mjs`): JS syntax, pure-module boundaries, CSS color/var/motion rules, `features.txt` sync, Swift `try!`, stale bundle IDs and doc links. |
| `npm test` or `node --test` | Run all unit test suites in `tests/unit/` for pure JavaScript modules. |
| `scripts/build-app.sh [release\|debug]` | Build `build/Write_On.app` (and bundled `Contents/SharedSupport/bin/writeon`) for `arm64` via SwiftPM with automatic `swiftc` fallback, strip debug symbols in release builds, stamp `WriteOnSource` and `WriteOnCommit` and sign. |
| `scripts/verify.sh [feature\|scenario]` | Run unit tests, build, run mapped scenarios from `tests/ui/features.txt` and write an evidence bundle (`SUMMARY.md`, `summary.json`, logs and PNG snapshots). |
| `scripts/check.sh [scenario ...]` | Run `npm run lint`, `npm test`, `scripts/check-secrets.sh`, `scripts/build-app.sh` and all UI scenarios with `--ai mock`. |
| `scripts/test-cli-review.sh` | Run end-to-end integration tests for the `writeon` CLI and Unix-socket `ControlServer`. |
| `scripts/ui-test.sh <scenario> [flags]` | Run one headless scenario from `tests/ui/` and save snapshots and `result.json` under `build/results/ui/<scenario>/`. |
| `scripts/launch-check.sh` | Launch the real app briefly in the background and verify it comes up (requires no other copy running). |
| `scripts/bench.sh <name>` | Run one performance measurement from `tests/perf/` (`typing`, `interact`, `launch`, `scroll`, `wasm`). |
| `scripts/bench-all.sh` | Run `launch`, `typing` and `scroll` repeatedly (5 runs by default) and write medians and ranges. |
| `scripts/dev-server.sh` | Serve `web/` at `http://127.0.0.1:4173` for browser development using the shim in `web/src/native.js`. |
| `scripts/screenshots.sh` | Regenerate `docs/images/tools.png` and `docs/images/panel.png` headlessly. |
| `scripts/fetch-fonts.sh` | Re-download bundled IBM Plex Mono and Caveat fonts and verify their SHA-256 checksums. |
| `scripts/check-secrets.sh` | Scan git history, commit messages, working copy and shell secret values for leaked credentials. |
| `scripts/make-signing-identity.sh` | Create a local code-signing identity in `~/.writeon-signing` outside the repo. |
| `scripts/sign-app.sh <app>` | Sign an app bundle with `~/.writeon-signing` if present, otherwise ad hoc. |
| `scripts/package.sh` | Build, zip and verify a clean Apple silicon release archive under `build/releases/<version>/`. |
| `scripts/release.sh <patch\|minor\|major>` | Stamp `CHANGELOG.md` and `packaging/Info.plist`, commit, tag and push a release. |
| `scripts/release-notes.sh <version> <zip>` | Generate release notes with changelog entries, size and SHA-256 checksum. |
| `swift scripts/make-icon.swift` | Regenerate `packaging/AppIcon.icns`. |

## Testing and verification

When making a change, write a failing test first: pure document, keymap and AI parsing logic belongs in `web/src/doc/`, `web/src/keys/` or `web/src/ai/` with unit tests in `tests/unit/`; page interactions and AppKit integration belong in `tests/ui/` and get listed in `tests/ui/features.txt`. Keep both sides free of external packages and build steps.

### Feature verification with `scripts/verify.sh`

`scripts/verify.sh` maps feature names in `tests/ui/features.txt` to UI scenarios and collects all proof in one folder (default `build/results/verify`):

```sh
scripts/verify.sh --list
scripts/verify.sh --doctor
scripts/verify.sh files --evidence /tmp/proof
scripts/verify.sh --no-build --no-unit vim
```

Useful flags and environment variables:

- `--evidence DIR`: write `SUMMARY.md`, `summary.json`, `doctor.log`, `build.log`, `unit.log` and `ui/<scenario>/` to `DIR`
- `--no-build` and `--no-unit`: skip the Swift build or unit tests when iterating on `web/` changes
- `--launch`: include `scripts/launch-check.sh` (only when no other Write On instance is open)
- `WRITEON_BUILD`: override the build command invoked with the repository root path

`scripts/verify.sh` refuses to run `ai-live` because that scenario calls a live external AI endpoint.

### Headless UI scenarios

`scripts/ui-test.sh <name>` launches the compiled app with `--ui-test`, injects `tests/ui/_harness.js` (exposing `t`) and runs `tests/ui/<name>.js` inside the real `WKWebView`. Clicks, drags, wheel turns, typing and shortcuts are dispatched as native AppKit and WebKit events.

Scenario files can declare options in header comments:

- line 1: `// launch: --setting read=false` (or `--state ...` to chain crash-recovery scenarios)
- line 2: `// gateway: tests/ui/support/fake-gateway.mjs` for a local OpenAI/Anthropic stand-in, or `// releases: tests/ui/support/fake-releases.mjs` for a local GitHub Releases stand-in

Pass `--zoom 2` to render at 2x Retina scale on any display.

Scripted runs are isolated from your session:

- the process runs as an `.accessory` app with no Dock icon, and its window sits offscreen at `(-30000, -30000)` with `alphaValue = 0`, `ignoresMouseEvents = true` and `canBecomeKey = false`
- any unexpected app activation, native context menu or mutation to persistent `UserDefaults` fails the run
- panels and alerts are handled by `ScriptedAsking`, `CFFIXED_USER_HOME` isolates `~/Library`, settings and the keychain live in memory and the clipboard uses a private `NSPasteboard`
- `browser.open` records URLs without launching a browser
- non-live runs strip AI environment variables and reject any host outside localhost

Scenarios require an active macOS console user session (even if the screen is locked) so WebKit lays out and paints frames.

### Live AI scenario

One scenario calls a real AI provider and runs only when requested explicitly:

```sh
scripts/ui-test.sh ai-live --ai live
WRITEON_API_FORMAT=anthropic scripts/ui-test.sh ai-live --ai live
```

It tests word and sentence alternatives, Lab hedges, trims on both the welcome piece and a 500-word draft, and the typo pass. Because scripted runs never touch your keychain, export `WRITEON_API_KEY` (or `LUNAROUTE_API_KEY`) in your login shell first.

## Benchmarks

Run single measurements headlessly with `scripts/bench.sh <name>`:

- `typing`: key-to-frame latency in pieces up to 50,000 words
- `interact`: hover tint, flipping a word, caret motion, Return, panel slide and scrolling frame delivery
- `launch`: time to `app.ready`, app and WebKit memory footprint and 5-second idle cost
- `scroll`: wheel-to-frame latency and long jumps in 20,000-word and 50,000-word documents
- `wasm`: compares word-counting speed across app code, a plain JS loop and WebAssembly

Use `scripts/bench-all.sh` before and after performance changes to run `launch`, `typing` and `scroll` across multiple fresh launches (default 5 runs into `build/results/bench-all/`, writing `raw/`, `summary.json`, `summary.md` and `about.json`):

```sh
scripts/bench-all.sh
scripts/bench-all.sh --runs 9 --out ~/speed
WRITEON_APP=/Applications/Write_On.app WRITEON_WEB_ROOT=/Applications/Write_On.app/Contents/Resources/web scripts/bench-all.sh
```

Pure document micro-benchmarks run via `node tests/perf/doc.bench.mjs`, and `swift -O tests/perf/native-baseline.swift` measures an AppKit `NSTextView` baseline. Reference medians measured upstream on a Mac mini (M4 Pro, 60 Hz 1x display, 16.7 ms frame budget):

| Document size | Write On key-to-frame | AppKit text view |
| --- | --- | --- |
| Welcome piece | 1.9 ms | 0.9 ms |
| 5,000 words | 2.2 ms | 1.1 ms |
| 50,000 words | 3.3 ms | 1.2 ms |

Launch reaches `app.ready` in about 0.3 seconds, and resident memory across the app and WebKit processes is around 210 MB (120 MB in WebKit's graphics process).

## Signing and the keychain

Local builds are signed ad hoc unless you run `scripts/make-signing-identity.sh` once to create a persistent self-signed identity in `~/.writeon-signing`. GitHub Actions release builds read the same identity from repository secrets `WRITEON_SIGNING_P12` (base64 `.p12`) and `WRITEON_SIGNING_P12_PASSWORD`.

A self-signed certificate allows **Check for Updates** to verify matching designated requirements across releases, but it does not suppress the macOS Keychain prompt after each rebuild or update. The login keychain partitions non-Apple signatures by each binary's `cdhash:` rather than a shared `teamid:`, so **Always Allow** does not carry across builds unless signed with an Apple Developer certificate.

## Versions and releases

Version numbers follow [Semantic Versioning](https://semver.org):

- major increments when saved file compatibility breaks, environment variables (`WRITEON_API_KEY` and siblings) change meaning or the minimum macOS version increases
- minor increments for backwards-compatible features
- patch increments for bug fixes

`packaging/Info.plist` stores `CFBundleShortVersionString` (verified by `tests/ui/smoke.js`) and `CFBundleVersion`. Between releases, `scripts/build-app.sh` stamps `WriteOnSource` (`git describe --tags --match 'v[0-9]*' --dirty`) and `WriteOnCommit` (`git rev-parse --short HEAD`) into the built bundle so **Write On > About Write On** shows either `<version> (<commit>)` for a tagged release or `<describe> (development)` for a local build.

`scripts/package.sh` refuses to package a dirty working tree, builds a stripped `arm64` release binary, zips it and verifies the unzipped bundle's signature and architecture. `scripts/release.sh <patch|minor|major>` promotes `Unreleased` entries in `CHANGELOG.md`, bumps `Info.plist`, commits, tags `v<version>` and pushes. Pushing a `v*.*.*` tag triggers [`.github/workflows/release.yml`](../.github/workflows/release.yml) on `macos-26`, which runs `npm test`, packages the app, executes `smoke` and `lab-marks` against the unzipped bundle and publishes the GitHub Release.

In-app **Check for Updates** reads `WriteOnUpdates` from `packaging/Info.plist` (pointing to `github.com/iurysza/write-on-replica`) and requires a `v<major>.<minor>.<patch>` tag, an asset named `Write_On-<version>.zip` containing one bundle with identifier `dev.iurysouza.writeon`, a matching signing certificate and `## What changed` notes generated by `scripts/release-notes.sh`.

## Security boundaries and repository hygiene

Never commit API keys, tokens, passwords, build outputs, third-party packages or Jason Fried's video clips, frames or essay (`reference/` stays gitignored). Run `scripts/check-secrets.sh` (also called by `scripts/check.sh`) to scan every commit, commit message, working copy file and current shell secret value without printing any secret. If a real key is ever committed, rotate the key rather than only editing the file.

Security invariants verified by design and tests:

- saved API keys live in the login keychain and never enter the `WKWebView`
- `LUNAROUTE_API_KEY` is never sent to a non-LunaRoute host
- plain `http` is restricted to local and private-network addresses, and redirects are rejected
- the `WKWebView` loads only `writeon://app/` and `browser.open` allows only `https://x.com/intent/post`
- **Check for Updates** uses HTTPS exclusively and requires an exact designated-requirement signature match

## What a person has to check

Everything that can run offscreen is covered by `node --test` and `scripts/verify.sh`. Check these items by hand at the Mac when touching the relevant area:

1. Opening and Dock activation: double-click `build/Write_On.app` (one window, welcome piece, in front) and click the Dock icon with no windows open (one new blank window).
2. Real hover and pointer cycling: icons light and show shortcut tooltips on hover; resting the pointer on an underlined word lets arrow keys cycle versions with ticks, including after clicking the word.
3. Pointer and typing handoff: typing while the pointer rests on an underlined word clears the tint and returns arrow keys to the caret until the pointer moves again.
4. Single-fire shortcuts: `Ctrl+Shift+R`, `Ctrl+Shift+D` and `Ctrl+U` toggle once per press, not twice.
5. Drag from **Overflow**: select text in **Overflow** and drag it into the page.
6. The LinkedIn button: chase it with the pointer; it bolts 6 times and explodes on the seventh approach.
7. Audio playback: verify the two ticks, the explosion boom, the undo-delete sound and muting across windows via **Settings > General > Play sounds**.
8. Native panels and auto-save: verify `Cmd+S` save sheet on an untitled document (heading prefilled), `Cmd+O`, **Open Recent**, closing or quitting with edits flushes without prompting and reopens on relaunch, closing a non-empty untitled window keeps it under **File > Open Recent > Drafts**, and editing an open file in another editor leaves it untouched on auto-save (with a note above **Save** and fallback in `Drafts`) while explicit `Cmd+S` asks before overwriting it.
9. Finder integration: right-click a `.md` file and choose **Open With > Write On**.
10. Crash recovery: type text, wait 4 seconds for auto-save, run `killall -9 WriteOn` and relaunch to confirm the draft returns.
11. Settings and keychain: paste a key, verify **Test connection** succeeds and confirm the once-per-rebuild Keychain password prompt.
12. **Edit** menu checks: verify **Check Spelling While Typing** and **Smart Quotes** start off and work when enabled.
13. Full screen: toggle full screen (green button or `fn+F`) and confirm the title bar disappears cleanly.
14. **Post to X**: click the X icon and confirm your browser opens X's compose page with the clean piece.
15. **Write On > About Write On**: verify the version/commit or `(development)` string and the unofficial replica credit line.
16. Alternate AI services: test an OpenAI-style or Anthropic-style service other than LunaRoute live from **Settings**.

## Upstream build cost note

Joey Simhon's original upstream replica, tests and docs were built in one Claude Code session from 11 to 14 October 2026 using Claude Opus 5.5 (with Claude Fable 5.1 for one review). At Anthropic's API list prices, the 2,600 logged requests totaled about $470 (`/cost` reported $468.88): 1.14 billion prompt-cache read tokens ($228), 4.6 million output and thinking tokens ($94) and 12.7 million cache-write tokens ($92), including 7 subagent runs ($62). Without prompt caching, those requests would have cost about $4,700.
