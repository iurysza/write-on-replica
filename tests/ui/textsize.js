// The size of the text of the piece: larger, smaller and back to the usual, from the keys,
// the View menu and Settings; kept between launches (textsize-kept.js); the layout sound.
const { editor, ui, commands, textSize, decor } = window.writeOn;
ui.set({ read: false });
await document.fonts.ready;

const menu = async (...path) => (await t.call('test.menu', { path })).items;
const pick = async (...path) => (await t.call('test.pick', { path })).picked;
const item = async (title, ...path) => (await menu(...path)).find((entry) => entry.title === title);
const root = document.getElementById('editor');
const look = () => {
  const style = getComputedStyle(root);
  return [parseFloat(style.fontSize), parseFloat(style.lineHeight)];
};
const saved = async () => (await t.call('settings.get', {})).textSize ?? null;

editor.setState({
  html: '<p data-h="1"><span data-vid="s1">A heading</span></p><p>One <span data-vid="w1">plain</span> word here, and then a good many more of them so that the paragraph runs on to a second line and a third at any size there is.</p><p data-vid="p1">Another paragraph, with a version of its own, and long enough to run over a line or two at the smallest size as well as the largest.</p>',
  groups: {
    s1: { scope: 'sentence', active: 0, variants: ['A heading', 'A title'] },
    w1: { scope: 'word', active: 0, variants: [{ text: 'plain' }, { text: 'simple' }] },
    p1: { scope: 'paragraph', active: 0, variants: ['Another paragraph, with a version of its own, and long enough to run over a line or two at the smallest size as well as the largest.', 'Another.'] },
  },
  overflow: '',
});
await t.settle();

// --- as the app comes --------------------------------------------------------------------------

t.equal([textSize.size, look(), await saved()], [20, [20, 36], null], 'the text is 20px on lines 36px apart, and nothing is kept about it');
t.equal(
  [(await item('Larger Text', 'View'))?.key, (await item('Smaller Text', 'View'))?.key, (await item('Default Text Size', 'View'))?.key],
  ['⌘=', '⌘-', '⌘0'],
  'View has the three, under the keys they have',
);
t.equal([(await item('Larger Text', 'View')).enabled, (await item('Default Text Size', 'View')).enabled], [true, false], 'at the default size there is nothing to go back to');
t.assert(!commands.can('view.fontReset') && commands.can('view.fontLarger') && commands.can('view.fontSmaller'), 'the commands say the same');

// Where the mark of a word is, measured from its text.
const under = () => {
  const word = root.querySelector('[data-vid="w1"]').getBoundingClientRect();
  const line = document.querySelector('#decor .mark[data-vid="w1"] .line').getBoundingClientRect();
  const dot = document.querySelector('#decor .mark[data-vid="w1"] .dot').getBoundingClientRect();
  return { below: line.top - word.bottom, left: line.left - word.left, width: line.width / word.width, dot: dot.width };
};
decor.draw();
const usual = under();

// --- the keys ------------------------------------------------------------------------------------

editor.focus();
await t.key('=', { meta: true });
await t.settle();
t.equal([textSize.size, look(), await saved()], [22, [22, 40], 22], 'Command+= makes it 22px on 40px, and that is kept');
await t.key('+', { meta: true, shift: true, code: 'Equal' });
await t.settle();
t.equal([textSize.size, look()], [24, [24, 43]], 'so does Command+Plus');
t.assert((await item('Default Text Size', 'View')).enabled, 'now there is a default size to go back to');

// The layout holds: the text keeps to its column, lines are whole pixels apart, and the
// mark of a word is still under the word.
{
  const column = document.getElementById('page')?.getBoundingClientRect() ?? root.parentElement.getBoundingClientRect();
  const box = root.getBoundingClientRect();
  t.assert(box.left >= column.left - 0.5 && box.right <= column.right + 0.5, 'the text keeps to its column');
  const paragraph = root.children[1];
  const lines = paragraph.getBoundingClientRect().height / 43;
  t.assert(lines >= 2 && Math.abs(lines - Math.round(lines)) < 0.01, `the paragraph is a whole number of lines: ${lines}`);
  t.assert(document.documentElement.scrollWidth <= window.innerWidth, 'nothing reaches past the window');
  decor.draw();
  const now = under();
  t.assert(Math.abs(now.left - usual.left) < 1 && Math.abs(now.width - usual.width) < 0.05, `the underline is under the word: ${JSON.stringify(now)} against ${JSON.stringify(usual)}`);
  t.assert(now.below > usual.below - 4 && now.below < usual.below + 4, `and as near to it: ${now.below} against ${usual.below}`);
  t.equal(now.dot, usual.dot, 'the dots are the size they were');
}
await t.snap('larger');

await t.key('-', { meta: true });
await t.key('-', { meta: true });
await t.key('-', { meta: true });
await t.settle();
t.equal([textSize.size, look(), await saved()], [18, [18, 32], 18], 'Command+- three times makes it 18px on 32px');
await t.key('0', { meta: true });
await t.settle();
t.equal([textSize.size, look(), await saved()], [20, [20, 36], 20], 'Command+0 is the usual size again');
t.equal(document.documentElement.style.getPropertyValue('--size'), '', 'with nothing left on the page to say otherwise');
decor.draw();
t.equal(under(), usual, 'and the mark where it was');

// Where the marks of a sentence and of a paragraph are, at a size: a sentence's line and dots
// follow the text down, a paragraph's bar and dots stand in the gutter left of the text,
// which is no wider for larger text, and nothing is cut off by the window's edge.
const baseline = (el, last = false) => {
  const probe = document.createElement('span');
  probe.style.cssText = 'display:inline-block;width:0;height:0;vertical-align:baseline';
  if (last) el.append(probe);
  else el.insertBefore(probe, el.firstChild);
  const y = probe.getBoundingClientRect().top;
  probe.remove();
  return y;
};
const marksAt = async (size) => {
  textSize.set(size);
  await t.settle();
  decor.draw();
  const scale = size / 20;
  const origin = document.getElementById('decor').getBoundingClientRect();
  const lineOf = (vid) => {
    const b = document.querySelector(`#decor .mark[data-vid="${vid}"] path.line`).getBBox();
    return { left: origin.left + b.x, right: origin.left + b.x + b.width, top: origin.top + b.y, bottom: origin.top + b.y + b.height };
  };
  const dotsOf = (vid) => [...document.querySelectorAll(`#decor .mark[data-vid="${vid}"] circle.dot`)].map((dot) => ({ x: origin.left + dot.cx.baseVal.value, y: origin.top + dot.cy.baseVal.value }));
  const at = `at ${size}px in a window ${innerWidth}px wide`;
  {
    const el = root.querySelector('[data-vid="s1"]');
    const box = el.getBoundingClientRect();
    const line = lineOf('s1');
    const dots = dotsOf('s1');
    t.near((line.top + line.bottom) / 2, baseline(el) + 9.8 * scale, 0.75, `a sentence's line is as far under its text as the text is large, ${at}`);
    t.near(line.left, box.left, 1, `and starts with the text, ${at}`);
    t.equal(dots.length, 2, `a sentence has its dots, ${at}`);
    t.near(dots[0].y, baseline(el) + 9.05 * scale, 0.75, `beside the line, ${at}`);
    t.assert(dots.at(-1).x <= box.right && dots[0].x > line.right, `after the line and before the end of the text, ${at}: ${dots[0].x} to ${dots.at(-1).x}, text to ${box.right}`);
  }
  {
    const el = root.querySelector('[data-vid="p1"]');
    const box = el.getBoundingClientRect();
    const bar = lineOf('p1');
    const dots = dotsOf('p1');
    const middle = (bar.left + bar.right) / 2;
    t.assert(baseline(el, true) - baseline(el) > 1, `the paragraph runs over several lines, ${at}`);
    t.near(middle, box.left - 19.1, 0.5, `a paragraph's bar is 19px left of the text, ${at}`);
    t.near(bar.top, baseline(el) - 18.2 * scale, 1, `from above the first line, ${at}`);
    t.near(bar.bottom, baseline(el, true) + 3.85 * scale, 1, `to under the last, ${at}`);
    t.equal(dots.length, 2, `a paragraph has its dots, ${at}`);
    t.near(dots[0].x, middle - 5.65, 0.75, `6px left of the bar, ${at}`);
    t.near((dots[0].y + dots[1].y) / 2, (bar.top + bar.bottom) / 2 + 0.6 * scale, 1, `round its middle, ${at}`);
  }
  const boxes = [...document.querySelectorAll('#decor .mark *')].map((mark) => mark.getBoundingClientRect()).filter((box) => box.width || box.height);
  const left = Math.min(...boxes.map((box) => box.left));
  const right = Math.max(...boxes.map((box) => box.right));
  t.assert(boxes.length >= 9 && left >= 4 && right <= innerWidth - 4, `no mark is cut off by the window's edge, ${at}: they run from ${left.toFixed(1)} to ${right.toFixed(1)}`);
};

// --- the marks of a sentence and of a paragraph, at both ends ------------------------------------

await marksAt(12);
await marksAt(40);
await marksAt(20);

// --- what is kept, read by the shell as by the page -----------------------------------------------
{
  const { sizeFrom } = await import('./dist/modules/textsize.js');
  const kept = [true, false, 21, 19, 13, 11, 20.9, 21.2, 4, 400, 26, '24', null];
  const shell = [];
  for (const value of kept) shell.push((await t.call('test.textSize', { kept: value })).size);
  t.equal(shell, kept.map(sizeFrom), `the shell makes the same size of what is kept as the page does: ${JSON.stringify(kept)}`);
  t.equal([shell[0], shell[2]], [20, 22], 'a flag is no size, and a half step goes up');
}

// --- the ends --------------------------------------------------------------------------------------

for (let i = 0; i < 14; i++) commands.run('view.fontLarger');
await t.settle();
t.equal([textSize.size, look(), commands.can('view.fontLarger')], [40, [40, 72], false], 'it stops at 40px');
t.equal((await item('Larger Text', 'View')).enabled, false, 'and the menu says there is no larger');
t.assert(document.documentElement.scrollWidth <= window.innerWidth, 'still nothing reaches past the window');
await t.snap('largest');
for (let i = 0; i < 20; i++) commands.run('view.fontSmaller');
await t.settle();
t.equal([textSize.size, look(), commands.can('view.fontSmaller')], [12, [12, 22], false], 'and at 12px');
t.equal((await item('Smaller Text', 'View')).enabled, false, 'where the menu says there is no smaller');

// --- the menu, and Settings ------------------------------------------------------------------------

t.equal(await pick('View', 'Default Text Size'), true, 'View ▸ Default Text Size can be chosen');
await t.until(() => textSize.size === 20, 1500, 'the text to be its usual size');
await pick('View', 'Larger Text');
await t.until(() => textSize.size === 22, 1500, 'View ▸ Larger Text to make it larger');
{
  const shown = await t.call('test.settings', {});
  t.equal(shown.textSize, 22, 'Settings shows the size');
  t.assert(shown.textSizes.includes('20 (Default)') && shown.textSizes[0] === '12' && shown.textSizes.at(-1) === '40', `and offers every size: ${shown.textSizes.join(' ')}`);
  t.equal((await t.call('test.settings', { textSize: 28 })).textSize, 28, 'where another can be chosen');
  await t.until(() => textSize.size === 28, 1500, 'the window to follow Settings');
  t.equal([look(), await saved()], [[28, 50], 28], 'the text is 28px on 50px, and that is kept');
  await pick('View', 'Smaller Text');
  await t.until(() => textSize.size === 26, 1500, 'View ▸ Smaller Text to make it smaller');
  t.equal((await t.call('test.settings', {})).textSize, 26, 'and Settings follows the window');
}

// The Markdown of the piece and the panels are not the text of the piece: they stay as they are.
ui.set({ overflow: true });
await t.settle();
t.equal(parseFloat(getComputedStyle(document.querySelector('#overflow textarea')).fontSize), 15, 'Overflow keeps its own size');
ui.set({ overflow: false });

// A key of one's own for it, as for any command.
{
  let heard = false;
  const stop = window.writeOn.keys.on(() => (heard = true));
  await t.call('test.keys', { text: '{ "keys": { "view.fontReset": ["Ctrl+0"] } }' });
  await t.until(() => heard, 2000, 'the page to read the keys');
  stop();
  await t.wait(50);
  t.equal((await item('Default Text Size', 'View')).key, '⌃0', 'the menu shows the key it was given');
  editor.focus();
  await t.key('0', { ctrl: true });
  await t.settle();
  t.equal(textSize.size, 20, 'and the key works');
}
