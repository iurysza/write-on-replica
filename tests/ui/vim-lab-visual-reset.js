// launch: --setting vim=true --setting read=false
// Vim's mode machine keeps its own state: the Lab's scan restarting ends visual mode through
// Vim, so no stale selection is left behind NORMAL (C1); a waiting operator does not survive
// an undo (S2); two insert sessions are two undo steps (S4); and an input method cannot
// write into the text in normal mode (S1).
const { editor, ui, lab, keys, vim } = window.writeOn;
ui.set({ read: false, vim: true });
await document.fonts.ready;

const $ = (s) => document.querySelector(s);
const menu = $('#labmenu');
const shown = (node) => getComputedStyle(node).visibility === 'visible';
const textOf = (i) => editor.blocks[i].runs.map((r) => r.text).join('');
const waitMenuOpen = () => t.until(() => ui.get('lab') && menu.getAnimations({ subtree: false }).length === 0, 1500, 'the Lab menu to open');
const waitMenuClosed = () => t.until(() => !ui.get('lab') && !shown(menu), 1500, 'the Lab menu to close');

const P1 = 'Our first paragraph, in my view, has really quite a lot of padding in it today.';
const P2 = 'Keep what earns its place and nothing else.';
const DOC = `<p><br></p><p># Vim reset test</p><p><br></p><p>${P1}</p><p><br></p><p>${P2}</p>`;

const load = async () => {
  lab.dismiss();
  editor.setState({ html: DOC, groups: {}, overflow: '' });
  await t.settle();
  editor.focus();
  editor.select({ block: 3, offset: 0 });
  await t.settle();
  t.equal(vim.mode(), 'normal', 'Vim is in normal mode after loading');
};

// --- C1: the Lab's scan restarting ends visual mode through Vim ----------------------------------

await load();
await t.call('test.ai', { set: { chunks: [JSON.stringify({ marks: [{ n: 1, text: 'really quite', reason: 'Two hedges.' }] })], firstMs: 0, everyMs: 10, hold: true } });
await t.chord('Cmd+K');
await waitMenuOpen();
const row = [...menu.querySelectorAll('.row')].find((node) => node.querySelector('.label')?.textContent === 'Mark hedges and filler');
if (!t.assert(row, 'the Lab menu has "Mark hedges and filler"')) return;
await t.click(...t.center(row));
await waitMenuClosed();
await t.until(() => lab.pass() === 'reading', 1500, 'the marking pass is reading');
editor.focus();
editor.select({ block: 3, offset: 0 });
await t.settle();
await t.key('v');
await t.key('l');
await t.key('l');
t.equal([vim.mode(), vim.visual()?.cursor], ['visual', { block: 3, offset: 2 }], 'v l l makes a visual selection while the pass reads');

// The window changing size restarts the scan (lab.js startSweep).
window.dispatchEvent(new Event('resize'));
await t.settle();
t.equal([vim.mode(), keys.mode, vim.visual(), vim.state().kind], ['normal', 'normal', null, 'normal'], 'the scan restarting leaves visual mode through Vim: no selection survives');
t.equal(document.documentElement.dataset.visualKind, undefined, 'the page no longer says a visual selection shows');

await t.key('d');
t.equal([textOf(3), vim.pending()], [P1, 'd'], 'd then waits for a motion and deletes nothing at once');
await t.key('Escape');
t.equal(vim.pending(), '', 'Escape clears the waiting d');
await t.call('test.ai', { release: true });
await t.until(() => lab.pass() !== 'reading', 4000, 'the pass finishes reading');
lab.dismiss();
await t.settle();

// Any setMode from outside Vim reconciles too.
editor.focus();
editor.select({ block: 3, offset: 0 });
await t.key('v');
await t.key('l');
t.equal(vim.mode(), 'visual', 'back in visual mode');
keys.setMode('normal');
await t.settle();
t.equal([vim.visual(), vim.state().kind], [null, 'normal'], 'a bare keys.setMode("normal") ends visual mode in Vim as well');
await t.key('x');
t.equal(textOf(3), P1.slice(1), 'x deletes one character at the caret, not an old selection');
await t.chord('Cmd+Z');
await t.settle();

// --- Escape ends a chord prefix (g) in Vim ------------------------------------------------------

await load();
await t.key('g');
t.equal(vim.pending(), 'g', 'g waits for its second key');
await t.key('Escape');
t.equal([vim.pending(), keys.keymap.pending], ['', ''], 'Escape after g ends the prefix');

// --- S2: a waiting operator does not survive an undo --------------------------------------------

await load();
await t.key('x');
t.equal(textOf(3), P1.slice(1), 'x deletes a character, to have something to undo');
editor.select({ block: 3, offset: 0 });
await t.key('d');
t.equal(vim.pending(), 'd', 'd waits for a motion');
await t.chord('Cmd+Z');
await t.settle();
t.equal([textOf(3), vim.pending()], [P1, ''], 'the undo restores the text and clears the waiting d');
editor.select({ block: 3, offset: 0 });
await t.key('w');
t.equal(textOf(3), P1, 'w after the undo moves, it deletes nothing');

// --- S4: two insert sessions are two undo steps -------------------------------------------------

await load();
editor.select({ block: 5, offset: 0 });
await t.key('i');
t.equal(vim.mode(), 'insert', 'i enters insert mode');
await t.type('abc');
await t.key('Escape');
await t.key('a');
await t.type('def');
await t.key('Escape');
t.equal(textOf(5), `abcdef${P2}`, 'both sessions typed');
await t.key('u');
t.equal(textOf(5), `abc${P2}`, 'u undoes only the second session');
await t.key('u');
t.equal(textOf(5), P2, 'u again undoes the first');

// --- S1: an input method writes nothing in normal mode ------------------------------------------

await load();
t.equal([keys.typing, vim.mode()], [false, 'normal'], 'normal mode does not type');
const before = editor.getState().html;
const p = editor.blockElement(3);
editor.root.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true, data: '' }));
t.equal(editor.editSession(), 'composing', 'the editor knows an input method is composing');
p.firstChild.data = `\u00e9${p.firstChild.data}`; // what the input method put in the page
editor.root.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '\u00e9' }));
editor.root.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertFromComposition', data: '\u00e9' }));
await t.settle();
t.equal([editor.getState().html, textOf(3), editor.editSession()], [before, P1, 'idle'], 'the composed text is not taken into the document');
t.equal(editor.blockElement(3).textContent, P1, 'and the page shows the document again');
const refused = new InputEvent('beforeinput', { bubbles: true, cancelable: true, inputType: 'insertText', data: 'q' });
editor.root.dispatchEvent(refused);
t.equal(refused.defaultPrevented, true, 'a dead key or character palette cannot type in normal mode either');

// Insert mode still takes composed text.
await t.key('i');
const q = editor.blockElement(3);
editor.root.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true, data: '' }));
q.firstChild.data = `\u00e9${q.firstChild.data}`;
editor.root.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '\u00e9' }));
await t.settle();
t.equal(textOf(3), `\u00e9${P1}`, 'in insert mode the composed text is taken');
await t.key('Escape');
