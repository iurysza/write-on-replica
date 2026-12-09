# Alternatives

Other wordings kept beside a word, sentence or paragraph: marked in the page, cycled
under the pointer, edited in a side panel, deleted with an explosion.

## Sub-features

- Marks for word, sentence and paragraph alternatives (`marks`)
- Escape closes the panel from anywhere, after any overlay above it has had its own Escape (`panel-escape`)
- Cycling with the wheel or keys under the pointer (`cycle`)
- The panel: Ctrl+Shift+A, add, edit, choose (`panel`, `pointed`)
- Deleting an alternative blows it up; undo restores it (`explode`)
- Edits through groups keep them whole (`group-edits`)
- Tab and Shift+Tab on the group the caret is on, tinted (`tab-cycle`)
- By keys alone in Vim mode: a visual selection, the panel or AI, back on the group, Tab (`vim-visual-alts`, `vim-visual-ai`, listed under `vim`)

## How to get to it (user POV)

Put the caret in a word (or select text) and press Ctrl+Shift+A, or right-click and choose
"Alternatives for …", or Tools ▸ Alternatives. The toggle `#toggle-alternates` (View ▸
Alternates) shows and hides the marks.

## Driving it with the --ui-test harness

```js
const [x, y] = t.pointOfText('corner');
await t.click(x, y);
await t.chord('Ctrl+Shift+A');
await t.until(() => getComputedStyle(document.querySelector('#panel')).visibility === 'visible', 1500, 'the panel');
await t.type('nook\n');
await t.snap('panel');
```

Proof: the panel's rows, `editor.getState().groups`, the marks in `#decor`, and a
snapshot. `scripts/verify.sh alternatives --evidence DIR`.

## Gotchas

- Keys typed into a row of the panel can land after `t.type` returns. Wait for the row's
  text (`t.until`) before the next key, as `vim-visual-alts` does.
- `panel` is flaky on the baseline, about one run in five (typed letters go missing).
  Run it again before reading anything into a failure.
- A right-click where the page leaves the menu to the system fails the run; the harness
  says so.
- `explode` takes about seven seconds: it waits for the animation.
