# Write On feature map

One file per feature: what it is, how a person reaches it, how to drive it, what proves
it. `tests/ui/features.txt` is the list that `scripts/verify.sh` runs from
(`scripts/verify.sh --list`); keep the two in step.

| Feature | `verify.sh` name | Scenarios | File |
|---|---|---|---|
| Typing and emphasis | `typing` | typing caret paste drag emphasis | [typing.md](typing.md) |
| Alternatives | `alternatives` | marks cycle panel panel-escape pointed explode group-edits | [alternatives.md](alternatives.md) |
| Files and recovery | `files` | files files-notes blank recover-1-crash recover-2-relaunch | [files.md](files.md) |
| Menu bar, context menu, shortcuts | `menus` | menu menubar keys | [menus-and-shortcuts.md](menus-and-shortcuts.md) |
| AI and Settings | `ai` | ai-alts ai-paragraph-alts ai-gateway ai-anthropic ai-guard | [ai-and-settings.md](ai-and-settings.md) |

Mapped in `features.txt` with no file here yet: `ghost`, `overflow`, `lab`, `view`
(read mode, narrow window, source view, remembered settings), `share`, `sound`, `updates`,
`performance`, and `harness` (the harness checking itself). Add a file when you next
verify one of them.

## Known failures on the baseline (v1.3.0, macOS 26)

These fail before any change of ours, with the original `scripts/ui-test.sh` too (five runs
of each, both ways, 9 Dec 2026). They are findings, not noise to hide:

- `menubar`: fails every run. macOS 26 adds `Writing Tools` to the Edit menu, so the
  scenario's list of Edit items is one off. In about two runs in three a second assertion
  fails with it: the end of a typed line is missing (`wrn` for `wrnog. `).
- `panel`: flaky, about one run in five. Typed letters go missing (`challeng` for
  `challenge`), or a group made by adding to a target is not as expected. Run it again
  before reading anything into a failure.

- any scenario, rarely: "the run changed the app's saved settings (interface)". Seen once,
  in `ai-alts`, while a real copy of Write On was open. The run's home folder does not
  move saved settings (see SKILL.md, Launch), so another copy saving one mid-run fails
  the run. It passed when run again.

The first two look like typed keys that are dropped now and then. A new scenario that types should
check the text with `t.until`, and say so here if it sees the same.
