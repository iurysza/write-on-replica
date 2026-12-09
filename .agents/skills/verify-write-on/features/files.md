# Files and recovery

Saving and opening Markdown, the mark of unsaved changes, recent documents, files changed
by something else, and unsaved work coming back after a crash.

## Sub-features

- Save, Save As, Open, Open Recent, the dirty mark and title (`files`)
- Files the app did not write, or that changed underneath it (`files-notes`)
- New document and the welcome piece (`blank`)
- Drafts kept aside, then restored at the next launch (`recover-1-crash`, `recover-2-relaunch`)

## How to get to it (user POV)

File ▸ Save… (Cmd+S), Open… (Cmd+O), Open Recent, New (Cmd+N); the `#save` and `#open`
buttons; closing a window with unsaved changes.

## Driving it with the --ui-test harness

Panels and alerts are never shown. Say how the next one is answered, act, then look:

```js
await t.call('test.dialogs', { answers: [{ save: 'piece.md' }] });
await t.chord('Cmd+S');
await t.until(async () => (await t.call('test.shell')).file === 'piece.md', 3000, 'the save');
const { text } = await t.call('test.readFile', { name: 'piece.md' });
const asked = (await t.call('test.dialogs')).asked;   // what the shell asked
```

Files are named without a folder and live in the run's results folder. Proof: the file's
text on disk, `test.shell` (`file`, `dirty`, `title`, `recents`, `drafts`) and `asked`.
`scripts/verify.sh files --evidence DIR`.

## Gotchas

- `recover-2-relaunch` starts from the state `recover-1-crash` leaves; `verify.sh` runs
  the first before the second, also when only the second is named.
- A question with no answer waiting is called off, as if the person pressed Cancel.
- Recents are the run's own list; the system's is not touched.
