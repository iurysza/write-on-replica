// Tab in the text, Vim mode off: it writes a tab character, in place of a selection if there
// is one, as a step of its own to undo, and the keyboard stays in the text. Shift+Tab writes
// nothing and stays too. Outside the text (the panel, Overflow, the Markdown view, a card, a
// button) both are left to the browser, which moves to another control. The tab is in the
// saved file, comes back when the file is opened, shows in the Markdown view and is copied.
const { editor, ui, keys, commands } = window.writeOn;
const { serialize } = await import('./dist/modules/doc/format.js');
ui.set({ read: false });
await document.fonts.ready;

const text = (block) => editor.blocks[block].runs.map((r) => r.text).join('');
const inText = () => document.activeElement === editor.root;
const answer = (...answers) => t.call('test.dialogs', { answers });
const onDisk = async (name) => (await t.call('test.readFile', { name })).text;
const fresh = async (offset = 0) => {
  editor.setState({ html: '<p>One two three.</p><p>Second line.</p>', groups: {}, overflow: 'Spare note.' });
  await t.settle();
  editor.focus();
  editor.select({ block: 0, offset });
  await t.settle();
};
/** Presses a key and says whether it was kept from the browser. */
const kept = async (key, options) => {
  let prevented = null;
  const see = (event) => (prevented = event.defaultPrevented);
  document.addEventListener('keydown', see);
  await t.key(key, options);
  document.removeEventListener('keydown', see);
  return prevented ?? true; // a key that a command took is stopped before it gets here
};

t.equal([ui.get('vim'), keys.mode], [false, 'insert'], 'Vim mode is off');
t.equal([keys.keymap.keysFor('text.tab'), keys.keymap.keysFor('text.tabBack')], [['Tab'], ['Shift+Tab']], 'Tab and Shift+Tab are the keys of two commands');

// --- opened, saved, shown as Markdown, copied ---------------------------------------------------

// First, in the window as it opens: a file opens in it only while nothing has been written.
{
  const { parse } = await import('./dist/modules/doc/format.js');
  const base64 = (value) => btoa(String.fromCharCode(...new TextEncoder().encode(value)));
  const TEXT = '\tA line that begins with a tab.\nA tab\tin the middle.\nPlain.\n';
  const SAVED = TEXT.replace('Plain.\n', 'Plain.\tend\n');
  await t.writeFile('tabs.md', base64(TEXT));
  await answer({ open: ['tabs.md'] });
  await t.key('o', { ctrl: true });
  await t.until(() => text(0) === '\tA line that begins with a tab.', 3000, 'the file to be opened');
  t.equal([text(0), text(1), text(2)], ['\tA line that begins with a tab.', 'A tab\tin the middle.', 'Plain.'], 'a file with tabs in it opens with every tab where it was');
  await t.hover(700, 700);
  await t.snap('tabs');

  editor.focus();
  editor.select({ block: 2, offset: 6 });
  await t.settle();
  await t.key('Tab');
  await t.type('end');
  t.equal(text(2), 'Plain.\tend', 'a tab typed, and a word after it');
  t.same(serialize(editor.getState()), SAVED, 'the file to be saved has the three tabs');
  await t.key('s', { ctrl: true });
  await t.until(async () => (await onDisk('tabs.md')) === SAVED, 3000, 'the file on disk to have them');
  t.equal(parse(await onDisk('tabs.md')).state.html, editor.getState().html, 'and read back from disk it is the document, tab for tab');

  commands.run('source');
  await t.settle();
  const card = document.getElementById('source');
  const body = card.querySelector('.body');
  const tab = (name) => [...card.querySelectorAll('.tab')].find((node) => node.textContent === name);
  const shown = () => [...body.querySelectorAll('.line')].map((line) => line.textContent).join('\n');
  t.assert(ui.get('source'), 'the Markdown view is open');
  await t.click(...t.center(tab('Markdown')));
  t.same(shown(), SAVED.trimEnd(), 'the Markdown view shows the piece with its tabs');
  t.equal(getComputedStyle(body).tabSize, '4', 'four characters wide there too');
  await t.snap('tabs-as-markdown');
  await t.click(...t.center(card.querySelector('.copy')));
  t.same((await t.call('test.clipboard')).text, SAVED.trimEnd(), 'Copy copies them');
  body.focus();
  t.equal([await kept('Tab'), ui.get('source')], [false, true], 'and Tab in the Markdown view is left to the browser');
  await t.key('Escape');
  await t.settle();

  // Copied out of the text itself.
  editor.focus();
  editor.select({ block: 1, offset: 0 }, { block: 1, offset: 20 });
  await t.settle();
  const copied = new DataTransfer();
  editor.root.dispatchEvent(new ClipboardEvent('copy', { clipboardData: copied, bubbles: true, cancelable: true }));
  t.equal(copied.getData('text/plain'), 'A tab\tin the middle.', 'a line copied from the text has its tab');
  editor.select({ block: 0, offset: 0 }, { block: 0, offset: 7 });
  const first = new DataTransfer();
  editor.root.dispatchEvent(new ClipboardEvent('copy', { clipboardData: first, bubbles: true, cancelable: true }));
  t.equal(first.getData('text/plain'), '\tA line', 'and a tab that begins a line');
}

// --- Tab writes a tab ---------------------------------------------------------------------------

await fresh(0);
await t.key('Tab');
t.equal([text(0), editor.selection().start, inText()], ['\tOne two three.', { block: 0, offset: 1 }, true], 'Tab at the start of a line writes a tab, the caret after it, the keyboard still in the text');
await t.type('x');
t.equal(text(0), '\txOne two three.', 'and typing goes on after it');
await fresh(3);
await t.key('Tab');
await t.key('Tab');
t.equal([text(0), editor.selection().start.offset], ['One\t\t two three.', 5], 'in the middle of a line, twice: two tabs');
await t.key('z', { meta: true });
t.equal(text(0), 'One\t two three.', 'one undo takes one tab away');
await t.key('z', { meta: true });
t.equal([text(0), editor.canUndo], ['One two three.', false], 'and another the other: each tab is a step of its own');
await t.key('z', { meta: true, shift: true });
t.equal(text(0), 'One\t two three.', 'redo puts it back');

// Typed letters, then a tab: the tab is not one step with the letters.
await fresh(3);
await t.type('ab');
await t.key('Tab');
t.equal(text(0), 'Oneab\t two three.', 'letters, then a tab');
await t.key('z', { meta: true });
t.equal(text(0), 'Oneab two three.', 'undo takes the tab and leaves the letters');

// A selection is replaced, as typing replaces it.
await fresh(0);
editor.select({ block: 0, offset: 4 }, { block: 0, offset: 7 });
await t.settle();
await t.key('Tab');
t.equal([text(0), editor.selection().collapsed, editor.selection().start.offset], ['One \t three.', true, 5], 'with text selected, the tab takes its place');
await t.key('z', { meta: true });
t.equal(text(0), 'One two three.', 'and one undo brings the text back');
editor.select({ block: 0, offset: 4 }, { block: 1, offset: 6 });
await t.settle();
await t.key('Tab');
t.equal([editor.blocks.length, text(0)], [1, 'One \t line.'], 'a selection over two paragraphs too');
await t.key('z', { meta: true });
t.equal([editor.blocks.length, text(1)], [2, 'Second line.'], 'undone in one');

// --- Shift+Tab ----------------------------------------------------------------------------------

await fresh(3);
{
  const was = editor.getState().html;
  t.equal([await kept('Tab', { shift: true }), editor.getState().html, inText(), editor.selection().start.offset, editor.canUndo], [true, was, true, 3, false], 'Shift+Tab writes nothing, and the keyboard and the caret stay where they are');
}

// --- how wide it is -----------------------------------------------------------------------------

await fresh(0);
{
  const one = editor.rangeFor(0, 0, 1).getBoundingClientRect().width; // a character of the text
  await t.key('Tab');
  t.equal(getComputedStyle(editor.root).tabSize, '4', 'a tab is four characters wide');
  t.near(editor.rangeFor(0, 1, 2).getBoundingClientRect().left - editor.rangeFor(0, 0, 1).getBoundingClientRect().left, 4 * one, 0.5, 'at the start of a line the text begins four characters in');
  await fresh(3);
  const before = editor.rangeFor(0, 3, 4).getBoundingClientRect().left;
  await t.key('Tab');
  t.near(editor.rangeFor(0, 4, 5).getBoundingClientRect().left - before, one, 0.5, 'after three characters it goes to the next stop: one character on');
}

// --- outside the text, Tab is the browser's -----------------------------------------------------

await fresh(4);
await t.key('a', { ctrl: true, shift: true });
t.assert(ui.get('panel') && document.activeElement.closest('#panel'), 'the panel has the keyboard');
{
  const row = document.activeElement;
  t.equal([await kept('Tab'), row.textContent.includes('\t'), text(0)], [false, false, 'One two three.'], 'in a row of the panel Tab is left to the browser, and writes no tab anywhere');
  row.focus();
  t.equal(await kept('Tab', { shift: true }), false, 'and Shift+Tab');
}
await t.key('Escape');
if (ui.get('panel')) await t.key('Escape');
await t.settle();
ui.set({ overflow: true });
await t.settle();
{
  const field = document.querySelector('#overflow textarea, #overflow [contenteditable]');
  field.focus();
  await t.settle();
  t.equal([await kept('Tab'), editor.overflow], [false, 'Spare note.'], 'in Overflow too');
  field.focus();
  t.equal(await kept('Tab', { shift: true }), false, 'both ways');
}
ui.set({ overflow: false });
await t.settle();
document.getElementById('open-shortcuts').focus();
t.equal(await kept('Tab'), false, 'and on a button');
editor.focus();
editor.select({ block: 0, offset: 0 });
await t.settle();
commands.run('shortcuts');
await t.settle();
t.equal([document.body.classList.contains('is-card'), await kept('Tab'), text(0)], [true, false, 'One two three.'], 'behind a card, Tab writes nothing in the text');
t.assert(![...document.querySelectorAll('#card .shortcut .keys')].some((node) => /^(Shift\+)?Tab$/.test(node.textContent)), 'the card of shortcuts has no row for Tab: it is typing, like Return');
await t.key('Escape');
await t.settle();

// --- something open over the text: Tab writes nothing behind it ---------------------------------

// The Lab's menu and the Markdown view open without taking the keyboard out of the text.
// Only what happens to the text is checked here: what Tab does in the menu is the menu's.
for (const [name, command, isOpen] of [
  ['the Lab menu', 'lab', () => ui.get('lab')],
  ['the Markdown view', 'source', () => ui.get('source')],
]) {
  await fresh(3);
  commands.run(command);
  await t.settle();
  editor.focus();
  await t.settle();
  const was = editor.getState().html;
  t.assert(isOpen() && inText(), `${name} is open, and the keyboard is still in the text`);
  await t.key('Tab');
  await t.settle();
  t.equal([editor.getState().html, editor.canUndo], [was, false], `with ${name} open, Tab writes nothing in the text behind it`);
  await t.key('Tab', { shift: true });
  await t.settle();
  t.equal([editor.getState().html, editor.canUndo], [was, false], 'and Shift+Tab nothing either');
  if (isOpen()) commands.run(command);
  await t.settle();
  t.assert(!isOpen(), `${name} is closed again`);
}
editor.focus();
await t.settle();

// --- read mode: the text is still the text ------------------------------------------------------

ui.set({ read: true });
await t.settle();
editor.focus();
editor.select({ block: 0, offset: 3 });
await t.settle();
await t.key('Tab');
t.equal([text(0), inText(), ui.get('read')], ['One\t two three.', true, true], 'in read mode Tab writes a tab, as any key writes there');
ui.set({ read: false });

// --- the keys are the person's to change --------------------------------------------------------

{
  let heard = false;
  const stop = keys.on(() => (heard = true));
  await t.call('test.keys', { text: '{ "keys": { "text.tab": [], "text.tabBack": [] } }' });
  await t.until(() => heard, 2000, 'the page to read the keys again');
  stop();
  await fresh(3);
  t.equal([await kept('Tab'), text(0)], [false, 'One two three.'], 'with no key for the command, Tab is the browser’s again and writes nothing');
}
