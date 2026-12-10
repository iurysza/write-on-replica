# Write On feature map

One file per feature: what it is, how a person reaches it, how to drive it, what proves
it. `tests/ui/features.txt` is the list that `scripts/verify.sh` runs from
(`scripts/verify.sh --list`); keep the two in step (`npm run lint` checks every scenario
in `tests/ui/` is mapped).

| Feature | `verify.sh` name | Scenarios | File |
|---|---|---|---|
| Typing and emphasis | `typing` | `typing` `caret` `paste` `drag` `emphasis` `tab-text` | [typing.md](typing.md) |
| Alternatives | `alternatives` | `marks` `cycle` `panel` `panel-escape` `pointed` `explode` `group-edits` `tab-cycle` `marks-default` `marks-left-off` | [alternatives.md](alternatives.md) |
| Files and recovery | `files` | `files` `files-notes` `blank` `recover-1-crash` `recover-2-relaunch` | [files.md](files.md) |
| Menu bar, context menu, shortcuts | `menus` | `menu` `menubar` `keys` `palette` | [menus-and-shortcuts.md](menus-and-shortcuts.md) |
| AI and Settings | `ai` | `ai-alts` `ai-paragraph-alts` `ai-gateway` `ai-anthropic` `ai-guard` | [ai-and-settings.md](ai-and-settings.md) |

Additional mapped feature groups in `tests/ui/features.txt` (add a file here when writing
a deeper walkthrough for one):

- `harness`: `smoke` `verify-harness`
- `ghost`: `ghost`
- `overflow`: `overflow`
- `review`: `review` (plus end-to-end CLI/socket tests in `scripts/test-cli-review.sh`)
- `lab`: `lab-marks` `lab-trim` `lab-scoped` `lab-keys-menu` `lab-keys-cards` `lab-keys-vim` `lab-keys-rebind`
- `autosave`: `autosave-1-quit` through `autosave-2-legacy-relaunch` (15 scenarios)
- `view`: `readmode` `remembered` `narrow` `source` `textsize` `textsize-kept` `textsize-narrow` `textwidth` `textwidth-kept`
- `share`: `linkedin`
- `sound`: `sound`
- `updates`: `updates`
- `font`: `font` `font-kept` `font-missing`
- `settings`: `settings-look` `settings-keys` `keys-editor` `keys-editor-relaunch` `keys-editor-guards` `keys-editor-read-guard`
- `theme`: `theme` `theme-kept` `theme-missing` `theme-windows` `translucent`
- `vim`: `vim-off` `vim-motions` `vim-operators` `vim-visual` `vim-visual-alts` `vim-visual-ai` `vim-caret-wrap` `vim-visual-lines` `vim-visual-lines-kept`
- `performance`: `bigfile`
- `live`: `ai-live` (manual only; never run by `verify.sh`)

## Known runtime caveats on macOS 26

The earlier v1.3.0 `menubar` (`Writing Tools`) and `panel` (dropped key-up) failures were
fixed in the harness and scenario suite. Two isolation caveats remain when running on an
interactive desktop:

- **"the run changed the app's saved settings":** `CFFIXED_USER_HOME` does not isolate
  `UserDefaults` (`dev.iurysouza.writeon`). If an interactive copy of Write On saves a
  setting mid-run, the harness fails the run. Re-run the scenario without quitting the
  user's open copy.
- **"the run came to the front":** scripted runs must stay in the background as an
  `.accessory` process. If an activation notification fires mid-run (for example during
  window/focus churn on the host), report it as a real finding and investigate before
  assuming it is noise.
