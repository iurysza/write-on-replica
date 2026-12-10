// launch: --setting vim=true --setting read=false --setting alternates=false --setting textSize=26
// The app as Iury had it on 10 December 2026: the marks of alternatives had been switched off
// (the toggle at the top, or View ▸ Alternates) and that was remembered between launches, so
// text with alternatives looked like plain text, with only the caret's tint on it. "Off" is
// no longer remembered: with it stored, the app opens with the marks on. Alternatives made by
// keys alone are underlined and dotted. The toggle still hides them, in this window, and
// making alternatives does not undo that.
const { editor, ui, keys, alternatives, native } = window.writeOn;
await document.fonts.ready;
await t.settle();

const decor = document.getElementById('decor');
const toggle = document.getElementById('toggle-alternates');
const text = (block) => editor.blocks[block].runs.map((r) => r.text).join('');
const groupOf = (word) => Object.keys(editor.groups).find((vid) => editor.groups[vid].variants.includes(word));
const tints = () => document.querySelectorAll('#underlay .tint').length;
const shown = () => getComputedStyle(decor).visibility === 'visible';
const ACCENT = [129, 124, 212]; // --accent: the filled dot
const LINE = [68, 67, 122]; // the underline: the accent at half strength, on the page's ground

/**
 * What of a group's marks reaches the pixels of the window: of its underline (the half
 * away from the start of the word, where a block caret may stand) and of its dots.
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
  return {
    line: (await t.pixels(line.left + line.width / 2, line.top - 1.5, line.width / 2, line.height + 3, { near: LINE, within: 45 })).matching,
    dots: (await t.pixels(left, top, right - left, bottom - top, { near: ACCENT, within: 60 })).matching,
  };
}

t.equal((await native.call('settings.get')).alternates, false, '"off" is what an earlier version stored');
t.equal([ui.get('alternates'), ui.get('read'), keys.mode, shown(), toggle.getAttribute('aria-pressed')], [true, false, 'normal', true, 'true'], 'and the marks are on all the same, the toggle lit');

editor.setState({ html: '<p>Hi there this is a <span data-vid="w1">test</span></p>', groups: { w1: { scope: 'word', variants: ['test', 'trial'], active: 0 } }, overflow: '' });
await t.settle();
await t.hover(700, 700);
editor.focus();
editor.select({ block: 0, offset: 19 });
await t.settle();
t.equal([alternatives.careted(), tints()], ['w1', 1], 'a group under the caret is tinted');
{
  const there = await paintedOf('w1');
  t.assert(there.line >= 8 && there.dots >= 3, `over its underline and dots (${JSON.stringify(there)})`);
}
await t.snap('opened-on');
await t.key('n', { ctrl: true });
t.equal([text(0), shown()], ['Hi there this is a trial', true], 'Ctrl+N shows its next version');

// Alternatives made by keys alone.
await t.key('0');
await t.key('w');
await t.key('a', { ctrl: true, shift: true });
t.assert(ui.get('panel'), 'Ctrl+Shift+A opens the panel');
await t.type('you');
await t.until(() => groupOf('you'), 2000, 'the version to be typed');
await t.key('Escape');
await t.settle();
const vid = groupOf('you');
t.equal([alternatives.careted(), tints(), keys.mode], [vid, 1, 'normal'], 'Esc: the caret on the new group, tinted');
{
  const mark = decor.querySelector(`g.mark[data-vid="${vid}"]`);
  t.equal([mark.querySelectorAll('path.line').length, mark.querySelectorAll('circle.dot').length], [1, 2], 'its underline and two dots are drawn');
  const mine = await paintedOf(vid);
  const older = await paintedOf('w1');
  t.log('painted', JSON.stringify(mine), JSON.stringify(older));
  t.assert(mine.line >= 8 && mine.dots >= 3, `and painted under the word (${JSON.stringify(mine)})`);
  t.assert(older.line >= 8 && older.dots >= 3, `as are those of the group that was there before (${JSON.stringify(older)})`);
}
await t.snap('made-on');

// The toggle is still the person's, for this window.
await t.click(...t.center(toggle));
t.equal([ui.get('alternates'), shown(), await paintedOf(vid)], [false, false, { line: 0, dots: 0 }], 'the toggle switches the marks off');
t.equal(tints(), 1, 'the caret\u2019s tint stays: it says where the keys act, and the toggle is in sight');
await t.key('n', { ctrl: true });
t.equal(shown(), false, 'going through versions leaves them off');
await t.key('e');
await t.key('a', { ctrl: true, shift: true });
t.assert(ui.get('panel'), 'the panel opens again');
t.equal([ui.get('alternates'), shown()], [false, false], 'and making alternatives leaves the toggle as the person set it');
await t.key('Escape');
await t.click(...t.center(toggle));
t.equal([ui.get('alternates'), shown()], [true, true], 'the toggle shows them again');
t.equal((await native.call('settings.get')).alternates, false, 'and nothing of it was stored');
