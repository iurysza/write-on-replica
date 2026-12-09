# Typing and emphasis

The editing surface: plain typing, Return, joining lines, headings, undo and redo, paste
as plain paragraphs, dragging a selection, bold and italic.

## Sub-features

- Typing, Return, Backspace across lines, `# ` headings, undo/redo (`typing`)
- The caret is always usable (`caret`)
- Paste from other apps arrives as plain paragraphs (`paste`)
- Drag selected text elsewhere (`drag`)
- Bold and italic: Ctrl+B / Ctrl+I, Cmd+B / Cmd+I, Format menu, typing `**x**` and `*x*` (`emphasis`)

## How to get to it (user POV)

Click in the page and type. Select text and press Cmd+B, or choose Format ▸ Bold. Press
Cmd+Z to undo.

## Driving it with the --ui-test harness

```js
const { editor, ui } = window.writeOn;
ui.set({ read: false });
editor.setState({ html: '<p>One plain word here.</p>', groups: {}, overflow: '' });
editor.focus();
editor.select({ block: 0, offset: 6 });
await t.chord('Cmd+B');
t.equal(editor.getState().html, '<p>One <strong>plain</strong> word here.</p>', 'bold');
await t.type(' and more');
await t.chord('Cmd+Z');
```

Proof: `editor.getState().html` after each action, `editor.selection()` for the caret, and
a snapshot. `scripts/verify.sh typing --evidence DIR`.

## Gotchas

- `t.chord('Cmd+B')` is Command and b. `t.key('B', { meta: true })` adds Shift.
- `t.insert` goes through `execCommand`; use it only for text the key map cannot type.
- Typing substitutions (smart quotes, autocorrect) are off in a scripted run.
