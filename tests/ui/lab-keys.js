// Keyboard-driven Lab flow: Cmd+K menu toggle, Ctrl+J/K and ArrowUp/Down row navigation,
// Tab/Shift+Tab trim-level navigation, Return to run, Escape at every stage, card & walkthrough
// keys with visible badges, Vim mode on (normal, insert, visual) and off, and keybindings.json.
const { editor, ui, lab, cards, keys } = window.writeOn;
ui.set({ read: false });
await document.fonts.ready;

const $ = (s) => document.querySelector(s);
const menu = $('#labmenu');
const card = $('#labcard');
const sheet = $('#card');
const shown = (node) => getComputedStyle(node).visibility === 'visible';
const html = () => editor.getState().html;
const textOf = (i) => editor.blocks[i].runs.map((r) => r.text).join('');
const rows = () => [...menu.querySelectorAll('.row')];
const levels = () => [...menu.querySelectorAll('.level')];
const litRows = () => rows().filter((row) => row.classList.contains('is-current')).map((row) => row.querySelector('.label').textContent);
const litLevels = () => levels().filter((level) => level.classList.contains('is-current')).map((level) => level.querySelector('.name').textContent);
const pendingLevel = () => levels().find((level) => level.classList.contains('is-pending'))?.querySelector('.name').textContent;
const cardButtons = () =>
  [...card.querySelectorAll('.actions button')].map((button) => [
    button.querySelector('.label')?.textContent ?? button.textContent,
    button.querySelector('.key')?.textContent ?? '',
  ]);
const faded = () => {
  const cuts = new Map();
  for (const span of editor.root.querySelectorAll('[data-trim]')) {
    if (span.classList.contains('is-kept')) continue;
    cuts.set(span.dataset.trim, (cuts.get(span.dataset.trim) ?? '') + span.textContent);
  }
  return [...cuts.values()];
};
const marked = () => {
  const marks = new Map();
  for (const span of editor.root.querySelectorAll('[data-mark]')) {
    marks.set(span.dataset.mark, (marks.get(span.dataset.mark) ?? '') + span.textContent);
  }
  return [...marks.values()];
};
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

const P1 = 'Teh first paragraph, in my view, has has a slip and really quite a lot of padding.';
const P2 = 'Keep what earns its place and honestly nothing else, then stop.';
const P3 = [
  'This extra paragraph gives the piece enough length that a ten percent trim takes all four cuts across the two paragraphs above.',
  'Nothing in these sentences is cut at the lightest level because every word here carries weight.',
  'Keeping the rest of the piece steady makes the walkthrough count predictable from first cut to last.',
];
const DOC = `<p><br></p><p># Lab keys test</p><p><br></p><p>${P1}</p><p><br></p><p>${P2}</p><p><br></p><p>${P3.join(' ')}</p>`;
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
    { n: 3, find: 'Keep', replace: 'Hold', reason: 'Test third fix.' },
  ],
};

const load = async () => {
  lab.dismiss();
  lab.forget();
  editor.setState({ html: DOC, groups: {}, overflow: 'Overflow note.' });
  await t.settle();
  editor.focus();
  editor.select({ block: 3, offset: 10 });
  await t.settle();
};
await load();
const before = html();

// --- Cmd+K opens and closes from anywhere, including Read mode and Overflow -----------------------

t.equal($('#lab').dataset.tip, 'Cmd+K', 'the LAB button shows Cmd+K as its tooltip');
{
  const tools = (await t.call('test.menu', { path: ['Tools'] })).items;
  t.equal(tools.find((item) => item.title === 'The Lab')?.key, '⌘K', 'Tools ▸ The Lab shows ⌘K');
}

// Open and toggle close with Cmd+K from the editor.
await t.chord('Cmd+K');
await waitMenuOpen();
t.equal([litRows(), litLevels(), pendingLevel()], [['The Lab guide…'], [], 'Original'], 'opening lights the guide row and marks Original as pending');
await t.chord('Cmd+K');
await waitMenuClosed();
t.equal([document.activeElement === editor.root, editor.selection()?.start], [true, { block: 3, offset: 10 }], 'Cmd+K closes the menu and keeps the caret in place');

// Open from Read mode: leaves read mode; Escape closes and restores the caret.
ui.set({ read: true });
await t.settle();
editor.focus();
editor.select({ block: 3, offset: 14 });
await t.settle();
await t.chord('Cmd+K');
await waitMenuOpen();
t.equal([ui.get('lab'), ui.get('read')], [true, false], 'Cmd+K opens the Lab and leaves read mode');
await t.key('Escape');
await waitMenuClosed();
t.equal([document.activeElement === editor.root, editor.selection()?.start], [true, { block: 3, offset: 14 }], 'Escape closes and puts the caret back where it was');

// Open from Overflow textarea: Cmd+K works from anywhere in the window.
ui.set({ overflow: true });
await t.settle();
const overflowField = $('#overflow textarea');
overflowField.focus();
await t.settle();
await t.chord('Cmd+K');
await waitMenuOpen();
await t.key('Escape');
await waitMenuClosed();
t.equal(document.activeElement, editor.root, 'Escape from Overflow-opened menu puts focus back in the text');
ui.set({ overflow: false });
await t.settle();

// --- Row navigation with Ctrl+J, Ctrl+K, ArrowDown, ArrowUp; hover sharing; key isolation ---------

editor.focus();
editor.select({ block: 3, offset: 10 }); // middle of paragraph 1: WebKit Ctrl+K would kill the line if leaked
await t.settle();
await t.chord('Cmd+K');
await waitMenuOpen();

await t.chord('Ctrl+J');
t.equal(litRows(), ['Fix punctuation and typos'], 'Ctrl+J moves the lit row down');
await t.key('ArrowDown');
t.equal(litRows(), ['Mark the weakest sentences'], 'ArrowDown moves the lit row down');
await t.chord('Ctrl+K');
t.equal(litRows(), ['Fix punctuation and typos'], 'Ctrl+K moves the lit row up');
await t.key('ArrowUp');
t.equal(litRows(), ['The Lab guide…'], 'ArrowUp moves the lit row up');
await t.key('ArrowUp');
t.equal(litRows(), ['Mark hedges and filler'], 'ArrowUp wraps from top to bottom');
await t.chord('Ctrl+J');
t.equal(litRows(), ['The Lab guide…'], 'Ctrl+J wraps from bottom to top');
await t.chord('Ctrl+K');
t.equal(litRows(), ['Mark hedges and filler'], 'Ctrl+K wraps from top to bottom');

// Snapshot the lit row state.
await t.chord('Ctrl+K');
t.equal(litRows(), ['Mark words that don’t fit the tone'], 'one step up to tone');
await t.snap('menu-row');

// Pointer hover and keys share the single lit row.
await t.hover(...t.center(rows()[3]));
t.equal(litRows(), ['Mark sentences that run long'], 'pointer hover moves the single lit row');
await t.chord('Ctrl+J');
t.equal(litRows(), ['Mark convoluted sentences'], 'keys continue from the hovered row');

// Non-menu keys must not reach the editor while the menu is open.
await t.type('xyz');
await t.key('Backspace');
await t.key(' ');
await t.key('Escape');
await waitMenuClosed();
t.same(html(), before, 'Ctrl+K (kill line) and typing keys never reached the editor');
t.equal([document.activeElement === editor.root, editor.selection()?.start], [true, { block: 3, offset: 10 }], 'caret is still right at offset 10');

// --- Guide card via keys only ---------------------------------------------------------------------

await t.chord('Cmd+K');
await waitMenuOpen();
await t.key('Enter');
await waitMenuClosed();
t.equal(cards.showing(), 'lab-guide', 'Return on the guide row opens the Lab guide card');
t.assert(shown(sheet) && /Esc closes/.test(sheet.textContent), 'the guide card shows the Esc close hint');
await t.key('Escape');
t.equal([cards.showing(), document.activeElement === editor.root], [null, true], 'Escape closes the guide card and focuses the editor');

// --- Marking idea via keys only + Escape while reading and at proposal ----------------------------

await t.call('test.ai', { set: { chunks: [JSON.stringify(MARKS)], firstMs: 0, everyMs: 20, hold: true } });
await t.chord('Cmd+K');
await waitMenuOpen();
await t.chord('Ctrl+K'); // wraps to 'Mark hedges and filler'
await t.key('Enter');
await t.until(() => lab.pass() === 'reading', 1500, 'marking pass to start reading');
t.equal(cardButtons(), [['Done', 'Esc']], 'reading card shows Done Esc');
await t.key('Escape');
t.equal([lab.pass(), shown(card)], [null, false], 'Escape during reading cancels the pass');
{
  const { requests, canceled } = await t.call('test.ai');
  t.assert(canceled.includes(requests.at(-1).id), 'and calls off the in-flight request');
}

await t.call('test.ai', { set: { chunks: [JSON.stringify(MARKS)], firstMs: 20, everyMs: 10 } });
await t.chord('Cmd+K');
await waitMenuOpen();
await t.chord('Ctrl+K');
await t.key('Enter');
await t.until(() => lab.pass() === 'proposal' && marked().length === 2, 4000, 'marks proposal');
t.equal(cardButtons(), [['Done', 'Esc']], 'marks proposal card shows Done Esc');
await t.key('Escape');
t.equal([lab.pass(), marked().length, shown(card)], [null, 0, false], 'Escape dismisses marks and closes the card');

// --- Typos idea + walkthrough via keys only -------------------------------------------------------

await t.call('test.ai', { set: { chunks: [JSON.stringify(FIXES)], firstMs: 20, everyMs: 10 } });
await t.chord('Cmd+K');
await waitMenuOpen();
await t.chord('Ctrl+J'); // row 1: Fix punctuation and typos
await t.key('Enter');
await t.until(() => lab.pass() === 'proposal' && marked().length === 3, 4000, 'typos proposal');
t.equal(cardButtons(), [['Fix all', '⌘↵'], ['Walk through', '⇧⌘↵'], ['Done', 'Esc']], 'typos proposal card shows key badges');

await t.chord('Cmd+Shift+Enter');
t.equal(lab.pass(), 'walking', 'Cmd+Shift+Return starts the typos walkthrough');
t.equal(cardButtons(), [['Fix', 'f'], ['Keep', 'k'], ['Stop', 'Esc']], 'typos walkthrough shows Fix f, Keep k, Stop Esc');
await t.type('f');
t.assert(textOf(3).startsWith('The first'), 'f applies the current fix');
await t.type('k');
t.assert(textOf(3).includes('has has'), 'k keeps the current passage');
await t.key('Escape');
t.equal(lab.pass(), 'proposal', 'Escape stops the typos walkthrough back to the summary');
await t.chord('Cmd+Enter');
t.equal([lab.pass(), textOf(5).startsWith('Hold')], [null, true], 'Cmd+Return applies the remaining fixes');
await load();

// --- Tab / Shift+Tab along trim levels, trim card, and trim walkthrough ---------------------------

await t.call('test.ai', { set: { chunks: [JSON.stringify({ sentences: SAID })], firstMs: 20, everyMs: 10 } });
await t.chord('Cmd+K');
await waitMenuOpen();
await t.key('Tab');
t.equal([litRows(), litLevels()], [[], ['Slight trim']], 'first Tab moves from pending Original to Slight trim and clears lit row');
await t.key('Tab');
t.equal(litLevels(), ['Tighten more'], 'Tab advances to Tighten more');
await t.snap('menu-level');
await t.key('Tab');
t.equal(litLevels(), ['Even sharper'], 'Tab advances to Even sharper');
await t.key('Tab');
t.equal(litLevels(), ['Cut in half'], 'Tab advances to Cut in half');
await t.key('Tab');
t.equal(litLevels(), ['Original'], 'Tab wraps from Cut in half back to Original');
await t.key('Tab', { shift: true });
t.equal(litLevels(), ['Cut in half'], 'Shift+Tab wraps from Original back to Cut in half');
await t.key('ArrowUp');
t.equal([litRows(), litLevels()], [['Mark hedges and filler'], []], 'ArrowUp returns from levels to the bottom idea row');
await t.key('Tab');
t.equal(litLevels(), ['Slight trim'], 'Tab re-enters levels from pending Original');
t.same(html(), before, 'Tab and Shift+Tab in the Lab menu never inserted a tab into the text');

await t.key('Enter');
await waitMenuClosed();
await t.until(() => lab.pass() === 'proposal' && faded().length > 0, 4000, 'trim proposal to arrive');
t.equal(cardButtons(), [['Ghost all', '⌘↵'], ['Walk through', '⇧⌘↵'], ['Cancel', 'Esc']], 'trim proposal card shows key badges');
await t.snap('trim-card');

// Re-opening menu while Slight trim is pending: Tab steps to Tighten more, Shift+Tab to Original.
await t.chord('Cmd+K');
await waitMenuOpen();
t.equal(pendingLevel(), 'Slight trim', 'Slight trim is outlined as pending');
await t.key('Tab');
t.equal(litLevels(), ['Tighten more'], 'Tab steps forward from the active pending level');
await t.key('Tab', { shift: true });
t.equal(litLevels(), ['Slight trim'], 'Shift+Tab steps back to Slight trim');
await t.key('Tab', { shift: true });
t.equal(litLevels(), ['Original'], 'Shift+Tab reaches Original');
await t.key('Escape');
await waitMenuClosed();
t.equal(lab.pass(), 'proposal', 'Escape closes only the menu and leaves the trim proposal open');

// Trim walkthrough via keys only.
await t.chord('Cmd+Shift+Enter');
t.equal(lab.pass(), 'walking', 'Cmd+Shift+Return enters trim walkthrough');
t.equal(cardButtons(), [['Ghost', 'g'], ['Revive', 'r'], ['Next', 'n'], ['Cancel', 'c']], 'trim walkthrough shows g, r, n, c badges');
await t.snap('trim-walk');
await t.type('g');
t.equal(editor.root.querySelectorAll('[data-trim].is-ghosted').length, 1, 'g marks the first cut as ghosted');
await t.type('r');
t.equal(editor.root.querySelectorAll('[data-trim].is-kept').length, 1, 'r revives the second cut');
await t.type('n');
t.equal(lab.pass(), 'walking', 'n skips the third cut and stays in walkthrough');
await t.key('Escape');
t.equal(lab.pass(), 'proposal', 'Escape exits trim walkthrough back to summary');
await t.chord('Cmd+Shift+Enter');
t.equal(lab.pass(), 'walking', 'Cmd+Shift+Return enters walkthrough again');
await t.type('c');
t.equal([lab.pass(), faded().length, shown(card)], [null, 0, false], 'c cancels the trim directly from walkthrough');
t.same(html(), before, 'with no text changed');

// Cached trim via Tab + Return, then Ghost all via Cmd+Return, then undo.
await t.chord('Cmd+K');
await waitMenuOpen();
await t.key('Tab');
await t.key('Enter');
await t.until(() => lab.pass() === 'proposal' && faded().length > 0, 4000, 'cached trim proposal');
await t.chord('Cmd+Enter');
t.equal([lab.pass(), shown(card)], [null, false], 'Cmd+Return ghosts all cuts and closes the card');
t.assert(editor.getState().html.includes('data-ghost'), 'cuts are ghosted in the document');
await t.key('z', { meta: true });
t.same(html(), before, 'Cmd+Z undoes the ghosting');

// Original chosen via Shift+Tab + Return puts an active trim away.
await t.chord('Cmd+K');
await waitMenuOpen();
await t.key('Tab');
await t.key('Enter');
await t.until(() => lab.pass() === 'proposal', 4000, 'trim proposal before Original');
await t.chord('Cmd+K');
await waitMenuOpen();
await t.key('Tab', { shift: true });
t.equal(litLevels(), ['Original'], 'Shift+Tab from pending Slight trim lands on Original');
await t.key('Enter');
t.equal([lab.pass(), shown(card)], [null, false], 'Return on Original puts the trim away');

// --- Vim mode ON: normal, insert, and visual ------------------------------------------------------

ui.set({ vim: true });
await t.settle();
editor.focus();
editor.select({ block: 3, offset: 10 });
await t.settle();

// Normal mode
t.equal(keys.mode, 'normal', 'Vim starts in normal mode');
await t.chord('Cmd+K');
await waitMenuOpen();
await t.chord('Ctrl+J');
await t.chord('Ctrl+K');
await t.key('Tab');
await t.key('Escape');
await waitMenuClosed();
t.equal([keys.mode, editor.selection()?.start], ['normal', { block: 3, offset: 10 }], 'in Vim normal mode, menu keys work and Escape leaves normal mode and caret intact');
t.same(html(), before, 'no text changed in Vim normal mode');

// Insert mode
await t.type('i');
t.equal(keys.mode, 'insert', 'i enters Vim insert mode');
await t.chord('Cmd+K');
await waitMenuOpen();
await t.chord('Ctrl+K');
await t.key('Tab');
await t.key('Escape');
await waitMenuClosed();
t.equal([keys.mode, editor.selection()?.start], ['insert', { block: 3, offset: 10 }], 'in Vim insert mode, Escape closes the menu without entering normal mode and keeps the caret');
t.same(html(), before, 'Ctrl+K and Tab did not modify the text in Vim insert mode');
await t.key('Escape');
t.equal(keys.mode, 'normal', 'next Escape returns to normal mode');

// Visual mode + full trim walkthrough in Vim mode (g/r/n/c must not trigger Vim commands)
await t.type('vw');
t.equal(keys.mode, 'visual', 'vw enters Vim visual mode');
await t.chord('Cmd+K');
await waitMenuOpen();
await t.key('Tab');
await t.key('Enter');
await t.until(() => lab.pass() === 'proposal' && faded().length > 0, 4000, 'trim proposal from Vim visual mode');
await t.chord('Cmd+Shift+Enter');
t.equal(lab.pass(), 'walking', 'walkthrough starts in Vim mode');
await t.type('g');
t.equal([lab.pass(), window.writeOn.vim.pending()], ['walking', ''], 'g in walkthrough ghosts without starting Vim gg');
await t.type('r');
t.equal(editor.root.querySelectorAll('[data-trim].is-kept').length, 1, 'r revives in Vim mode');
await t.key('Escape');
t.equal(lab.pass(), 'proposal', 'first Escape exits walkthrough to summary in Vim mode');
await t.key('Escape');
t.equal([lab.pass(), shown(card)], [null, false], 'second Escape cancels the summary card in Vim mode');
t.same(html(), before, 'Vim walkthrough left text unchanged');

ui.set({ vim: false });
await t.settle();

// --- Rebinding in keybindings.json ----------------------------------------------------------------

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

t.equal($('#lab').dataset.tip, 'Ctrl+L', 'LAB tooltip updates when rebound');
await t.chord('Cmd+K');
await t.wait(100);
t.equal(ui.get('lab'), false, 'old Cmd+K no longer opens the Lab');
await t.chord('Ctrl+L');
await waitMenuOpen();
t.equal(ui.get('lab'), true, 'rebound Ctrl+L opens the Lab');
await t.chord('Ctrl+L');
await waitMenuClosed();
t.equal(ui.get('lab'), false, 'rebound Ctrl+L closes the Lab');

await t.chord('Ctrl+L');
await waitMenuOpen();
await t.key('Tab');
await t.key('Enter');
await t.until(() => lab.pass() === 'proposal', 4000, 'trim proposal with custom keys');
t.equal(cardButtons(), [['Ghost all', '⌃G'], ['Walk through', '⌃W'], ['Cancel', 'Esc']], 'card badges reflect keybindings.json');
await t.chord('Ctrl+W');
t.equal(lab.pass(), 'walking', 'rebound Ctrl+W starts walkthrough');
t.equal(cardButtons()[0], ['Ghost', 'x'], 'walkthrough Ghost badge reflects rebound mode key');
await t.type('x');
t.equal(editor.root.querySelectorAll('[data-trim].is-ghosted').length, 1, 'rebound x ghosts in walkthrough');
await t.type('c');
t.equal(lab.pass(), null, 'c still cancels');

await writeKeys(null);
