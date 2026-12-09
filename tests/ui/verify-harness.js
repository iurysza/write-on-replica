// The harness itself, as scripts/verify.sh relies on it: a shortcut written out as a chord
// reaches the page and the menu bar, the menu bar's state can be read, Settings can be
// driven, and the run keeps its files to a home folder of its own.
const { editor, ui } = window.writeOn;
ui.set({ read: false });
await document.fonts.ready;
await t.settle();

const html = () => editor.getState().html;
const load = (h) => {
  editor.setState({ html: h, groups: {}, overflow: '' });
  editor.focus();
};

// --- a home of its own ------------------------------------------------------------------------------

const outside = await t.call('test.environment');
t.assert(/\/results\/ui\/verify-harness\/home$/.test(outside.home), `the run's home folder is its own: ${outside.home}`);
t.assert(outside.support.startsWith(outside.home + '/'), 'and Application Support is in it, not yours');
t.equal((await t.call('test.shell')).drafts, [], 'it starts with no drafts, whatever yours are');

// --- chords -----------------------------------------------------------------------------------------

load('<p>One plain word here.</p>');
editor.select({ block: 0, offset: 6 });
await t.settle();
await t.chord('Cmd+B');
t.equal(html(), '<p>One <strong>plain</strong> word here.</p>', 'Cmd+B goes by the menu bar to the page');
await t.chord('Ctrl+B');
t.equal(html(), '<p>One plain word here.</p>', 'Ctrl+B is taken by the page itself');
await t.type('X');
await t.chord('Cmd+Z');
t.equal(html(), '<p>One plain word here.</p>', 'Cmd+Z undoes');
await t.chord('Cmd+Shift+Z');
t.equal(html(), '<p>One plXain word here.</p>', 'and Cmd+Shift+Z redoes');
await t.chord('⌘+Z');
await t.chord('Ctrl+Shift+D');
t.equal(ui.get('overflow'), true, 'Ctrl+Shift+D opens Overflow');
await t.snap('overflow-open');

// --- the menu bar's state ---------------------------------------------------------------------------

await t.until(async () => (await t.item('View', 'Overflow')).on, 1500, 'View ▸ Overflow to be ticked');
t.equal((await t.item('View', 'Overflow')).key, '⌃⇧D', 'the item shows its shortcut');
t.equal(await t.pick('View', 'Overflow'), true, 'and can be chosen');
await t.until(() => !ui.get('overflow'), 1500, 'the choice to close Overflow');
await t.until(async () => !(await t.item('View', 'Overflow')).on, 1500, 'the tick to go');
t.equal(await t.item('View', 'No Such Item'), null, 'an item that is not there is null');
t.assert((await t.menu('File')).some((item) => item.title === 'Save…' && item.enabled), 'a whole menu can be read');

// --- keys beyond the letters ------------------------------------------------------------------------

{
  const seen = [];
  const note = (e) => seen.push([e.key, e.altKey, e.metaKey].join(' '));
  addEventListener('keydown', note, true);
  await t.chord('F5');
  await t.chord('Alt+PageDown');
  removeEventListener('keydown', note, true);
  t.equal(seen, ['F5 false false', 'PageDown true false'], 'function keys and Page Down reach the page, with what is held');
}

// --- typing is over when the page has had every key ------------------------------------------------

// The app answers for a key before the page has it. Here the page is slow with each one, as
// it is where a key does a lot (the alternatives panel): the text must still be whole as
// soon as t.type and t.key come back.
{
  const slow = () => {
    const until = performance.now() + 8;
    while (performance.now() < until);
  };
  addEventListener('keydown', slow, true);
  load('<p><br></p>');
  editor.select({ block: 0, offset: 0 });
  await t.settle();
  await t.type('every key lands');
  const typed = html();
  await t.key('!');
  const keyed = html();
  removeEventListener('keydown', slow, true);
  t.equal([typed, keyed], ['<p>every key lands</p>', '<p>every key lands!</p>'], 'what was typed is in the page when typing comes back');
}

// --- Settings ---------------------------------------------------------------------------------------

{
  const before = await t.call('test.settings');
  t.equal([before.sound, before.shown], [false, false], 'Settings is read without being shown');
  const after = await t.call('test.settings', { sound: true, picture: 'settings' });
  t.equal(after.sound, true, 'and a box in it can be ticked');
  await t.until(() => ui.get('sound') === true, 1500, 'the page to hear of it');
  await t.call('test.settings', { sound: false });
}

await t.snap('verify-harness');
