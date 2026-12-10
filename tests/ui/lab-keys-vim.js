// Keyboard-driven Lab with Vim mode ON (normal, insert, visual, and pending keys):
// menu keys stay isolated, Escape goes to Vim first when a pass is out (leaving insert, visual,
// or clearing a pending key) and dismisses the pass only from plain normal mode, and walk keys
// run without triggering Vim commands.
const { editor, ui, lab, keys, vim } = window.writeOn;
ui.set({ read: false, vim: true });
await document.fonts.ready;

const $ = (s) => document.querySelector(s);
const menu = $('#labmenu');
const card = $('#labcard');
const shown = (node) => getComputedStyle(node).visibility === 'visible';
const html = () => editor.getState().html;
const textOf = (i) => editor.blocks[i].runs.map((r) => r.text).join('');
const waitMenuOpen = () => t.until(() => ui.get('lab') && menu.getAnimations({ subtree: false }).length === 0, 1500, 'the Lab menu to open');
const waitMenuClosed = () => t.until(() => !ui.get('lab') && !shown(menu), 1500, 'the Lab menu to close');

const P1 = 'Teh first paragraph, in my view, has has a slip and really quite a lot of padding.';
const P2 = 'Keep what earns its place and honestly nothing else, then stop.';
const P3 = [
  'This extra paragraph gives the piece enough length that a ten percent trim takes all four cuts across the two paragraphs above.',
  'Nothing in these sentences is cut at the lightest level because every word here carries weight.',
  'Keeping the rest of the piece steady makes the walkthrough count predictable from first cut to last.',
];
const DOC = `<p><br></p><p># Lab Vim test</p><p><br></p><p>${P1}</p><p><br></p><p>${P2}</p><p><br></p><p>${P3.join(' ')}</p>`;
const SAID = [
  { s: 1, text: 'Teh first paragraph has has a slip and a lot of padding.', need: 5 },
  { s: 2, text: 'Keep what earns its place and nothing else.', need: 5 },
  ...P3.map((text, i) => ({ s: i + 3, text, need: 5 })),
];
const MARKS = {
  marks: [
    { n: 1, text: 'really quite', reason: 'Two hedges in a row.' },
    { n: 2, text: 'then stop', reason: 'Repeats the point.' },
  ],
};
const FIXES = {
  fixes: [
    { n: 2, find: 'Teh', replace: 'The', reason: 'Misspelled.' },
    { n: 2, find: 'has has', replace: 'has', reason: 'Said twice.' },
  ],
};

const load = async () => {
  lab.dismiss();
  lab.forget();
  editor.setState({ html: DOC, groups: {}, overflow: '' });
  await t.settle();
  keys.setMode('normal');
  editor.focus();
  editor.select({ block: 3, offset: 10 });
  await t.settle();
};
await load();
const before = html();

// --- Menu in normal and insert modes --------------------------------------------------------------

t.equal(keys.mode, 'normal', 'Vim starts in normal mode');
await t.chord('Cmd+K');
await waitMenuOpen();
await t.chord('Ctrl+J');
await t.chord('Ctrl+K');
await t.key('Tab');
await t.key('Escape');
await waitMenuClosed();
t.equal([keys.mode, vim.pending(), editor.selection()?.start], ['normal', '', { block: 3, offset: 10 }], 'menu keys in normal mode leave mode and caret intact');
t.same(html(), before, 'no text changed in Vim normal mode');

await t.type('i');
t.equal(keys.mode, 'insert', 'i enters Vim insert mode');
await t.chord('Cmd+K');
await waitMenuOpen();
await t.chord('Ctrl+K');
await t.key('Tab');
await t.key('Escape');
await waitMenuClosed();
t.equal([keys.mode, editor.selection()?.start], ['insert', { block: 3, offset: 10 }], 'Escape closes the menu from insert mode without entering normal mode');
t.same(html(), before, 'Ctrl+K and Tab did not touch the text in Vim insert mode');
await t.key('Escape');
t.equal(keys.mode, 'normal', 'next Escape returns to normal mode');

// --- Escape priority with a pass out: insert, visual, and pending keys ----------------------------

// 1. Marks proposal out + Vim insert mode: first Escape leaves insert, second dismisses marks.
await t.call('test.ai', { set: { chunks: [JSON.stringify(MARKS)], firstMs: 10, everyMs: 10 } });
await t.chord('Cmd+K');
await waitMenuOpen();
await t.chord('Ctrl+K');
await t.key('Enter');
await waitMenuClosed();
await t.until(() => lab.pass() === 'proposal', 4000, 'marks proposal');
await t.type('i');
t.equal(keys.mode, 'insert', 'entered insert mode while marks are out');
await t.type('zz');
t.assert(textOf(3).includes('Teh firstzz paragraph'), 'can still edit while marks are out');
await t.key('Escape');
t.equal([keys.mode, lab.pass()], ['normal', 'proposal'], 'first Escape in insert mode returns to normal and keeps the marks');
await t.key('Escape');
t.equal([keys.mode, lab.pass(), shown(card)], ['normal', null, false], 'second Escape from plain normal mode dismisses the marks');
await load();

// 2. Trim proposal out + Vim visual mode: first Escape leaves visual, second dismisses trim.
await t.call('test.ai', { set: { chunks: [JSON.stringify({ sentences: SAID })], firstMs: 10, everyMs: 10 } });
await t.chord('Cmd+K');
await waitMenuOpen();
await t.key('Tab');
await t.key('Enter');
await waitMenuClosed();
await t.until(() => lab.pass() === 'proposal', 4000, 'trim proposal');
await t.type('vw');
t.equal(keys.mode, 'visual', 'entered visual mode with trim proposal out');
await t.key('Escape');
t.equal([keys.mode, lab.pass()], ['normal', 'proposal'], 'first Escape in visual mode returns to normal and keeps the trim');

// 3. Pending operator (d) and pending sequence (g): first Escape cancels pending, keeping the trim.
await t.type('d');
t.equal(vim.pending(), 'd', 'd is pending');
await t.key('Escape');
t.equal([keys.mode, vim.pending(), lab.pass()], ['normal', '', 'proposal'], 'Escape cancels pending d without dismissing the trim');
await t.type('g');
t.equal(vim.pending(), 'g', 'g is pending');
await t.key('Escape');
t.equal([keys.mode, vim.pending(), lab.pass()], ['normal', '', 'proposal'], 'Escape cancels pending g without dismissing the trim');
await t.key('Escape');
t.equal([keys.mode, lab.pass(), shown(card)], ['normal', null, false], 'Escape from plain normal mode dismisses the trim');

// --- Walkthroughs in Vim mode (starting from visual mode, and typos walkthrough) ------------------

await t.type('vw');
t.equal(keys.mode, 'visual', 'visual selection before Cmd+K');
await t.chord('Cmd+K');
await waitMenuOpen();
await t.key('Tab');
await t.key('Enter');
await waitMenuClosed();
await t.until(() => lab.pass() === 'proposal', 4000, 'trim proposal from visual mode');
await t.chord('Cmd+Shift+Enter');
t.equal([lab.pass(), keys.mode], ['walking', 'normal'], 'trim walkthrough starts in normal mode');
await t.type('g');
t.equal([lab.pass(), vim.pending(), editor.root.querySelectorAll('[data-trim].is-ghosted').length], ['walking', '', 1], 'g ghosts without starting Vim gg');
await t.type('r');
t.equal([lab.pass(), editor.root.querySelectorAll('[data-trim].is-kept').length], ['walking', 1], 'r revives in Vim mode');
await t.type('n');
t.equal(lab.pass(), 'walking', 'n skips to the next cut');
await t.key('Escape');
t.equal([keys.mode, lab.pass()], ['normal', 'proposal'], 'first Escape exits walkthrough to summary and stays in normal mode');
await t.key('Escape');
t.equal([keys.mode, lab.pass(), shown(card)], ['normal', null, false], 'second Escape dismisses summary and stays in normal mode');
t.same(html(), before, 'Vim trim walkthrough left text unchanged');

// Typos walkthrough in Vim normal mode: f and k run without Vim side effects.
await t.call('test.ai', { set: { chunks: [JSON.stringify(FIXES)], firstMs: 10, everyMs: 10 } });
await t.chord('Cmd+K');
await waitMenuOpen();
await t.chord('Ctrl+J');
await t.key('Enter');
await waitMenuClosed();
await t.until(() => lab.pass() === 'proposal', 4000, 'typos proposal in Vim mode');
await t.chord('Cmd+Shift+Enter');
await t.type('k');
t.equal([lab.pass(), keys.mode, vim.pending(), textOf(3).startsWith('Teh')], ['walking', 'normal', '', true], 'k keeps the first typo instead of moving up in Vim');
await t.type('f');
t.equal([lab.pass(), keys.mode, textOf(3).includes('has a slip')], [null, 'normal', true], 'f fixes the last typo and finishes cleanly');

ui.set({ vim: false });
await t.settle();
