// launch: --setting vim=true --setting read=false
// Lab typo punctuation-fix regression (no infinite `increased..` loop on repeated `f`)
// and first-class Vim visual mode support across Lab marks, typos, and trims.
const { editor, ui, lab, keys } = window.writeOn;
ui.set({ read: false, vim: true });
await document.fonts.ready;

const $ = (s) => document.querySelector(s);
const menu = $('#labmenu');
const card = $('#labcard');
const tip = $('#labtip');
const shown = (node) => getComputedStyle(node).visibility === 'visible' && getComputedStyle(node).opacity !== '0';
const html = () => editor.getState().html;
const textOf = (i) => editor.blocks[i].runs.map((r) => r.text).join('');
const buttons = () =>
  [...card.querySelectorAll('.actions button')].map((button) => {
    const label = button.querySelector('.label')?.textContent ?? button.textContent;
    const key = button.querySelector('.key')?.textContent ?? '';
    return key ? `${label} ${key}` : label;
  });
const hint = () => card.querySelector('.hint').textContent;
const stateText = () => card.querySelector('.state').textContent;
const marked = () => {
  const map = new Map();
  for (const span of editor.root.querySelectorAll('[data-mark]')) {
    map.set(span.dataset.mark, (map.get(span.dataset.mark) ?? '') + span.textContent);
  }
  return [...map.values()];
};

const waitMenuOpen = () => t.until(() => ui.get('lab') && menu.getAnimations({ subtree: false }).length === 0, 1500, 'Lab menu open');
const waitMenuClosed = () => t.until(() => !ui.get('lab') && getComputedStyle(menu).visibility === 'hidden', 1500, 'Lab menu closed');

const pickIdea = async (label) => {
  await t.chord('Cmd+K');
  await waitMenuOpen();
  const row = [...menu.querySelectorAll('.row')].find((node) => node.querySelector('.label')?.textContent === label);
  if (!t.assert(row, `Lab menu has "${label}"`)) return;
  await t.click(...t.center(row));
  await waitMenuClosed();
};

const pickTrim = async (levelId = 'slight') => {
  await t.chord('Cmd+K');
  await waitMenuOpen();
  const level = menu.querySelector(`.level[data-level="${levelId}"]`);
  if (!t.assert(level, `Lab menu has trim "${levelId}"`)) return;
  await t.click(...t.center(level));
  await waitMenuClosed();
};

const P1 = 'Our retention rate increased Then we tested the checkout flow again again yesterday.';
const P2 = 'In my view, this opening sentence has really quite obvious throat-clearing padding here.';
const P3 = 'Keep the final sentence crisp and direct without filler.';
const P4 = [
  'This extra paragraph gives the draft enough weight that a ten percent trim removes only the padding above.',
  'Nothing in these lines is cut at the lightest level because every sentence earns its place.',
  'Keeping this closing paragraph steady keeps the trim proposal predictable.',
].join(' ');
const DOC = `<p><br></p><p># Lab visual test</p><p><br></p><p>${P1}</p><p><br></p><p>${P2}</p><p><br></p><p>${P3}</p><p><br></p><p>${P4}</p>`;

const TYPO_FIXES = {
  fixes: [
    { n: 2, find: 'increased', replace: 'increased.', reason: 'Missing period at end of sentence.' },
    { n: 2, find: 'again again', replace: 'again', reason: 'Doubled word.' },
  ],
};

const FILLER_MARKS = {
  marks: [
    { n: 2, text: 'In my view,', reason: 'Throat-clearing filler that delays the main point.' },
    { n: 2, text: 'really quite', reason: 'Two hedges in a row.' },
    { n: 3, text: 'without filler', reason: 'Repeats what crisp already says.' },
  ],
};

const TRIM_SAID = [
  { s: 1, text: 'Our retention rate increased Then we tested the checkout flow again again yesterday.', need: 5 },
  { s: 2, text: 'This opening sentence has obvious padding here.', need: 5 },
  { s: 3, text: P3, need: 5 },
  { s: 4, text: 'This extra paragraph gives the draft enough weight that a ten percent trim removes only the padding above.', need: 5 },
  { s: 5, text: 'Nothing in these lines is cut at the lightest level because every sentence earns its place.', need: 5 },
  { s: 6, text: 'Keeping this closing paragraph steady keeps the trim proposal predictable.', need: 5 },
];

const load = async () => {
  lab.dismiss();
  lab.forget();
  editor.setState({ html: DOC, groups: {}, overflow: '' });
  await t.settle();
  keys.setMode('normal');
  editor.focus();
  editor.select({ block: 3, offset: 0 });
  await t.settle();
};

// Move pointer away from the text so hover never interferes with visual-mode tooltips.
await t.hover(10, 10);

// --- 1. Regression: walk-through typo punctuation fix never loops (`increased` -> `increased.`) ---

await load();
await t.call('test.ai', { set: { chunks: [JSON.stringify(TYPO_FIXES)], firstMs: 10, everyMs: 10 } });
await pickIdea('Fix punctuation and typos');
await t.until(() => lab.pass() === 'proposal' && marked().length === 2, 4000, 'typos proposal ready');
await t.chord('Cmd+Shift+Enter');
t.equal([lab.pass(), stateText(), hint()], ['walking', '1 of 2', 'increased → increased. · Missing period at end of sentence.'], 'walk starts on increased -> increased.');

await t.type('f');
t.equal(textOf(3), 'Our retention rate increased. Then we tested the checkout flow again again yesterday.', 'first f adds exactly one period');
t.assert(!textOf(3).includes('increased..'), 'no double period');
t.equal([lab.pass(), stateText(), hint(), marked()], ['walking', '2 of 2', 'again again → again · Doubled word.', ['again again']], 'mark retires immediately and advances to again again');

await t.type('f');
t.equal(textOf(3), 'Our retention rate increased. Then we tested the checkout flow again yesterday.', 'second f fixes again again -> again cleanly');
t.assert(!textOf(3).includes('increased..'), 'still exactly one period after second f');
t.equal([lab.pass(), marked().length, getComputedStyle(card).visibility], [null, 0, 'hidden'], 'walk finishes and closes card');

// --- 2. Vim Normal & Visual mode on Marks ---------------------------------------------------------

await load();
const marksBefore = html();
await t.call('test.ai', { set: { chunks: [JSON.stringify(FILLER_MARKS)], firstMs: 10, everyMs: 10 } });
await pickIdea('Mark hedges and filler');
await t.until(() => lab.pass() === 'proposal' && marked().length === 3, 4000, 'marks proposal ready');
t.assert(!shown(tip), 'no tooltip in normal mode off a mark');

// Place cursor in Normal mode on 1 single character inside "In my view,".
editor.select({ block: 5, offset: 3 });
await t.settle();
await t.until(() => shown(tip), 1500, 'tooltip auto-shows in normal mode on a mark');
t.equal(keys.mode, 'normal', 'in Vim normal mode');
t.equal(tip.textContent, 'Throat-clearing filler that delays the main point.', 'normal mode tooltip shows the mark reason');
t.equal(hint(), 'Throat-clearing filler that delays the main point.', 'normal mode card hint shows the mark reason');
t.equal(buttons(), ['Dismiss ↵', 'Done Esc'], 'normal mode bottom bar prepends Dismiss ↵ alongside Done Esc');
t.equal(editor.root.querySelectorAll('[data-mark].is-visual-focus').length, 1, 'normal mode focused mark carries focus highlight');
await t.until(() => tip.getAnimations({ subtree: false }).length === 0 && card.getAnimations({ subtree: false }).length === 0, 1000, 'normal mark UI settled');
await t.snap('normal-mark');

// Entering Insert mode clears the hint and tooltip (so typing and Enter stay untouched).
await t.type('i');
t.equal(keys.mode, 'insert', 'entered insert mode');
t.equal(editor.root.querySelectorAll('[data-mark].is-visual-focus').length, 0, 'focus highlight clears in insert mode');
t.equal(buttons(), ['Done Esc'], 'bottom bar drops Dismiss ↵ in insert mode');
t.assert(!tip.classList.contains('is-showing'), 'tooltip hides in insert mode');
await t.key('Escape');
t.equal([keys.mode, lab.pass()], ['normal', 'proposal'], 'Escape leaves insert mode back to normal without dismissing pass');
await t.until(() => shown(tip), 1500, 'returning to normal mode on the mark restores tooltip');

// Moving off the mark with a Normal-mode motion hides the hint; moving back restores it.
editor.select({ block: 7, offset: 0 });
await t.settle();
t.equal(editor.root.querySelectorAll('[data-mark].is-visual-focus').length, 0, 'focus highlight clears on plain text');
t.equal(buttons(), ['Done Esc'], 'bottom bar drops Dismiss ↵ on plain text');
t.assert(!tip.classList.contains('is-showing'), 'tooltip hides on plain text');

// Visual mode (`v`) on "In my view," keeps the hint and Escape exits visual mode WITHOUT dismissing the Lab pass.
editor.select({ block: 5, offset: 3 });
await t.settle();
await t.type('v');
await t.until(() => shown(tip), 1500, 'tooltip stays shown in visual mode on a mark');
t.equal(keys.mode, 'visual', 'in Vim visual mode');
t.equal(tip.textContent, 'Throat-clearing filler that delays the main point.', 'tooltip shows the mark reason');
t.equal(hint(), 'Throat-clearing filler that delays the main point.', 'card hint shows the mark reason');
t.equal(buttons(), ['Dismiss ↵', 'Done Esc'], 'bottom bar prepends Dismiss ↵ alongside Done Esc');
t.equal(editor.root.querySelectorAll('[data-mark].is-visual-focus').length, 1, 'focused mark carries visual focus highlight');
await t.until(() => tip.getAnimations({ subtree: false }).length === 0 && card.getAnimations({ subtree: false }).length === 0, 1000, 'visual mark UI settled');
await t.snap('visual-mark');

// Escape exits visual mode WITHOUT dismissing the Lab pass, keeping Normal-mode focus on the mark.
await t.key('Escape');
t.equal([keys.mode, lab.pass()], ['normal', 'proposal'], 'Escape exits visual mode while keeping the Lab marks pass open');
t.equal(editor.root.querySelectorAll('[data-mark].is-visual-focus').length, 1, 'normal mode keeps focus highlight while cursor stays on the mark');
t.equal(buttons(), ['Dismiss ↵', 'Done Esc'], 'normal mode keeps Dismiss ↵ while cursor stays on the mark');
t.assert(tip.classList.contains('is-showing'), 'tooltip stays showing in normal mode while cursor stays on the mark');

// Press Enter directly in Normal mode to dismiss that single mark.
await t.key('Enter');
t.equal([keys.mode, lab.pass(), marked()], ['normal', 'proposal', ['really quite', 'without filler']], 'Enter in normal mode dismisses only the focused mark');
t.same(html(), marksBefore, 'Enter did not modify text or insert a newline');
t.assert(!tip.classList.contains('is-showing'), 'tooltip hides after mark is dismissed');
t.equal(buttons(), ['Done Esc'], 'Dismiss ↵ disappears once cursor is on plain text');

// Visual Line `V` on paragraph 3 (which contains 1 mark: "without filler") focuses and dismisses it even from plain text.
editor.select({ block: 7, offset: 0 });
await t.settle();
t.assert(!tip.classList.contains('is-showing'), 'plain text in normal mode has no tooltip before V');
await t.type('V');
t.equal([keys.mode, tip.textContent, buttons()[0]], ['visual', 'Repeats what crisp already says.', 'Dismiss ↵'], 'V on a line with one mark focuses it even from plain text');
await t.key('Enter');
t.equal(marked(), ['really quite'], 'Enter dismisses the single mark on the visual line');
t.same(html(), marksBefore, 'text still untouched');
await t.key('Escape');

// --- 3. Vim Normal & Visual mode on Typos ---------------------------------------------------------

await load();
await t.call('test.ai', { set: { chunks: [JSON.stringify(TYPO_FIXES)], firstMs: 10, everyMs: 10 } });
await pickIdea('Fix punctuation and typos');
await t.until(() => lab.pass() === 'proposal' && marked().length === 2, 4000, 'typos proposal ready for normal and visual mode');

// Move onto 1 char of "increased" in Normal mode: hint, tooltip, and actions appear immediately.
const incAt = textOf(3).indexOf('increased');
editor.select({ block: 3, offset: incAt + 2 });
await t.settle();
await t.until(() => shown(tip), 1500, 'tooltip auto-shows in normal mode on a typo');
t.equal(keys.mode, 'normal', 'in Vim normal mode on typo');
t.equal(tip.textContent, 'increased → increased. · Missing period at end of sentence.', 'normal mode tooltip shows typo fix line');
t.equal(hint(), 'increased → increased. · Missing period at end of sentence.', 'normal mode card hint shows typo fix line');
t.equal(buttons(), ['Fix ↵', 'Keep ⇧↵', 'Fix all ⌘↵', 'Walk through ⇧⌘↵', 'Done Esc'], 'normal mode bottom bar prepends Fix ↵ and Keep ⇧↵');
t.equal(editor.root.querySelectorAll('[data-mark].is-visual-focus').length, 1, 'typo carries focus highlight in normal mode');
await t.type('v');
t.equal(keys.mode, 'visual', 'entered visual mode on typo');
await t.until(() => tip.getAnimations({ subtree: false }).length === 0 && card.getAnimations({ subtree: false }).length === 0, 1000, 'visual typo UI settled');
await t.snap('visual-typo');

// Press Enter: applies single punctuation fix once, retires its mark, leaves `again again` marked.
await t.key('Enter');
t.equal(textOf(3), 'Our retention rate increased. Then we tested the checkout flow again again yesterday.', 'Enter applies the punctuation suffix fix once cleanly');
t.assert(!textOf(3).includes('increased..'), 'no doubled period in visual mode either');
t.equal([keys.mode, lab.pass(), marked()], ['normal', 'proposal', ['again again']], 'returns to normal mode with remaining typo still marked');
t.assert(!tip.classList.contains('is-showing'), 'tooltip hides after fix');

// Move onto "again again" in Normal mode and press Shift+Enter directly to Keep the original.
const againAt = textOf(3).indexOf('again again');
editor.select({ block: 3, offset: againAt + 1 });
await t.settle();
await t.until(() => shown(tip), 1500, 'tooltip auto-shows in normal mode on second typo');
t.equal(keys.mode, 'normal', 'staying in normal mode on second typo');
t.equal(tip.textContent, 'again again → again · Doubled word.', 'second typo tooltip matches in normal mode');
t.equal(buttons().slice(0, 2), ['Fix ↵', 'Keep ⇧↵'], 'Fix and Keep badges show on second typo in normal mode');
await t.key('Enter', { shift: true });
t.equal(textOf(3), 'Our retention rate increased. Then we tested the checkout flow again again yesterday.', 'Shift+Enter in normal mode keeps the original words');
t.equal([lab.pass(), marked().length, getComputedStyle(card).visibility], [null, 0, 'hidden'], 'keeping the last typo dismisses the pass cleanly');

// --- 4. Vim Normal & Visual mode on Trims ---------------------------------------------------------

await load();
const trimBefore = html();
await t.call('test.ai', { set: { chunks: [JSON.stringify({ sentences: TRIM_SAID })], firstMs: 10, everyMs: 10 } });
await pickTrim('slight');
await t.until(() => lab.pass() === 'proposal' && editor.root.querySelectorAll('[data-trim]').length > 0, 4000, 'trim proposal ready');
const firstTrim = editor.root.querySelector('[data-trim]');
const trimId = firstTrim.dataset.trim;
const trimPhrase = firstTrim.textContent;
const trimOffset = textOf(5).indexOf(trimPhrase);
t.assert(trimOffset >= 0, `found trim phrase "${trimPhrase}" in paragraph 2`);

// Normal mode cursor on faded trim passage shows hint, highlight, and Revive ↵.
editor.select({ block: 5, offset: trimOffset + 1 });
await t.settle();
t.equal(keys.mode, 'normal', 'in normal mode on faded trim passage');
t.equal(hint(), 'Marked to ghost · Enter revives it', 'normal mode card hint says passage is marked to ghost');
t.equal(buttons(), ['Revive ↵', 'Ghost all ⌘↵', 'Walk through ⇧⌘↵', 'Cancel Esc'], 'normal mode bottom bar prepends Revive ↵');
t.assert(firstTrim.classList.contains('is-visual-focus'), 'faded trim passage has focus highlight in normal mode');
t.assert(!firstTrim.classList.contains('is-kept'), 'not revived yet');
const countBeforeRevive = stateText();

// Enter in Normal mode revives the faded passage and flips button to Cut again ↵.
await t.key('Enter');
t.equal(keys.mode, 'normal', 'stays in normal mode when toggling trim');
t.assert(editor.root.querySelector(`[data-trim="${trimId}"]`).classList.contains('is-kept'), 'passage is now revived in normal mode');
t.equal(hint(), 'Revived · Enter marks it to ghost again', 'card hint flips to revived state');
t.equal(buttons()[0], 'Cut again ↵', 'button flips to Cut again ↵');
t.assert(stateText() !== countBeforeRevive, 'word count updates when passage is revived');

// Enter Visual mode and press Enter to toggle it back to ghosted.
await t.type('v');
t.equal(keys.mode, 'visual', 'entered visual mode on revived trim passage');
await t.key('Enter');
t.equal(keys.mode, 'visual', 'stays in visual mode when toggling trim');
t.assert(!editor.root.querySelector(`[data-trim="${trimId}"]`).classList.contains('is-kept'), 'second Enter marks passage to ghost again');
t.equal(hint(), 'Marked to ghost · Enter revives it', 'card hint flips back');
t.equal(buttons()[0], 'Revive ↵', 'button flips back to Revive ↵');
t.equal(stateText(), countBeforeRevive, 'word count returns to original proposed count');
t.same(html(), trimBefore, 'trim toggling did not alter document text');

// Escape exits visual mode first, second Escape cancels trim.
await t.key('Escape');
t.equal([keys.mode, lab.pass()], ['normal', 'proposal'], 'first Escape exits visual mode and keeps trim');
await t.key('Escape');
t.equal([keys.mode, lab.pass()], ['normal', null], 'second Escape cancels trim');

ui.set({ vim: false });
await t.settle();
