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
  html: '<p data-h="1">A heading</p><p>One <span data-vid="w1">plain</span> word here, and then a good many more of them so that the paragraph runs on to a second line and a third at any size there is.</p><p>Another paragraph.</p>',
  groups: { w1: { scope: 'word', active: 0, variants: [{ text: 'plain' }, { text: 'simple' }] } },
  overflow: '',
});
await t.settle();

// --- as the app comes --------------------------------------------------------------------------

t.equal([textSize.size, look(), await saved()], [20, [20, 36], null], 'the text is 20px on lines 36px apart, and nothing is kept about it');
t.equal(
  [(await item('Larger Text', 'View'))?.key, (await item('Smaller Text', 'View'))?.key, (await item('Usual Text Size', 'View'))?.key],
  ['⌘=', '⌘-', '⌘0'],
  'View has the three, under the keys they have',
);
t.equal([(await item('Larger Text', 'View')).enabled, (await item('Usual Text Size', 'View')).enabled], [true, false], 'at the usual size there is nothing to go back to');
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
t.assert((await item('Usual Text Size', 'View')).enabled, 'now there is a usual size to go back to');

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

t.equal(await pick('View', 'Usual Text Size'), true, 'View ▸ Usual Text Size can be chosen');
await t.until(() => textSize.size === 20, 1500, 'the text to be its usual size');
await pick('View', 'Larger Text');
await t.until(() => textSize.size === 22, 1500, 'View ▸ Larger Text to make it larger');
{
  const shown = await t.call('test.settings', {});
  t.equal(shown.textSize, 22, 'Settings shows the size');
  t.assert(shown.textSizes.includes('20 (usual)') && shown.textSizes[0] === '12' && shown.textSizes.at(-1) === '40', `and offers every size: ${shown.textSizes.join(' ')}`);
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
  t.equal((await item('Usual Text Size', 'View')).key, '⌃0', 'the menu shows the key it was given');
  editor.focus();
  await t.key('0', { ctrl: true });
  await t.settle();
  t.equal(textSize.size, 20, 'and the key works');
}
