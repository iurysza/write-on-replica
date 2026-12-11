// Scoped Lab passes: running marks, typos, and trims on a selected passage (10-word minimum),
// scope toggle UX (<10 words disabled vs >=10 words defaulting to Selection), scoped #scan sweep
// bounds, scoped trim percentages & cache isolation, active-scope preservation across trim levels,
// trimmed() export isolation, and Vim V visual line selection.
const { editor, ui, lab, keys } = window.writeOn;
const { plainText } = await import('./dist/modules/doc/format.js');
ui.set({ read: false });
await document.fonts.ready;

const $ = (s) => document.querySelector(s);
const menu = $('#labmenu');
const card = $('#labcard');
const scan = $('#scan');
const page = $('#page');
if (!t.assert(menu && card && scan, 'the page has the Lab popover, card and scan line')) return;

const shown = (node) => getComputedStyle(node).visibility === 'visible';
const html = () => editor.getState().html;
const textOf = (i) => editor.blocks[i].runs.map((r) => r.text).join('');
const scopeBar = () => menu.querySelector('.scope');
const selectionBtn = () => menu.querySelector('.scope-btn[data-scope="selection"]');
const documentBtn = () => menu.querySelector('.scope-btn[data-scope="document"]');
const scopeNote = () => menu.querySelector('.scope-note');
const cardTitle = () => card.querySelector('.title').textContent.replace(/\s+/g, ' ').trim();
const cardScope = () => card.querySelector('.scope');
const rows = () => [...menu.querySelectorAll('.row')];
const row = (label) => rows().find((node) => node.querySelector('.label').textContent === label);
const levels = () => [...menu.querySelectorAll('.level')];
const level = (name) => levels().find((btn) => btn.querySelector('.name').textContent === name);
const labelOf = (btn) => btn.querySelector('.label')?.textContent ?? btn.textContent;
const act = async (label) => {
  const btn = [...card.querySelectorAll('.actions button')].find((b) => labelOf(b) === label);
  if (!t.assert(btn, `the card has a ${label} button`)) return;
  await t.click(...t.center(btn));
};
const waitMenuOpen = () => t.until(() => ui.get('lab') && menu.getAnimations({ subtree: false }).length === 0, 1500, 'the Lab menu to open');
const waitMenuClosed = () => t.until(() => !ui.get('lab') && !shown(menu), 1500, 'the Lab menu to close');
const marked = () => {
  const out = new Map();
  for (const span of editor.root.querySelectorAll('[data-mark]')) {
    out.set(span.dataset.mark, (out.get(span.dataset.mark) ?? '') + span.textContent);
  }
  return [...out.values()];
};
const faded = () => {
  const out = new Map();
  for (const span of editor.root.querySelectorAll('[data-trim]')) {
    if (span.classList.contains('is-kept')) continue;
    out.set(span.dataset.trim, (out.get(span.dataset.trim) ?? '') + span.textContent);
  }
  return [...out.values()];
};
const answer = (payload, { firstMs = 20, hold = false } = {}) =>
  t.call('test.ai', { set: { chunks: [JSON.stringify(payload)], firstMs, everyMs: 10, hold } });
const release = () => t.call('test.ai', { release: true });
const aiRequests = async () => (await t.call('test.ai')).requests;
const lastPrompt = async () => {
  const reqs = await aiRequests();
  return reqs[reqs.length - 1].messages.map((m) => m.content).join('\n');
};

const P0 = 'Above paragraph has teh decoy typo and really quite lots of decoy padding that must never be touched when scoped.';
const TARGET =
  'In my view, this first selected sentence has really quite obvious teh padding here. ' +
  'This second selected sentence carries real weight and must stay completely intact. ' +
  'This third selected sentence is extra filler that can easily go right now.';
const P1 = `Lead teh untouched. ${TARGET} Tail teh untouched.`;
const P2 =
  'Below paragraph is intentionally long so that a whole-piece trim has a much larger word count than the selection alone. ' +
  'Every sentence down here adds weight to the document and includes teh decoy word plus really quite obvious padding. ' +
  'Nothing in this closing paragraph should be scanned, marked, fixed, or faded during a scoped Lab pass.';
const DOC = `<p><br></p><p># Scoped Lab test</p><p><br></p><p>${P0}</p><p><br></p><p>${P1}</p><p><br></p><p>${P2}</p>`;

const load = async () => {
  lab.dismiss();
  lab.forget();
  editor.setState({ html: DOC, groups: {}, overflow: '' });
  await t.settle();
  editor.focus();
  editor.select({ block: 5, offset: 0 });
  await t.settle();
};
await load();
const initialHtml = html();

// --- 1. Collapsed caret: no scope bar shown ------------------------------------------------------

await t.chord('Cmd+K');
await waitMenuOpen();
t.equal(scopeBar().hidden, true, 'collapsed caret hides the scope bar');
await t.key('Escape');
await waitMenuClosed();

// --- 2. Short selection (< 10 words): Selection disabled, defaults to Whole piece ----------------

editor.select({ block: 5, offset: 0 }, { block: 5, offset: 19 }); // "Lead teh untouched." (3 words)
await t.settle();
await t.chord('Cmd+K');
await waitMenuOpen();
t.equal(scopeBar().hidden, false, 'short selection shows the scope bar');
t.equal(selectionBtn().disabled, true, 'Selection button is disabled under 10 words');
t.equal(selectionBtn().textContent, 'Selection · 3/10 words', 'shows N/10 word count');
t.equal(documentBtn().classList.contains('is-active'), true, 'Whole piece is active by default');
t.equal(scopeNote().textContent, 'Selection needs 10+ words', 'explains the 10-word minimum');
await t.snap('popover-too-short');

// Clicking the disabled Selection button or pressing Left keeps Whole piece active.
await t.click(...t.center(selectionBtn()));
await t.key('ArrowLeft');
t.equal(documentBtn().classList.contains('is-active'), true, 'disabled Selection cannot be activated');

// Running a pass from a <10-word selection sends the whole document.
await answer({ marks: [{ n: 1, text: 'really quite', reason: 'Hedge in P0.' }] });
await t.click(...t.center(row('Mark hedges and filler')));
await waitMenuClosed();
await t.until(() => lab.pass() === 'proposal', 4000, 'whole-piece marks proposal');
t.equal(lab.scope(), null, 'pass scope is null for <10-word selection');
t.equal(card.querySelector('.scope-wrap').hidden, true, 'card hides Selection pill on whole-piece pass');
{
  const prompt = await lastPrompt();
  t.assert(prompt.includes('Above paragraph') && prompt.includes('Below paragraph'), 'whole document was sent to AI');
}
await act('Done');
await load();

// --- 3. Eligible selection (>= 10 words): defaults to Selection, toggleable, button preserves ----

const targetStart = P1.indexOf(TARGET);
const targetEnd = targetStart + TARGET.length;
editor.select({ block: 5, offset: targetStart }, { block: 5, offset: targetEnd });
await t.settle();

// Open via clicking the LAB button: mousedown preventDefault keeps the editor selection intact!
await t.click(...t.center('#lab'));
await waitMenuOpen();
t.equal(scopeBar().hidden, false, 'eligible selection shows the scope bar');
t.equal(selectionBtn().disabled, false, 'Selection button is enabled at >=10 words');
t.equal(selectionBtn().textContent, 'Selection · 39 words', 'shows exact non-ghosted word count');
t.equal(selectionBtn().classList.contains('is-active'), true, 'defaults to Selection');
t.equal(documentBtn().classList.contains('is-active'), false, 'Whole piece is inactive by default');
await t.snap('popover-eligible');

// Toggle via click and via Right / Left keys.
await t.click(...t.center(documentBtn()));
t.equal([selectionBtn().classList.contains('is-active'), documentBtn().classList.contains('is-active')], [false, true], 'clicking Whole piece switches scope');
await t.key('ArrowLeft');
t.equal([selectionBtn().classList.contains('is-active'), documentBtn().classList.contains('is-active')], [true, false], 'Left switches back to Selection');
await t.key('ArrowRight');
t.equal([selectionBtn().classList.contains('is-active'), documentBtn().classList.contains('is-active')], [false, true], 'Right switches to Whole piece');
await t.key('ArrowLeft');
t.equal(selectionBtn().classList.contains('is-active'), true, 'back on Selection');
await t.key('Escape');
await waitMenuClosed();
t.equal(editor.selection().start, { block: 5, offset: targetStart }, 'Escape restores exact selection start');
t.equal(editor.selection().end, { block: 5, offset: targetEnd }, 'Escape restores exact selection end');

// --- 4. Scoped marking pass + scoped #scan sweep bounds ------------------------------------------

await answer({ marks: [{ n: 1, text: 'really quite', reason: 'Two hedges in a row.' }] }, { firstMs: 0, hold: true });
await t.chord('Cmd+K');
await waitMenuOpen();
await t.click(...t.center(row('Mark hedges and filler')));
await waitMenuClosed();
await t.until(() => lab.pass() === 'reading', 1500, 'scoped marking pass reading');
await t.until(() => card.getAnimations({ subtree: false }).length === 0, 1000, 'card open animation');

t.equal(card.querySelector('.scope-wrap').hidden, false, 'reading card shows Selection pill');
t.equal(cardScope().textContent, 'Selection', 'card scope badge says Selection');
t.equal(cardTitle(), 'Mark hedges and filler Selection Reading…', 'card title names pass, scope, and reading state');

// Check AI received ONLY the selected slice (not P0, not P2, not Lead/Tail).
{
  const prompt = await lastPrompt();
  t.assert(prompt.includes('[1] In my view, this first selected sentence'), 'AI received the selected slice');
  t.assert(!prompt.includes('Above paragraph'), 'AI did NOT receive paragraph above');
  t.assert(!prompt.includes('Below paragraph'), 'AI did NOT receive paragraph below');
  t.assert(!prompt.includes('Lead teh untouched'), 'AI did NOT receive prefix outside selection');
  t.assert(!prompt.includes('Tail teh untouched'), 'AI did NOT receive suffix outside selection');
}

// Check #scan sweep stays strictly within the selected passage's vertical bounds!
{
  const origin = page.getBoundingClientRect().top;
  const selRects = [...editor.rangeFor(5, targetStart, targetEnd).getClientRects()].filter((r) => r.height > 0 && r.width > 0);
  const selTop = Math.min(...selRects.map((r) => r.top)) - origin;
  const selBottom = Math.max(...selRects.map((r) => r.bottom)) - origin;
  const p0Bottom = editor.blockElement(3).getBoundingClientRect().bottom - origin;
  const p2Top = editor.blockElement(7).getBoundingClientRect().top - origin;

  const anim = scan.getAnimations()[0];
  if (t.assert(anim, 'scan line is animating during scoped reading')) {
    const keyframes = anim.effect.getKeyframes();
    const ys = keyframes
      .map((kf) => /translateY\(([-\d.]+)px\)/.exec(kf.transform ?? ''))
      .filter(Boolean)
      .map((m) => Number(m[1]));
    t.assert(ys.length >= 2, `scan has sweep keyframes: ${ys.join(', ')}`);
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);
    t.assert(minY >= selTop - 1 && maxY <= selBottom + 1, `sweep [${minY}, ${maxY}] stays inside selection [${selTop}, ${selBottom}]`);
    t.assert(minY > p0Bottom, `sweep never enters paragraph above (${minY} > ${p0Bottom})`);
    t.assert(maxY < p2Top, `sweep never enters paragraph below (${maxY} < ${p2Top})`);
  }
}
await t.snap('scoped-reading');

await release();
await t.until(() => lab.pass() === 'proposal' && marked().length === 1, 4000, 'scoped mark arrives');
t.equal(marked(), ['really quite'], 'only the hedge inside the selection is marked');
t.equal(editor.blockElement(3).querySelectorAll('[data-mark]').length, 0, 'paragraph above has no marks');
t.equal(editor.blockElement(7).querySelectorAll('[data-mark]').length, 0, 'paragraph below has no marks');
t.equal(cardTitle(), 'Mark hedges and filler Selection 1 marked', 'marks card keeps Selection pill');
await act('Done');

// --- 5. Scoped typo pass: fixes ONLY inside selection, outside typos untouched, Cmd+Z undoes -----

editor.select({ block: 5, offset: targetStart }, { block: 5, offset: targetEnd });
await t.settle();
await answer({ fixes: [{ n: 1, find: 'teh', replace: 'the', reason: 'Misspelled.' }] });
await t.chord('Cmd+K');
await waitMenuOpen();
await t.click(...t.center(row('Fix punctuation and typos')));
await waitMenuClosed();
await t.until(() => lab.pass() === 'proposal' && marked().length === 1, 4000, 'scoped typo arrives');
await act('Fix all');
t.equal(textOf(3), P0, 'paragraph above decoy typo untouched');
t.equal(textOf(7), P2, 'paragraph below decoy typo untouched');
t.equal(
  textOf(5),
  `Lead teh untouched. ${TARGET.replace('teh', 'the')} Tail teh untouched.`,
  'only the typo inside the selected slice was fixed; Lead and Tail typos untouched',
);
await t.chord('Cmd+Z');
t.same(html(), initialHtml, 'Cmd+Z cleanly undoes scoped typo fix');

// --- 6. Scoped trim: percentages against selection, cache, level switching, trimmed(), undo ------

editor.select({ block: 5, offset: targetStart }, { block: 5, offset: targetEnd });
await t.settle();
const SCOPED_TRIM = {
  sentences: [
    { s: 1, text: 'This first selected sentence has obvious teh padding here.', need: 5 }, // loses 5 words (In my view, + really quite)
    { s: 2, text: 'This second selected sentence carries real weight and must stay completely intact.', need: 5 },
    { s: 3, text: 'This third selected sentence is extra filler that can easily go right now.', need: 2 }, // 13 words
  ],
};
await answer(SCOPED_TRIM);
await t.chord('Cmd+K');
await waitMenuOpen();
await t.click(...t.center(level('Slight trim')));
await waitMenuClosed();
await t.until(() => lab.pass() === 'proposal', 4000, 'scoped Slight trim arrives');

// 39 words in selection: 10% = 4 words -> takes the 5-word padding cut only -> 39 -> 34 words (-13%).
t.equal(cardTitle(), 'Slight trim Selection 39 → 34 words · −13%', 'trim card measures against the 39-word selection, not the whole piece');
t.equal(faded(), ['In my view, ', 'really quite '], 'only padding inside selection is faded at 10%');
t.equal(editor.blockElement(3).querySelectorAll('[data-trim]').length, 0, 'paragraph above has no faded spans');
t.equal(editor.blockElement(7).querySelectorAll('[data-trim]').length, 0, 'paragraph below has no faded spans');
await t.snap('scoped-trim-proposal');

// Clicking a faded passage revives it and updates the scoped word count on the card.
{
  const firstFaded = [...editor.root.querySelectorAll('[data-trim]')].find((span) => span.textContent.includes('In my view'));
  await t.click(...t.center(firstFaded));
  t.equal(cardTitle(), 'Slight trim Selection 39 → 37 words · −5%', 'reviving a cut updates the scoped count');
  await t.click(...t.center(firstFaded));
  t.equal(cardTitle(), 'Slight trim Selection 39 → 34 words · −13%', 'clicking again fades it back');
}

// trimmed() (used by Markdown export & Post to X) leaves text outside the selection untouched.
{
  const preview = plainText(lab.trimmed(), { withoutGhost: true });
  t.assert(preview.includes(P0), 'trimmed() leaves paragraph above untouched');
  t.assert(preview.includes(P2), 'trimmed() leaves paragraph below untouched');
  t.assert(preview.includes('Lead teh untouched. This first selected sentence has obvious teh padding here.'), 'trimmed() trims only inside selection');
  t.assert(preview.includes('Tail teh untouched.'), 'trimmed() keeps suffix outside selection');
}

// Clear selection, re-open Lab menu -> preserves active pass scope, switching to Tighten more is instant (0 new AI requests)!
const reqCountBeforeSwitch = (await aiRequests()).length;
editor.select({ block: 3, offset: 0 }); // collapsed caret elsewhere
await t.settle();
await t.chord('Cmd+K');
await waitMenuOpen();
t.equal(scopeBar().hidden, false, 're-opening Lab with active scoped trim still shows scope bar');
t.equal(selectionBtn().classList.contains('is-active'), true, 'active scoped pass stays selected');
await t.click(...t.center(level('Tighten more')));
await waitMenuClosed();
await t.until(() => lab.pass() === 'proposal' && cardTitle().startsWith('Tighten more'), 2000, 'switched to Tighten more');
t.equal((await aiRequests()).length, reqCountBeforeSwitch, 'switching scoped trim levels reuses cached scoped answer');
t.equal(cardTitle(), 'Tighten more Selection 39 → 34 words · −13%', 'Tighten more stays scoped to Selection');

// Toggle to Whole piece from the popover -> cache key differs, triggers a fresh full-doc AI request!
await answer({
  sentences: [
    { s: 1, text: 'Above paragraph has teh decoy typo and lots of decoy padding that must never be touched when scoped.', need: 5 },
    { s: 2, text: 'Lead teh untouched.', need: 5 },
    { s: 3, text: 'This first selected sentence has obvious teh padding here.', need: 5 },
    { s: 4, text: 'This second selected sentence carries real weight and must stay completely intact.', need: 5 },
    { s: 5, text: 'This third selected sentence is extra filler that can easily go right now.', need: 2 },
    { s: 6, text: 'Tail teh untouched.', need: 5 },
    { s: 7, text: 'Below paragraph is intentionally long so that a whole-piece trim has a much larger word count than the selection alone.', need: 5 },
    { s: 8, text: 'Every sentence down here adds weight to the document and includes teh decoy word plus obvious padding.', need: 5 },
    { s: 9, text: 'Nothing in this closing paragraph should be scanned, marked, fixed, or faded during a scoped Lab pass.', need: 5 },
  ],
});
await t.chord('Cmd+K');
await waitMenuOpen();
await t.click(...t.center(documentBtn()));
await t.click(...t.center(level('Slight trim')));
await waitMenuClosed();
await t.until(() => lab.pass() === 'proposal' && lab.scope() === null, 4000, 'switched to whole-piece trim');
t.equal((await aiRequests()).length, reqCountBeforeSwitch + 1, 'switching to Whole piece did not collide with scoped trim cache');
t.equal(card.querySelector('.scope-wrap').hidden, true, 'whole-piece trim hides Selection pill');
await act('Cancel');

// Ghost all + Undo on a scoped trim leaves surrounding paragraphs untouched.
editor.select({ block: 5, offset: targetStart }, { block: 5, offset: targetEnd });
await t.settle();
await answer(SCOPED_TRIM);
await t.chord('Cmd+K');
await waitMenuOpen();
await t.click(...t.center(level('Slight trim')));
await waitMenuClosed();
await t.until(() => lab.pass() === 'proposal', 4000, 'scoped trim ready to ghost');
await act('Ghost all');
t.equal(editor.blocks[3].runs.some((r) => r.ghost), false, 'paragraph above has no ghosted runs');
t.equal(editor.blocks[7].runs.some((r) => r.ghost), false, 'paragraph below has no ghosted runs');
t.equal(editor.blocks[5].runs.some((r) => r.ghost), true, 'cuts inside selection were ghosted');
t.assert(plainText(editor.getState(), { withoutGhost: true }).includes('Lead teh untouched. This first selected sentence has obvious teh padding here.'), 'ghosted cuts trim only inside selection');
await t.chord('Cmd+Z');
t.same(html(), initialHtml, 'Cmd+Z undoes scoped Ghost all cleanly');

// --- 7. Vim Visual Line (V) selection defaults to Selection and scopes the pass ------------------

await load();
ui.set({ vim: true });
await t.settle();
keys.setMode('normal');
editor.focus();
editor.select({ block: 3, offset: 4 }); // P0 has 20 words
await t.settle();

await t.key('V');
t.equal(keys.mode, 'visual', 'V enters Vim visual line mode');
await answer({ marks: [{ n: 1, text: 'really quite', reason: 'Hedge in P0.' }] });
await t.chord('Cmd+K');
await waitMenuOpen();
t.equal(scopeBar().hidden, false, 'Vim V visual line shows scope bar');
t.equal(selectionBtn().disabled, false, 'Vim V 20-word paragraph is eligible');
t.equal(selectionBtn().classList.contains('is-active'), true, 'Vim V defaults to Selection');
await t.chord('Ctrl+K'); // wraps to 'Mark hedges and filler'
await t.key('Enter');
await waitMenuClosed();
await t.until(() => lab.pass() === 'proposal' && marked().length === 1, 4000, 'Vim V scoped mark arrives');
{
  const prompt = await lastPrompt();
  t.assert(prompt.includes('Above paragraph') && !prompt.includes('Below paragraph') && !prompt.includes('Lead teh'), 'Vim V sent ONLY the visually selected paragraph');
}
t.equal(cardTitle(), 'Mark hedges and filler Selection 1 marked', 'Vim V scoped pass shows Selection pill');
await act('Done');

ui.set({ vim: false });
await t.settle();
