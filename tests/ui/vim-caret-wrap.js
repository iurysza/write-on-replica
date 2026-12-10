// Vim mode's block caret where a paragraph wraps. The first letter of a line that the
// paragraph wrapped to has two boxes: one of no width at the end of the line above, and its
// own. The caret is the letter's own box: one character wide and one line high, at the start
// of the line. It was the box around both, as wide as the whole line and two lines high.
const { editor, ui, keys, textSize } = window.writeOn;
ui.set({ read: false, vim: true });
await document.fonts.ready;

editor.setState({ html: `<p>${'word '.repeat(40).trim()}</p><p>Short.</p>`, groups: {}, overflow: '' });
await t.settle();
editor.focus();
editor.select({ block: 0, offset: 0 });
await t.settle();
await t.key('Escape');
await t.settle();
t.equal(keys.mode, 'normal', 'Vim mode is on, in normal mode');

const text = editor.blocks[0].runs.map((r) => r.text).join('');
const caretEl = document.getElementById('vim-caret');
const boxes = (offset) => [...editor.rangeFor(0, offset, offset + 1).getClientRects()];
const letter = (offset) => boxes(offset).findLast((box) => box.width > 0);
/** The caret as it is drawn with the cursor at `offset`. */
const caretAt = async (offset) => {
  editor.select({ block: 0, offset });
  document.dispatchEvent(new Event('selectionchange'));
  await t.settle();
  return caretEl.getBoundingClientRect();
};

const one = letter(0); // a character of the text, on the first line
const lineLeft = one.left;
// The first letter of each line the paragraph wrapped to.
const starts = [];
for (let offset = 1; offset < text.length; offset++) {
  if (text[offset] !== ' ' && letter(offset).top > letter(offset - 1).top + 5) starts.push(offset);
}
t.assert(starts.length >= 2, `the paragraph wraps to ${starts.length} more lines`);
t.assert(starts.some((offset) => boxes(offset).length > 1), 'and a first letter there has two boxes, one of them at the end of the line above');

for (const [n, first] of starts.entries()) {
  const own = letter(first);
  const on = await caretAt(first);
  t.assert(caretEl.classList.contains('is-showing'), `line ${n + 2}: the caret shows on its first letter`);
  t.near(on.width, one.width, 0.5, `line ${n + 2}: on the first letter the caret is one character wide`);
  t.near(on.height, one.height, 0.5, 'and one line high');
  t.near(on.left, lineLeft, 0.5, 'at the start of the line');
  t.near(on.top, own.top, 0.5, 'on the line the letter is on');

  // The end of the line before: its last letter, and the space the line wrapped at.
  const last = await caretAt(first - 2);
  t.near(last.width, one.width, 0.5, `line ${n + 1}: on its last letter the caret is one character wide`);
  t.near(last.top, own.top - (own.top - letter(first - 2).top), 0.5, 'on that line');
  t.assert(last.top < own.top - 5 && last.height < one.height + 0.5, 'one line high, on the line above');
  const space = await caretAt(first - 1);
  t.assert(space.width <= one.width + 0.5 && space.height < one.height + 0.5, `line ${n + 1}: on the space it wrapped at the caret is no wider than a character, and one line high`);

  const second = await caretAt(first + 1);
  t.near(second.left - on.left, one.width, 0.5, `line ${n + 2}: the next letter is one character on`);
}

// Moved there with the keys, as a person gets there.
await caretAt(starts[0] - 2);
await t.key('w');
t.equal(editor.selection().start.offset, starts[0], 'w from the last word of a line goes to the first of the next');
{
  const on = caretEl.getBoundingClientRect();
  t.near(on.width, one.width, 0.5, 'and the caret there is one character wide');
  t.near(on.left, lineLeft, 0.5, 'at the start of the line');
}
await t.hover(700, 700);
await t.snap('first-letter-of-wrapped-line');

// A larger text, where the lines break elsewhere.
const usual = textSize.size;
textSize.set(26);
await t.settle();
t.equal(parseFloat(getComputedStyle(editor.root).fontSize), 26, 'the text is 26 px');
{
  const big = letter(0);
  let first = -1;
  for (let offset = 1; offset < text.length && first < 0; offset++) {
    if (text[offset] !== ' ' && letter(offset).top > letter(offset - 1).top + 5) first = offset;
  }
  const on = await caretAt(first);
  t.near(on.width, big.width, 0.5, 'at 26 px too: one character wide on the first letter of a wrapped line');
  t.near(on.height, big.height, 0.5, 'and one line high');
}
// The size is kept between launches: put it back.
textSize.set(usual);
await t.settle();
t.equal(parseFloat(getComputedStyle(editor.root).fontSize), usual, 'and back to the usual size');
