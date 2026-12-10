// One modal overlay at a time (doc/overlays.js), and held printable keys (keys/held-keys.js).
// C2: a card or the source view opened from the menu bar over the palette closes the palette,
// so Escape leaves Vim Normal mode in charge and `x` writes nothing. C3: a card over the
// source view closes it, so Escape from the card never leaves typing behind the source view.
// C4 and S3: a keybinding reload writes held keys; a new document drops them.
const { editor, ui, keys, cards, source, palette, vim, overlays } = window.writeOn;
ui.set({ read: false });
await document.fonts.ready;

const DOC = '<p>One plain sentence to test overlays on.</p>';
const html = () => editor.getState().html;
const text = () => editor.blocks.map((block) => block.runs.map((run) => run.text).join('')).join('\n');
const fresh = async () => {
  editor.setState({ html: DOC, groups: {}, overflow: '' });
  await t.settle();
  editor.focus();
  editor.select({ block: 0, offset: 4 });
  await t.settle();
};
const waitPalette = () => t.until(() => ui.get('palette'), 1500, 'palette to open');

// --- C2: a card over the palette ---------------------------------------------------------------

ui.set({ vim: true });
await fresh();
await t.until(() => vim.mode() === 'normal', 1500, 'Vim normal mode');

for (const [command, what] of [
  ['shortcuts', 'the shortcuts card'],
  ['source', 'the source view'],
]) {
  await fresh();
  await t.chord('Cmd+P');
  await waitPalette();
  keys.perform(command); // as Help ▸ Keyboard Shortcuts or View ▸ Source does, from the menu bar
  await t.settle();
  t.equal(ui.get('palette'), false, `${what} closes the palette`);
  t.equal(command === 'shortcuts' ? cards.showing() : source.isOpen(), command === 'shortcuts' ? 'shortcuts' : true, `${what} is open`);
  t.equal(overlays.current().kind, command === 'shortcuts' ? 'card' : 'source', `the coordinator has ${what}`);
  await t.key('Escape');
  await t.settle();
  t.equal([cards.showing(), source.isOpen(), ui.get('palette')], [null, false, false], `Escape closes ${what} and nothing is left open`);
  t.equal(document.activeElement, editor.root, `after ${what}, the text has the keyboard`);
  t.equal(vim.mode(), 'normal', `after ${what}, Vim is still in normal mode`);
  const before = html();
  await t.key('l');
  await t.key('x');
  t.assert(!text().includes('x'), `after ${what}, x in normal mode types no x (${text()})`);
  t.assert(html() !== before, `after ${what}, x in normal mode deletes a character`);
}

// The Lab menu over the palette too.
await fresh();
await t.chord('Cmd+P');
await waitPalette();
keys.perform('lab');
await t.settle();
t.equal([ui.get('palette'), ui.get('lab'), overlays.current().kind], [false, true, 'labMenu'], 'the Lab menu closes the palette');
await t.key('Escape');
await t.settle();
t.equal([ui.get('lab'), ui.get('palette')], [false, false], 'Escape closes the Lab menu and nothing is left open');

// Palette still keeps Visual mode across opening and closing (tests/ui/palette.js covers the rest).
await fresh();
await t.key('v');
await t.key('l');
t.equal(vim.mode(), 'visual', 'visual mode before the palette');
await t.chord('Cmd+P');
await waitPalette();
await t.key('Escape');
await t.settle();
t.equal(vim.mode(), 'visual', 'visual mode survives the palette');
await t.key('Escape');
ui.set({ vim: false });
await t.settle();

// --- C3: a card over the source view -----------------------------------------------------------

await fresh();
await t.chord('Ctrl+U');
await t.until(() => source.isOpen(), 1500, 'source view to open');
keys.perform('shortcuts');
await t.settle();
t.equal([source.isOpen(), cards.showing()], [false, 'shortcuts'], 'the card closes the source view');
await t.key('Escape');
await t.settle();
t.equal([source.isOpen(), cards.showing(), overlays.current().kind], [false, null, 'none'], 'Escape from the card leaves nothing open');
t.assert(!(ui.get('source') && document.activeElement === editor.root), 'the text never has the keyboard behind an open source view');

// Card closing while the source view is open (opened behind it some other way): no focus to the text.
await fresh();
cards.open('shortcuts');
await t.settle();
ui.set({ source: true }); // a flag alone, as a stray writer would leave it
editor.root.blur(); // the keyboard is not in the text while the card is up
await t.settle();
await t.key('Escape');
await t.settle();
t.assert(document.activeElement !== editor.root, 'a card closing over the source view does not focus the text');
ui.set({ source: false });
await t.settle();

// --- C4 and S3: held printable keys ------------------------------------------------------------

const custom = JSON.stringify({ modes: { insert: { undo: 'j k' } } });
await fresh();
keys.load(custom);
await t.settle();
editor.focus();
editor.select({ block: 0, offset: 3 });
await t.settle();
await t.key('j');
t.equal(keys.keymap.pending, 'j', 'j is held toward j k');
t.assert(!text().includes('j'), 'the held j is not written yet');
keys.load(custom); // keybindings.json changed while j is held
await t.settle();
t.assert(text().startsWith('Onej'), `the reload writes the held j (${text()})`);
t.equal(keys.keymap.pending, '', 'and forgets the prefix');
await t.wait(500);
t.equal((text().match(/j/g) ?? []).length, 1, 'the j is written once, not again when the timer would have fired');

await fresh();
editor.focus();
editor.select({ block: 0, offset: 3 });
await t.settle();
await t.key('j');
t.equal(keys.keymap.pending, 'j', 'j is held again');
editor.setState({ html: '<p>A brand new document.</p>', groups: {}, overflow: '' }); // a load-labelled change
await t.settle();
await t.wait(500);
t.equal(text(), 'A brand new document.', 'the held j never lands in the new document');
t.equal(keys.keymap.pending, '', 'and the prefix is forgotten');

keys.load((await t.call('test.keys')).text);
await t.settle();
palette.close();
