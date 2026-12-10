---
name: verify-write-on
description: Drive the Write On macOS app (Swift/AppKit shell around a WKWebView page) the way a person does and keep the proof. Use to verify a feature or a fix, to run every check before a PR, to capture snapshots, result.json and logs as evidence, or to add a scenario for a new feature.
---

# Verify Write On

Write On is a native macOS app: a Swift/AppKit shell (`Sources/WriteOn`) around one
WKWebView that loads the page in `web/`. The surface a person touches is the document
window, the menu bar and the Settings window. All three are driven by the harness that is
compiled into the app (`--ui-test`), with nothing on screen. It needs no Screen Recording
and no Accessibility permission. Never grant or ask for either.

One command does everything:

```sh
scripts/verify.sh [feature | scenario]… --evidence DIR
```

## Launch

There is no server. Build once, then each scenario starts its own copy of the app and
that copy exits when the scenario ends.

```sh
scripts/build-app.sh                      # builds build/Write_On.app (SwiftPM, auto-falls back to swiftc on CLT 26.5)
WRITEON_BUILD=/path/to/build.sh scripts/verify.sh …   # another build command, given the repo folder
```

Use `WRITEON_BUILD` when overriding the build command (or `WRITEON_BUILD_MODE=swiftc` to skip SwiftPM directly).
Changes under `web/` need no rebuild: a run reads the page from the working copy. Changes
under `Sources/` or `packaging/` need one, and the doctor says so.

A run is ready when the page has loaded; the harness waits for that itself. Each run starts
from nothing: settings in memory, drafts in `build/results/ui/<scenario>/state`, and a home
folder of its own in `build/results/ui/<scenario>/home` (`CFFIXED_USER_HOME`), so the real
`~/Library/Application Support/Write_On` is never read or written.

Saved settings (`defaults read dev.iurysouza.writeon`) are NOT moved by the home folder:
macOS keeps them by the app's identifier. A run never writes them (its settings are in
memory) and the harness fails any run during which they changed. That check cannot tell
who changed them, so if a real copy of Write On is open and saves a setting mid-run, the
run fails with "the run changed the app's saved settings". The doctor notes an open copy.
Run the scenario again; never quit the open copy.

## Doctor

```sh
scripts/verify.sh --doctor
```

Read-only. It says which bundle would be driven, its version and the commit it was built
from, and reports a `PROBLEM` when: there is no build; the build is from another commit or
older than `Sources/`; the page is missing; nobody is logged in at the console (WebKit will
not lay out a page, so every scenario would time out); or a scripted run of this build is
going already. Run it first whenever something looks off. Exit 0 means ready.

## Drive

```sh
scripts/verify.sh --list                 # features, and the scenarios that prove each
scripts/verify.sh files                  # one feature (a line of tests/ui/features.txt)
scripts/verify.sh menubar emphasis       # single scenarios, by file name in tests/ui
scripts/ui-test.sh files --ai mock       # one scenario, no unit tests, no evidence folder
scripts/ui-test.sh smoke --zoom 2 --size 1548x976
```

A scenario is `tests/ui/<name>.js`: the body of an async function that runs inside the
page with the helper `t` in scope (`tests/ui/_harness.js`). Input is native events through
the app's window, so WebKit and AppKit handle them as they do a person's.

| To | Use |
|---|---|
| type | `await t.type('some text\n')`, `await t.insert('“curly”')` |
| press a key | `await t.key('Enter')`, `await t.key('z', { meta: true, shift: true })` |
| press a shortcut as written | `await t.chord('Cmd+Shift+Z')`, `t.chord('Ctrl+/')`, `t.chord('Alt+PageDown')`, `t.chord('F5')` |
| click, right-click, drag, wheel | `t.click(x, y, { count: 2 })`, `t.rightClick(x, y)`, `t.drag([x1, y1], [x2, y2])`, `t.wheel(x, y, dy)` |
| find where to click | `t.center('#save')`, `t.pointOfText('corner')`, `t.selectText('corner')` |
| read the menu bar | `await t.menu('File')`, `(await t.item('View', 'Read Mode')).on` / `.enabled` / `.key` |
| choose from the menu bar | `await t.pick('View', 'Overflow')` |
| drive Settings | `await t.call('test.settings', { sound: true, picture: 'settings' })` (also `key`, `forget`, `address`, `format`, `model`, `pick`, `updates`, `test`) |
| answer save/open panels and alerts | `await t.call('test.dialogs', { answers: [{ save: 'piece.md' }] })`; `.asked` lists what was asked |
| read what the shell knows | `await t.call('test.shell')`: file, dirty, title, drafts, recents, windows |
| read and write the run's files | `t.call('test.readFile', { name })`, `t.writeFile(name, base64)`, `t.call('test.openFiles', { names })` |
| read the clipboard, links opened | `t.call('test.clipboard')`, `t.call('test.opened')` |
| script the AI | `--ai mock` and `t.call('test.ai', {…})`; over HTTP, `// gateway: tests/ui/support/fake-gateway.mjs` on line 2 |
| check | `t.assert`, `t.equal`, `t.same`, `t.near`, `await t.until(check, ms, what)` |
| see | `await t.snap('name')`, `await t.pixels(x, y, w, h)` |
| note | `t.log(…)` (lands in result.json) |

Stable handles in the page: `#editor`, `#panel`, `#overflow`, `#review`, `#palette`, `#menu` (context menu),
`#source`, `#card`, `#labcard`, `#labmenu`, `#wordcount`, `#save`, `#open`, `#post-x`,
`#linkedin`, `#lab`, `#toggle-alternates`, `#toggle-review`, `#toggle-overflow`, `#open-source`,
`#open-shortcuts`. The page's own objects are on `window.writeOn` (`editor`, `ui`,
`commands`, `keys`, `panel`, `overflow`, `review`, `palette`, `source`, `lab`, `files`, `sound`, `textwidth`): use them to set up a
state and to read the result, and use real keys, clicks and menu picks for the action
under test.

Launch options go on the scenario's first line (`// launch: --setting read=false`,
`--size 900x700`, `--zoom 2`, `--state build/results/ui/<other>/state` to start where
another run stopped). Keys known to the key map: letters, digits, US punctuation, `Enter`,
`Tab`, `Backspace`, `Delete`, `Escape`, the arrows, `Home`, `End`, `PageUp`, `PageDown`,
`F1` to `F12`. A key that is missing is added to `KeyMap` in
`Sources/WriteOn/UITestHarness.swift`.

The features, how a person reaches each and what proves it, are in
[features/README.md](features/README.md).

## Evidence

`scripts/verify.sh … --evidence DIR` empties DIR and fills it:

```
DIR/SUMMARY.md, summary.json     what ran, from which commit and build, and how it went
DIR/doctor.log, build.log, unit.log
DIR/ui/<scenario>/result.json    ok, failures, logs, snapshots, durationMs
DIR/ui/<scenario>/*.png          the snapshots the scenario took (t.snap, Settings pictures)
DIR/ui/<scenario>/app.log        the app's stderr: [page:error], [shell] lines
DIR/ui/<scenario>/run.log        what ui-test.sh printed
DIR/ui/<scenario>/home/          the run's home folder; anything here is something the app kept
```

Without `--evidence` it goes to `build/results/verify`. Exit status is 0 only if the unit
tests, the build, the doctor and every scenario passed.

What counts as proof:

- The action goes the way a person's does: `t.key`, `t.chord`, `t.click`, `t.pick`,
  `test.settings`. `window.writeOn` setters prepare a state; they are not the action.
- Capture the action and the state after it: assert before, act, assert after, and
  `t.snap` where the change shows.
- Check side effects as well as the page: the file on disk (`test.readFile`), the shell's
  view (`test.shell`), the menu's ticks (`t.item`), what was copied or opened.
- The AI is scripted (`--ai mock`) or a stand-in on this Mac (`// gateway:`). A run that is
  not `--ai live` refuses every address off this Mac; `ai-guard` proves that. `ai-live`
  asks a real service with a real key and `verify.sh` never runs it.
- The harness fails any run that came to the front, took the keyboard, changed the saved
  settings or logged a page error. Do not work around those failures.
- A failing scenario is a finding. Report it; never weaken a scenario to make it pass.

`scripts/launch-check.sh` (also `verify.sh --launch`) opens the app for real, in the
background, for a few seconds. It refuses to run while any other copy of Write On is open,
and it is the one check that touches the real saved settings (it puts them back). Do not
run it unless asked, and never quit someone's open copy to make room for it.

## Add a scenario for a new feature

1. Write `tests/ui/<name>.js`. Start from a neighbour: `emphasis.js` (keys and a menu),
   `files.js` (panels and files), `ai-gateway.js` (Settings and a stand-in service).
2. Set up with `window.writeOn`, drive with `t`, assert the state before and after, and
   `await t.snap('<name>')` at the moments worth seeing.
3. Put it on its feature's line in `tests/ui/features.txt`, or add a line
   `feature: scenario …`. `verify.sh --doctor` names scenarios that no feature lists.
4. Run `scripts/ui-test.sh <name> --ai mock` until it passes, then
   `scripts/verify.sh <feature> --evidence DIR`.
5. Add or update the feature's file in `features/` and its row in `features/README.md`.
6. If the feature cannot be driven yet, extend the harness, not the scenario: a `test.*`
   handler in `UITestHarness.swift` and a helper in `_harness.js`, and cover it in
   `tests/ui/verify-harness.js`.

## Cleanup

Each run's app exits by itself, and `ui-test.sh` stops the stand-ins it started (by pid)
and deletes the copy of the app that `updates` makes. If a run was interrupted:

```sh
pgrep -fl -- "build/Write_On.app/Contents/MacOS/WriteOn --ui-test"   # then kill those pids only
rm -rf build/results/ui      # scratch: per-run results, state and home folders
```

Never kill by the name `WriteOn`: a person's own copy has the same name. Never delete the
evidence folder in cleanup; `verify.sh` copies results there so that it outlives
`build/results/ui`.

## Helpers

| Script | What it does |
|---|---|
| `scripts/verify.sh [feature\|scenario]… [--evidence DIR] [--no-build] [--no-unit] [--launch]` | everything, with evidence |
| `scripts/verify.sh --list` / `--doctor` | the feature map / the readiness check |
| `scripts/ui-test.sh <scenario> [--ai mock] [--zoom 2] [--size WxH] [--timeout S] [--setting name=value]` | one scenario, results in `build/results/ui/<scenario>/` |
| `scripts/check.sh [scenario…]` | the repo's own gate: lint, unit tests, secrets check, build, scenarios; no evidence |
| `scripts/test-cli-review.sh` | end-to-end verification of the `writeon` CLI and Unix-socket `ControlServer` |
| `npm run lint` | zero-dep static checks (syntax, boundaries, CSS vars/colors, `features.txt`, doc links) |
| `npm test` | unit tests of the document logic (`tests/unit`) |
| `scripts/bench.sh <name>` | one measurement from `tests/perf` |
