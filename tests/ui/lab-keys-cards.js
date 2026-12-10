// Lab cards and walkthroughs driven entirely by keys (Vim off): guide card, marking passes,
// typo proposal + walkthrough, trim proposal + walkthrough, Escape at every stage, and badges.
const { editor, ui, lab, cards } = window.writeOn;
ui.set({ read: false });
await document.fonts.ready;

const $ = (s) => document.querySelector(s);
const menu = $('#labmenu');
const card = $('#labcard');
const sheet = $('#card');
const shown = (node) => getComputedStyle(node).visibility === 'visible';
const html = () => editor.getState().html;
const textOf = (i) => editor.blocks[i].runs.map((r) => r.text).join('');
const levels = () => [...menu.querySelectorAll('.level')];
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

const P1 = 'Teh first paragraph, in my view, has has a slip and really quite a lot of padding.';
const P2 = 'Keep what earns its place and honestly nothing else, then stop.';
const P3 = [
  'This extra paragraph gives the piece enough length that a ten percent trim takes all four cuts across the two paragraphs above.',
  'Nothing in these sentences is cut at the lightest level because every word here carries weight.',
  'Keeping the rest of the piece steady makes the walkthrough count predictable from first cut to last.',
];
const DOC = `<p><br></p><p># Lab cards test</p><p><br></p><p>${P1}</p><p><br></p><p>${P2}</p><p><br></p><p>${P3.join(' ')}</p>`;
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
  editor.setState({ html: DOC, groups: {}, overflow: '' });
  await t.settle();
  editor.focus();
  editor.select({ block: 3, offset: 10 });
  await t.settle();
};
await load();
const before = html();

// --- Guide card via keys only ---------------------------------------------------------------------

await t.chord('Cmd+K');
await waitMenuOpen();
await t.key('Enter');
await waitMenuClosed();
t.equal(cards.showing(), 'lab-guide', 'Return on the guide row opens the Lab guide card');
t.assert(shown(sheet) && sheet.querySelector('.card-close .kbd')?.textContent === 'Esc', 'the guide card shows the Esc close keycap');
await t.key('Escape');
t.equal([cards.showing(), document.activeElement === editor.root, editor.selection()?.start], [null, true, { block: 3, offset: 10 }], 'Escape closes the guide card and restores focus and caret');

// With no pass out, Cmd+Return and Cmd+Shift+Return leave the text untouched.
await t.chord('Cmd+Enter');
await t.chord('Cmd+Shift+Enter');
t.same(html(), before, 'Cmd+Return and Cmd+Shift+Return do nothing with no pass out');

// --- Marking idea + Escape during reading and proposal --------------------------------------------

await t.call('test.ai', { set: { chunks: [JSON.stringify(MARKS)], firstMs: 0, everyMs: 20, hold: true } });
await t.chord('Cmd+K');
await waitMenuOpen();
await t.chord('Ctrl+K'); // wraps to 'Mark hedges and filler'
await t.key('Enter');
await waitMenuClosed();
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
await waitMenuClosed();
await t.until(() => lab.pass() === 'proposal' && marked().length === 2, 4000, 'marks proposal');
t.equal(cardButtons(), [['Done', 'Esc']], 'marks proposal card shows Done Esc');
await t.chord('Cmd+Enter');
await t.chord('Cmd+Shift+Enter');
t.equal(lab.pass(), 'proposal', 'Cmd+Return and Cmd+Shift+Return do nothing on a marks-only proposal');
await t.key('Escape');
t.equal([lab.pass(), marked().length, shown(card)], [null, 0, false], 'Escape dismisses marks and closes the card');

// --- Typos idea + walkthrough + Overflow isolation ------------------------------------------------

await t.call('test.ai', { set: { chunks: [JSON.stringify(FIXES)], firstMs: 20, everyMs: 10 } });
await t.chord('Cmd+K');
await waitMenuOpen();
await t.chord('Ctrl+J'); // row 1: Fix punctuation and typos
await t.key('Enter');
await waitMenuClosed();
await t.until(() => lab.pass() === 'proposal' && marked().length === 3, 4000, 'typos proposal');
t.equal(cardButtons(), [['Fix all', '⌘↵'], ['Walk through', '⇧⌘↵'], ['Done', 'Esc']], 'typos proposal card shows key badges');

await t.chord('Cmd+Shift+Enter');
t.equal(lab.pass(), 'walking', 'Cmd+Shift+Return starts the typos walkthrough');
t.equal(cardButtons(), [['Fix', 'f'], ['Keep', 'k'], ['Stop', 'Esc']], 'typos walkthrough shows Fix f, Keep k, Stop Esc');

// Walk keys must not steal typing in the Overflow field.
ui.set({ overflow: true });
await t.settle();
const field = $('#overflow textarea');
field.focus();
await t.settle();
await t.type('fk');
t.equal([field.value, lab.pass(), textOf(3).startsWith('Teh')], ['fk', 'walking', true], 'f and k type into Overflow instead of running walk actions');
ui.set({ overflow: false });
await t.settle();
editor.focus();
await t.settle();

await t.type('f');
t.assert(textOf(3).startsWith('The first'), 'f applies the current fix');
await t.type('k');
t.assert(textOf(3).includes('has has'), 'k keeps the current passage');
await t.key('Escape');
t.equal(lab.pass(), 'proposal', 'Escape stops the typos walkthrough back to the summary');
await t.chord('Cmd+Enter');
t.equal([lab.pass(), textOf(5).startsWith('Hold')], [null, true], 'Cmd+Return applies the remaining fixes');
await load();

// --- Trim proposal + walkthrough + Original via Shift+Tab -----------------------------------------

await t.call('test.ai', { set: { chunks: [JSON.stringify({ sentences: SAID })], firstMs: 20, everyMs: 10 } });
await t.chord('Cmd+K');
await waitMenuOpen();
await t.key('Tab');
await t.key('Enter');
await waitMenuClosed();
await t.until(() => lab.pass() === 'proposal' && faded().length === 4, 4000, 'trim proposal with four cuts');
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

// Cached trim via Tab + Return, Ghost all via Cmd+Return, undo, and Original via Shift+Tab.
await t.chord('Cmd+K');
await waitMenuOpen();
await t.key('Tab');
await t.key('Enter');
await waitMenuClosed();
await t.until(() => lab.pass() === 'proposal' && faded().length === 4, 4000, 'cached trim proposal');
await t.chord('Cmd+Enter');
t.equal([lab.pass(), shown(card)], [null, false], 'Cmd+Return ghosts all cuts and closes the card');
t.assert(editor.getState().html.includes('data-ghost'), 'cuts are ghosted in the document');
await t.key('z', { meta: true });
t.same(html(), before, 'Cmd+Z undoes the ghosting');

await t.chord('Cmd+K');
await waitMenuOpen();
await t.key('Tab');
await t.key('Enter');
await waitMenuClosed();
await t.until(() => lab.pass() === 'proposal', 4000, 'trim proposal before Original');
await t.chord('Cmd+K');
await waitMenuOpen();
await t.key('Tab', { shift: true });
t.equal(litLevels(), ['Original'], 'Shift+Tab from pending Slight trim lands on Original');
await t.key('Enter');
await waitMenuClosed();
t.equal([lab.pass(), shown(card)], [null, false], 'Return on Original puts the trim away');
