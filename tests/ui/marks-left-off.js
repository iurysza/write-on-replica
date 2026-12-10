// launch: --setting vim=true --setting read=false --setting alternates=false --setting textSize=26
// The app as it was left with the marks of alternatives switched off (the toggle at the top,
// or View ▸ Alternates), which is remembered between launches. Text that has alternatives
// then looks like plain text. Making alternatives is asking to see them: the marks come back
// on, and the toggle says so. Switched off again afterward, they stay off.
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

t.equal([ui.get('alternates'), ui.get('read'), keys.mode, shown()], [false, false, 'normal', false], 'the marks were left switched off');

editor.setState({ html: '<p>Hi there this is a <span data-vid="w1">test</span></p>', groups: { w1: { scope: 'word', variants: ['test', 'trial'], active: 0 } }, overflow: '' });
await t.settle();
await t.hover(700, 700);
editor.focus();
editor.select({ block: 0, offset: 19 });
await t.settle();
t.equal([alternatives.careted(), tints(), shown(), toggle.getAttribute('aria-pressed')], ['w1', 1, false, 'false'], 'a group under the caret is tinted, with no underline and no dots: what the toggle asks for');
t.equal(await paintedOf('w1'), { line: 0, dots: 0 }, 'nothing of them is painted');
await t.snap('left-off');
await t.key('n', { ctrl: true });
t.equal([text(0), shown()], ['Hi there this is a trial', false], 'going through its versions works as ever and leaves the marks off: they were hidden to read without them');

// Making alternatives brings them back.
await t.key('0');
await t.key('w');
await t.key('a', { ctrl: true, shift: true });
t.assert(ui.get('panel'), 'Ctrl+Shift+A opens the panel');
t.equal([ui.get('alternates'), shown(), toggle.getAttribute('aria-pressed'), toggle.classList.contains('is-on')], [true, true, 'true', true], 'and the marks are switched on, the toggle lit');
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
t.equal((await native.call('settings.get')).alternates, true, 'the app remembers them as on');

// The toggle is still the person's.
await t.click(...t.center(toggle));
t.equal([ui.get('alternates'), shown()], [false, false], 'the toggle switches them off again');
await t.key('n', { ctrl: true });
t.equal([shown(), await paintedOf(vid)], [false, { line: 0, dots: 0 }], 'and they stay off until alternatives are made again');
