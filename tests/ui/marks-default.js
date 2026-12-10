// The marks of alternatives made by keys alone, from the state a person has on a first
// launch: nothing prepared, no setting given, the app in read mode with the welcome piece.
// The text is typed, a version is added with Ctrl+Shift+A, and the underline and dots are on
// the page: in the page's own tree, and in the pixels of the window. Then the same with Vim
// mode turned on, as Settings does it.
const { editor, ui, keys, alternatives } = window.writeOn;
await document.fonts.ready;
await t.settle();

const decor = document.getElementById('decor');
const text = (block) => editor.blocks[block].runs.map((r) => r.text).join('');
const groupOf = (word) => Object.keys(editor.groups).find((vid) => editor.groups[vid].variants.includes(word));
const showing = (vid) => editor.groups[vid].variants[editor.groups[vid].active];
const tints = () => document.querySelectorAll('#underlay .tint').length;
const ACCENT = [129, 124, 212]; // --accent: the filled dot
const BLEND = 6; // how far a pixel may be from what is behind the line and still count as that

/**
 * What of a group's marks reaches the pixels of the window: of its underline (the half
 * away from the start of the word, where a block caret may stand) and of its dots.
 *
 * The underline is counted as the pixels that change when the marks are taken off the page,
 * not as pixels of one colour. Its line is 1.3 px thick and drawn with a wobble that comes
 * from the group's id, which is new on every run: where the line falls between rows of
 * pixels differs from run to run, and so does the colour it is blended to.
 */
async function paintedOf(vid) {
  const mark = decor.querySelector(`g.mark[data-vid="${vid}"]`);
  if (!mark) return { line: 0, dots: 0 };
  const line = mark.querySelector('path.line').getBoundingClientRect();
  const circles = [...mark.querySelectorAll('circle.dot')].map((dot) => dot.getBoundingClientRect());
  const left = Math.min(...circles.map((box) => box.left)) - 1;
  const right = Math.max(...circles.map((box) => box.right)) + 1;
  const top = Math.min(...circles.map((box) => box.top)) - 1;
  const bottom = Math.max(...circles.map((box) => box.bottom)) + 1;
  const under = [line.left + line.width / 2, line.top - 1.5, line.width / 2, line.height + 3];
  const dots = (await t.pixels(left, top, right - left, bottom - top, { near: ACCENT, within: 60 })).matching;
  // The same pixels without the marks: what is behind the line (the ground, or the tint).
  decor.style.visibility = 'hidden';
  await t.settle();
  const behind = (await t.pixels(...under)).ground;
  const bare = (await t.pixels(...under, { near: behind, within: BLEND })).matching;
  decor.style.visibility = '';
  await t.settle();
  const drawn = (await t.pixels(...under, { near: behind, within: BLEND })).matching;
  return { line: bare - drawn, dots };
}

/** What is drawn for a group, and what of it is painted. */
async function marksOf(vid) {
  const mark = decor.querySelector(`g.mark[data-vid="${vid}"]`);
  return {
    shown: getComputedStyle(decor).visibility === 'visible',
    lines: mark ? mark.querySelectorAll('path.line').length : 0,
    dots: mark ? mark.querySelectorAll('circle.dot').length : 0,
    filled: mark ? mark.querySelectorAll('circle.dot.active').length : 0,
    painted: await paintedOf(vid),
  };
}
const inPixels = (marks) => marks.painted.line >= 8 && marks.painted.dots >= 3;

// --- as the app opens ---------------------------------------------------------------------------

t.equal([ui.get('read'), ui.get('alternates'), ui.get('vim'), keys.mode], [true, true, false, 'insert'], 'a first launch: read mode, the marks not switched off, Vim mode off');
t.equal(getComputedStyle(decor).visibility, 'hidden', 'read mode shows no marks, as it is meant to');

// The writer's own text in place of the welcome piece, by keys.
await t.key('a', { meta: true });
await t.type('Hi there this is a test');
await t.until(() => text(0) === 'Hi there this is a test', 2000, 'the line to be typed');
t.equal(ui.get('read'), true, 'typing leaves the app in read mode');

// --- Vim mode off -------------------------------------------------------------------------------

await t.key('a', { ctrl: true, shift: true });
t.assert(ui.get('panel') && document.activeElement.closest('#panel'), 'Ctrl+Shift+A opens the panel on the word just typed');
t.equal(ui.get('read'), false, 'and making alternatives leaves read mode');
await t.type('trial');
await t.until(() => groupOf('trial'), 2000, 'the version to be typed');
await t.key('Escape');
await t.settle();
const vid = groupOf('trial');
t.equal([document.activeElement === editor.root, alternatives.careted(), tints()], [true, vid, 1], 'Esc: the caret is on the new group, which is tinted');
{
  const marks = await marksOf(vid);
  t.equal([marks.shown, marks.lines, marks.dots, marks.filled], [true, 1, 2, 1], 'its underline is drawn, with a dot for each version, one of them filled');
  t.log('vim off', JSON.stringify(marks.painted));
  t.assert(inPixels(marks), `and they are in the pixels of the window, under the word (${JSON.stringify(marks.painted)})`);
}
await t.snap('default-vim-off');
await t.key('n', { ctrl: true });
t.equal([showing(vid), text(0)], ['test', 'Hi there this is a test'], 'Ctrl+N shows the other version');
{
  const marks = await marksOf(vid);
  t.equal([marks.shown, marks.lines, marks.dots, marks.filled], [true, 1, 2, 1], 'and the marks are under it still');
  t.assert(inPixels(marks), `painted (${JSON.stringify(marks.painted)})`);
}

// --- Vim mode on, as Settings turns it on -------------------------------------------------------

ui.set({ vim: true });
await t.settle();
t.equal(keys.mode, 'normal', 'Vim mode: normal');
await t.key('0');
await t.key('w');
await t.key('v');
await t.key('e');
await t.key('a', { ctrl: true, shift: true });
t.assert(ui.get('panel'), 'v e then Ctrl+Shift+A: the panel on the word selected');
await t.type('you');
await t.until(() => groupOf('you'), 2000, 'the version to be typed');
await t.key('Escape');
await t.settle();
const second = groupOf('you');
t.equal([keys.mode, alternatives.careted(), tints()], ['normal', second, 1], 'Esc: normal mode, the block caret on the new group, tinted');
{
  const marks = await marksOf(second);
  t.equal([marks.shown, marks.lines, marks.dots, marks.filled], [true, 1, 2, 1], 'its underline and dots are drawn');
  t.log('vim on', JSON.stringify(marks.painted));
  t.assert(inPixels(marks), `and painted, with the caret's highlight over them (${JSON.stringify(marks.painted)})`);
}
await t.snap('default-vim-on');
ui.set({ vim: false });
