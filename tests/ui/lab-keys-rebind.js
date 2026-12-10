// Lab keybindings in keybindings.json: rebinding lab, lab.apply, lab.walk and lab-walk mode keys,
// unbinding lab, native Tools menu and button badge updates, and fixed menu keys winning over
// user bindings on Ctrl+J / Ctrl+K.
const { editor, ui, lab, keys } = window.writeOn;
ui.set({ read: false });
await document.fonts.ready;

const $ = (s) => document.querySelector(s);
const menu = $('#labmenu');
const card = $('#labcard');
const shown = (node) => getComputedStyle(node).visibility === 'visible';
const html = () => editor.getState().html;
const litRows = () => [...menu.querySelectorAll('.row.is-current .label')].map((node) => node.textContent);
const cardButtons = () =>
  [...card.querySelectorAll('.actions button')].map((button) => [
    button.querySelector('.label')?.textContent ?? button.textContent,
    button.querySelector('.key')?.textContent ?? '',
  ]);
const waitMenuOpen = () => t.until(() => ui.get('lab') && menu.getAnimations({ subtree: false }).length === 0, 1500, 'the Lab menu to open');
const waitMenuClosed = () => t.until(() => !ui.get('lab') && !shown(menu), 1500, 'the Lab menu to close');
const writeKeys = async (text) => {
  let heard = false;
  const stop = keys.on(() => (heard = true));
  await t.call('test.keys', { text });
  await t.until(() => heard, 2000, 'the page to read keybindings.json');
  stop();
  await t.wait(50);
};
const labMenuKey = async () => (await t.call('test.menu', { path: ['Tools'] })).items.find((item) => item.title === 'The Lab')?.key;

const P1 = 'Teh first paragraph, in my view, has has a slip and really quite a lot of padding.';
const P2 = 'Keep what earns its place and honestly nothing else, then stop.';
const P3 = 'This extra paragraph gives the piece enough length for a slight trim to cut across both lines above without touching this sentence.';
const DOC = `<p><br></p><p># Lab rebind test</p><p><br></p><p>${P1}</p><p><br></p><p>${P2}</p><p><br></p><p>${P3}</p>`;
const SAID = [
  { s: 1, text: 'Teh first paragraph has has a slip and a lot of padding.', need: 5 },
  { s: 2, text: 'Keep what earns its place and nothing else.', need: 5 },
  { s: 3, text: P3, need: 5 },
];

editor.setState({ html: DOC, groups: {}, overflow: '' });
await t.settle();
editor.focus();
editor.select({ block: 3, offset: 10 });
await t.settle();
const before = html();

// --- Rebind lab, lab.apply, lab.walk, and lab-walk mode keys --------------------------------------

await writeKeys(`{
  "keys": {
    "lab": ["Ctrl+L"],
    "lab.apply": ["Ctrl+G"],
    "lab.walk": ["Ctrl+W"]
  },
  "modes": {
    "lab-walk": {
      "lab.ghost": ["x"]
    }
  }
}`);

t.equal([$('#lab').dataset.tip, await labMenuKey()], ['Ctrl+L', '⌃L'], 'tooltip and Tools ▸ The Lab follow the rebinding');
await t.chord('Cmd+K');
await t.wait(100);
t.equal(ui.get('lab'), false, 'old Cmd+K no longer opens the Lab');
await t.chord('Ctrl+L');
await waitMenuOpen();
t.equal(ui.get('lab'), true, 'rebound Ctrl+L opens the Lab');
await t.chord('Ctrl+L');
await waitMenuClosed();
t.equal(ui.get('lab'), false, 'rebound Ctrl+L closes the Lab');

await t.call('test.ai', { set: { chunks: [JSON.stringify({ sentences: SAID })], firstMs: 10, everyMs: 10 } });
await t.chord('Ctrl+L');
await waitMenuOpen();
await t.key('Tab');
await t.key('Enter');
await waitMenuClosed();
await t.until(() => lab.pass() === 'proposal', 4000, 'trim proposal with custom keys');
t.equal(cardButtons(), [['Ghost all', '⌃G'], ['Walk through', '⌃W'], ['Cancel', 'Esc']], 'proposal card badges reflect keybindings.json');

await t.chord('Ctrl+W');
t.equal(lab.pass(), 'walking', 'rebound Ctrl+W starts walkthrough');
t.equal(cardButtons()[0], ['Ghost', 'x'], 'walkthrough Ghost badge reflects rebound mode key');
await t.type('x');
t.equal(editor.root.querySelectorAll('[data-trim].is-ghosted').length, 1, 'rebound x ghosts in walkthrough');
await t.type('c');
t.equal(lab.pass(), null, 'c still cancels');

// --- Unbinding lab removes its key cleanly --------------------------------------------------------

await writeKeys('{ "keys": { "lab": [] } }');
t.equal([$('#lab').dataset.tip ?? null, await labMenuKey()], [null, ''], 'unbinding lab clears its tooltip and native menu key');
await t.chord('Cmd+K');
await t.wait(100);
t.equal(ui.get('lab'), false, 'Cmd+K does nothing when lab is unbound');

// --- Fixed menu Ctrl+J / Ctrl+K win over global user bindings while the menu is open --------------

await writeKeys('{ "keys": { "lab": ["Cmd+K"], "bold": ["Ctrl+K"], "stash": ["Ctrl+J"] } }');
editor.focus();
editor.select({ block: 3, offset: 4 }, { block: 3, offset: 9 });
await t.settle();
await t.chord('Cmd+K');
await waitMenuOpen();
await t.chord('Ctrl+J');
await t.chord('Ctrl+K');
await t.chord('Ctrl+J');
t.equal([ui.get('lab'), litRows()], [true, ['Fix punctuation and typos']], 'Ctrl+J/K navigate the menu even when bound to global commands');
await t.key('Escape');
await waitMenuClosed();
t.same(html(), before, 'global bold/stash bound to Ctrl+J/K did not fire while the menu was open');

await writeKeys(null);
