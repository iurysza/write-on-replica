// The person's own keys (keybindings.json), the menu bar that follows them, and modes
// (docs/keybindings.md). A scripted run keeps the file in its own folder.
const { editor, ui, commands, keys } = window.writeOn;
ui.set({ read: false });
await document.fonts.ready;

const menu = async (...path) => (await t.call('test.menu', { path })).items;
const pick = async (...path) => (await t.call('test.pick', { path })).picked;
const shown = async (title, ...path) => (await menu(...path)).find((item) => item.title === title)?.key;
const told = async () => (await t.call('test.dialogs')).asked.filter((d) => d.kind === 'tell');
const html = () => editor.getState().html;
const fresh = async () => {
  editor.setState({ html: '<p>One plain word here.</p>', groups: {}, overflow: '' });
  await t.settle();
  editor.focus();
  editor.select({ block: 0, offset: 6 });
  await t.settle();
};
/** Writes the file and waits until the page has read it. */
const write = async (text) => {
  let heard = false;
  const stop = keys.on(() => (heard = true));
  await t.call('test.keys', { text });
  await t.until(() => heard, 2000, 'the page to read the keys again');
  stop();
  await t.wait(50); // and the shell to hear what it made of them
};

// --- as the app comes --------------------------------------------------------------------------

{
  const file = await t.call('test.keys');
  t.assert(file.path.endsWith('/keybindings.json'), `the file is keybindings.json: ${file.path}`);
  t.equal([file.text, file.problems], [null, []], 'there is none to begin with, and nothing wrong');
}
t.equal([await shown('Bold', 'Format'), await shown('Read Mode', 'View'), await shown('Post to X', 'File')], ['⌘B', '⌃⇧R', '⌃⇧P'], 'the menu bar shows the keys the app comes with');
t.equal(document.getElementById('save').dataset.tip, 'Ctrl+S', 'and so do the labels');
await fresh();
await t.key('b', { ctrl: true });
t.equal(html(), '<p>One <strong>plain</strong> word here.</p>', 'Ctrl+B is bold');

// --- the file to start from ------------------------------------------------------------------------

t.equal(await pick('Write On', 'Open Keybindings File…'), true, 'Write On ▸ Open Keybindings File… can be chosen');
{
  const file = await t.call('test.keys');
  t.assert(/^\/\/ Write On: your own keys\./.test(file.text ?? ''), 'it makes the file');
  t.assert(file.text.includes('// "bold":') && file.text.includes('["Ctrl+B", "Cmd+B"]'), 'with every default in it, commented out');
  await write(file.text);
  t.equal((await t.call('test.keys')).problems, [], 'which changes nothing and has nothing wrong with it');
  t.equal(await shown('Bold', 'Format'), '⌘B', 'the keys are as they were');
}

// --- keys of one's own -----------------------------------------------------------------------------

await write(`{
  // bold moves, read mode moves, Post to X has no key, New is asked for with Control,
  // larger text moves
  "keys": {
    "view.fontLarger": ["Ctrl+Shift+L"],
    "bold": ["Cmd+Shift+B"],
    "read": "Ctrl+Shift+E",
    "post": [],
    "new": ["Ctrl+N"],
    "save": ["Cmd+S"],
    "nonesuch": ["Ctrl+Y"],
    "italic": ["Hyper+I"],
  },
}`);
{
  const problems = (await t.call('test.keys')).problems;
  t.equal(problems.length, 2, `two entries cannot be used: ${JSON.stringify(problems)}`);
  t.assert(problems.some((p) => p.includes('no command "nonesuch"')) && problems.some((p) => p.includes('"Hyper"')), 'and each is named');
  const said = await told();
  t.equal(said.length, 1, 'the person is told, once');
  t.assert(said[0].message === 'Some of your keys could not be used.' && said[0].detail.includes('nonesuch'), 'which ones');
}
t.equal(
  [await shown('Bold', 'Format'), await shown('Italic', 'Format'), await shown('Read Mode', 'View'), await shown('Post to X', 'File'), await shown('New', 'File'), await shown('Save…', 'File')],
  ['⇧⌘B', '⌘I', '⌃⇧E', '', '⌃N', '⌘S'],
  'the menu bar follows: moved, kept (its entry was no good), moved, none, moved, kept',
);
t.equal([document.getElementById('save').dataset.tip, document.getElementById('post-x').dataset.tip ?? null, document.getElementById('wordcount').title], ['Cmd+S', null, 'Read (Ctrl+Shift+E)'], 'so do the labels');

await fresh();
await t.key('b', { meta: true, shift: true });
t.equal(html(), '<p>One <strong>plain</strong> word here.</p>', 'Shift+Command+B is bold now');
await fresh();
await t.key('b', { meta: true });
t.equal(html(), '<p>One plain word here.</p>', 'and Command+B is not');
await t.key('i', { ctrl: true });
t.equal(html(), '<p>One <em>plain</em> word here.</p>', 'italic, whose entry was no good, keeps the keys it had: Ctrl+I');
await t.key('i', { meta: true });
t.equal(html(), '<p>One plain word here.</p>', 'and Command+I');
await t.key('e', { ctrl: true, shift: true });
t.equal(ui.get('read'), true, 'Ctrl+Shift+E is read mode');
await t.key('r', { ctrl: true, shift: true });
t.equal(ui.get('read'), true, 'and Ctrl+Shift+R no longer');
ui.set({ read: false });
{
  const before = (await t.call('test.opened')).urls.length;
  await t.key('p', { ctrl: true, shift: true });
  await t.wait(150);
  t.equal((await t.call('test.opened')).urls.length, before, 'Post to X has no key');
  t.assert(commands.can('post') && (await pick('File', 'Post to X')), 'and is still in the menu');
}
// What the shell does itself is asked of it by a key that the menu bar cannot be relied on for.
await t.key('n', { ctrl: true });
await t.until(async () => (await t.call('test.shell')).windows.length === 1, 1500, 'Ctrl+N to ask for a window');
await t.key('n', { meta: true });
await t.wait(150);
t.equal((await t.call('test.shell')).windows.length, 1, 'and Command+N no longer');

// The card and the context menu show the keys there are now.
commands.run('shortcuts');
{
  const rows = [...document.querySelectorAll('#card .shortcut')].map((row) => `${row.querySelector('.label').textContent}: ${row.querySelector('.keys').textContent}`);
  t.assert(rows.includes('Bold, or not: Cmd+Shift+B') && rows.includes('Read mode: just the text: Ctrl+Shift+E'), `the card lists the new keys: ${rows.join(' | ')}`);
  t.assert(rows.includes('Larger text: Ctrl+Shift+L') && rows.includes('Smaller text: Cmd+-'), `the keys for the size of the text too, moved or not: ${rows.join(' | ')}`);
  t.assert(!rows.some((row) => row.startsWith('Post to X')), 'and leaves out what has none');
}
await t.key('Escape');

// A file that is not JSON is said to be so, and the app goes on with the keys it comes with.
await write('{ "keys": { "bold": ');
t.assert(/not JSON/.test((await t.call('test.keys')).problems[0] ?? ''), 'a file that is not JSON is reported');
t.equal((await told()).length, 2, 'to the person too');
t.equal(await shown('Bold', 'Format'), '⌘B', 'and the defaults hold');

// Without the file, everything is as the app comes.
await write(null);
t.equal([(await t.call('test.keys')).problems, await shown('Read Mode', 'View'), await shown('New', 'File')], [[], '⌃⇧R', '⌘N'], 'with the file gone the defaults are back');
t.equal((await told()).length, 2, 'and nothing more is said');

// --- modes -----------------------------------------------------------------------------------------

// A mode has keys of its own, looked up before the ones that hold everywhere.
const ran = [];
for (const name of ['test.left', 'test.top', 'test.insert', 'test.down', 'test.escape']) commands.register(name, () => ran.push(name));
commands.register('test.insert', () => keys.setMode('insert'));
const unbound = [];
keys.defineMode('custom', { typing: false, unbound: (chord) => void unbound.push(chord) });
keys.keymap.addDefaults('custom', { 'test.left': ['h'], 'test.top': ['g g'], 'test.insert': ['i'] });
await fresh();
await t.type('h');
t.equal(html(), '<p>One plhain word here.</p>', 'in insert, a letter is written');
keys.setMode('custom');
t.equal([keys.mode, document.documentElement.dataset.keys], ['custom', 'custom'], 'the mode is set, and the page says so');
await t.type('h');
t.equal([ran.splice(0), html()], [['test.left'], '<p>One plhain word here.</p>'], 'in the mode, h runs its command and writes nothing');
// Whoever shows a key that is part-way is told when it begins and when it ends.
const heard = [];
const stopHearing = keys.on(() => heard.push(keys.keymap.pending));
await t.type('g');
t.equal([keys.keymap.pending, ran.length, heard.splice(0)], ['g', 0, ['g']], 'g waits for what comes next, and the listeners hear of it');
await t.type('g');
t.equal([ran.splice(0), keys.keymap.pending, heard.splice(0)], [['test.top'], '', ['']], 'g g runs its command, and they hear that it is over');
await t.type('g');
await t.type('x');
t.equal([heard.splice(0), ran.length], [['g', ''], 0], 'as they do when it comes to nothing');
await t.type('h');
t.equal([heard.splice(0), ran.splice(0)], [[], ['test.left']], 'a key that is whole in one press tells them nothing');
stopHearing();
unbound.splice(0);
await t.type('x');
await t.key('Backspace');
t.equal([unbound.splice(0), html()], [['x', 'Backspace'], '<p>One plhain word here.</p>'], 'a key with no command is offered to the mode, and not written');
await t.key('b', { ctrl: true });
t.equal(html(), '<p>One <strong>plhain</strong> word here.</p>', 'the keys that hold everywhere still do');
// What is open over the page has its keys first: with Escape and an arrow bound in the mode,
// a press does the one thing, and the mode's command does not run behind it.
keys.keymap.addDefaults('custom', { 'test.down': ['Down'], 'test.escape': ['Escape'] });
keys.load((await t.call('test.keys')).text);
await t.key('ArrowDown');
await t.key('Escape');
t.equal(ran.splice(0), ['test.down', 'test.escape'], 'with nothing open, Down and Escape are the mode’s');
{
  const menu = document.getElementById('menu');
  const word = editor.root.querySelector('strong').getBoundingClientRect();
  editor.root.querySelector('strong').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: word.left + 4, clientY: word.top + 4, button: 2 }));
  const isOpen = () => window.writeOn.menu.isOpen();
  await t.until(isOpen, 1500, 'the context menu to open');
  const lit = () => [...menu.querySelectorAll('.item')].findIndex((row) => row.classList.contains('is-current'));
  const before = lit();
  await t.key('ArrowDown');
  t.assert(isOpen() && lit() !== before, 'Down moves along the open menu');
  t.equal(ran.splice(0), [], 'and does not run the mode’s command as well');
  await t.key('Escape');
  t.equal([isOpen(), ran.splice(0)], [false, []], 'Escape closes the menu, and that is all it does');
  commands.run('shortcuts');
  const carded = () => document.body.classList.contains('is-card');
  await t.until(carded, 1500, 'the card to open');
  await t.key('Escape');
  t.equal([carded(), ran.splice(0)], [false, []], 'the same with a card open');
  editor.focus();
  await t.key('Escape');
  t.equal(ran.splice(0), ['test.escape'], 'and with both gone the key is the mode’s again');
}
// A field of its own is written in, whatever the mode.
ui.set({ overflow: true });
await t.settle();
document.querySelector('#overflow textarea').focus();
await t.type('hi');
t.equal([editor.overflow, ran.length], ['hi', 0], 'Overflow is written in as ever');
editor.focus();
editor.select({ block: 0, offset: 0 });
await t.settle();
await t.type('i');
t.equal(keys.mode, 'insert', 'i goes back to insert');
await t.type('i');
t.assert(html().includes('iOne'), 'where it is a letter again');
