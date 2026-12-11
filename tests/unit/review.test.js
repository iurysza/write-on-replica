import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  newReviewId,
  isReviewId,
  isValidReview,
  tidyReview,
  tidyReviews,
  resolveAnchor,
  remapReviews,
  wordDiff,
  partitionReviews,
  contentHash,
  anchorStateOf,
  transitionReview,
  canApplySuggestion,
  blockTextOf,
} from '../../web/src/doc/review.js';
import {
  htmlToBlocks,
  serialize,
  readable,
  parse,
  plainText,
} from '../../web/src/doc/format.js';

const blocksFrom = (lines) =>
  lines.map((line) => {
    if (line === '') return { kind: 'blank', runs: [] };
    if (line.startsWith('# ')) return { kind: 'h', level: 1, runs: [{ text: line.slice(2) }] };
    return { kind: 'p', runs: [{ text: line }] };
  });

// --- resolveAnchor -------------------------------------------------------------------------

test('resolveAnchor resolves paragraph anchors and rejects blank or out-of-range blocks', () => {
  const blocks = blocksFrom(['# Title', '', 'First paragraph here.', '', 'Second paragraph.']);

  const ok = resolveAnchor(blocks, { block: 2 });
  assert.equal(ok.ok, true);
  assert.equal(ok.scope, 'paragraph');
  assert.deepEqual(ok.anchor, {
    block: 2,
    start: 0,
    end: 'First paragraph here.'.length,
    quote: 'First paragraph here.',
    contentHash: contentHash('First paragraph here.'),
  });

  const blank = resolveAnchor(blocks, { block: 1 });
  assert.equal(blank.ok, false);
  assert.equal(blank.code, 'blank_block');

  const oob = resolveAnchor(blocks, { block: 99 });
  assert.equal(oob.ok, false);
  assert.equal(oob.code, 'invalid_block');

  const missing = resolveAnchor(blocks, {});
  assert.equal(missing.ok, false);
  assert.equal(missing.code, 'missing_anchor');
});

test('resolveAnchor resolves unique inline quotes with surrounding context', () => {
  const blocks = blocksFrom([
    '# Draft',
    '',
    'This opening sentence feels very good and clear.',
    'Another line without it.',
  ]);

  const res = resolveAnchor(blocks, { quote: 'very good' });
  assert.equal(res.ok, true);
  assert.equal(res.scope, 'inline');
  assert.equal(res.anchor.block, 2);
  assert.equal(res.anchor.start, 28);
  assert.equal(res.anchor.end, 37);
  assert.equal(res.anchor.quote, 'very good');
  assert.equal(res.anchor.contextBefore, ' opening sentence feels ');
  assert.equal(res.anchor.contextAfter, ' and clear.');
});

test('resolveAnchor reports quote_not_found and ambiguous_quote cleanly, and disambiguates by block or occurrence', () => {
  const blocks = blocksFrom([
    'The quick fox leaps over the fence.',
    'Another quick fox watches quietly.',
    'A quick fox sleeps beside a quick fox.',
  ]);

  const missing = resolveAnchor(blocks, { quote: 'slow turtle' });
  assert.equal(missing.ok, false);
  assert.equal(missing.code, 'quote_not_found');

  const ambig = resolveAnchor(blocks, { quote: 'quick fox' });
  assert.equal(ambig.ok, false);
  assert.equal(ambig.code, 'ambiguous_quote');
  assert.equal(ambig.matches.length, 4);
  assert.deepEqual(
    ambig.matches.map((m) => [m.occurrence, m.block]),
    [[1, 0], [2, 1], [3, 2], [4, 2]],
  );

  const byBlock = resolveAnchor(blocks, { block: 1, quote: 'quick fox' });
  assert.equal(byBlock.ok, true);
  assert.equal(byBlock.anchor.block, 1);

  // Repeated inside block 2 without occurrence is still ambiguous.
  const ambigInBlock = resolveAnchor(blocks, { block: 2, quote: 'quick fox' });
  assert.equal(ambigInBlock.ok, false);
  assert.equal(ambigInBlock.code, 'ambiguous_quote');
  assert.equal(ambigInBlock.matches.length, 2);

  const byBlockAndOcc = resolveAnchor(blocks, { block: 2, quote: 'quick fox', occurrence: 2 });
  assert.equal(byBlockAndOcc.ok, true);
  assert.equal(byBlockAndOcc.anchor.block, 2);
  assert.equal(byBlockAndOcc.anchor.start, 'A quick fox sleeps beside a '.length);

  const byGlobalOcc = resolveAnchor(blocks, { quote: 'quick fox', occurrence: 3 });
  assert.equal(byGlobalOcc.ok, true);
  assert.equal(byGlobalOcc.anchor.block, 2);
  assert.equal(byGlobalOcc.anchor.start, 2);

  const badOcc = resolveAnchor(blocks, { quote: 'quick fox', occurrence: 9 });
  assert.equal(badOcc.ok, false);
  assert.equal(badOcc.code, 'occurrence_out_of_range');
  assert.equal(badOcc.matches, 4);
});

// --- remapReviews --------------------------------------------------------------------------

test('remapReviews shifts block indices on insertions and deletions above anchored items', () => {
  const prev = blocksFrom(['First paragraph.', 'Second has target phrase here.', 'Third paragraph.']);
  const inlineAnchor = resolveAnchor(prev, { quote: 'target phrase' }).anchor;
  const paraAnchor = resolveAnchor(prev, { block: 2 }).anchor;
  const reviews = [
    { id: 'r1', kind: 'general', scope: 'document', body: 'Overall great.', status: 'open', createdAt: 1 },
    { id: 'r2', kind: 'comment', scope: 'inline', body: 'Tighten.', status: 'open', anchor: inlineAnchor, createdAt: 2 },
    { id: 'r3', kind: 'comment', scope: 'paragraph', body: 'Shorten.', status: 'open', anchor: paraAnchor, createdAt: 3 },
  ];

  const inserted = blocksFrom(['Intro.', '', 'First paragraph.', 'Second has target phrase here.', 'Third paragraph.']);
  const afterInsert = remapReviews(reviews, prev, inserted);
  assert.equal(afterInsert[0].scope, 'document');
  assert.equal(afterInsert[1].anchor.block, 3);
  assert.equal(afterInsert[1].anchor.start, inlineAnchor.start);
  assert.equal(afterInsert[2].anchor.block, 4);

  const deleted = blocksFrom(['Second has target phrase here.', 'Third paragraph.']);
  const afterDelete = remapReviews(reviews, prev, deleted);
  assert.equal(afterDelete[1].anchor.block, 0);
  assert.equal(afterDelete[2].anchor.block, 1);
});

test('remapReviews tracks inline offset shifts within an edited paragraph and uses context fallback', () => {
  const prev = blocksFrom(['Start with alpha, keep alpha, end with alpha.']);
  const mid = resolveAnchor(prev, { quote: 'alpha', occurrence: 2 }).anchor;
  const review = { id: 'r1', kind: 'suggestion', scope: 'inline', body: 'Vary word', suggestion: 'beta', status: 'open', anchor: mid, createdAt: 10 };

  // Edit before the anchored quote: offset shifts forward cleanly.
  const shifted = blocksFrom(['Really start with alpha, keep alpha, end with alpha.']);
  const [rShifted] = remapReviews([review], prev, shifted);
  assert.equal(rShifted.anchor.detached, undefined);
  assert.equal(rShifted.anchor.start, mid.start + 7);
  assert.equal(shifted[0].runs[0].text.slice(rShifted.anchor.start, rShifted.anchor.end), 'alpha');

  // Move sentence to another block: contextBefore/contextAfter picks the exact matching occurrence!
  const moved = blocksFrom([
    'A brand new alpha line.',
    'Start with alpha, keep alpha, end with alpha.',
  ]);
  const [rMoved] = remapReviews([review], prev, moved);
  assert.equal(rMoved.anchor.block, 1);
  assert.equal(rMoved.anchor.start, mid.start);
  assert.equal(rMoved.anchor.detached, undefined);
});

test('remapReviews marks anchor detached when quoted text is deleted and re-attaches on restore', () => {
  const prev = blocksFrom(['Keep this sentence.', 'Delete this unique phrase soon.']);
  const anchor = resolveAnchor(prev, { quote: 'unique phrase' }).anchor;
  const review = { id: 'r1', kind: 'comment', scope: 'inline', body: 'Check phrasing', status: 'open', anchor, createdAt: 1 };

  const wiped = blocksFrom(['Keep this sentence.', 'Completely rewritten line.']);
  const [detached] = remapReviews([review], prev, wiped);
  assert.equal(detached.anchor.detached, true);
  assert.equal(detached.anchor.quote, 'unique phrase');

  // Undo restores the text -> remapReviews re-attaches cleanly!
  const [reattached] = remapReviews([detached], wiped, prev);
  assert.equal(reattached.anchor.detached, undefined);
  assert.equal(reattached.anchor.block, 1);
  assert.equal(reattached.anchor.start, anchor.start);
});

// --- wordDiff ------------------------------------------------------------------------------

test('wordDiff produces accurate word-level segments that reconstruct both sides', () => {
  const pairs = [
    ['The quick brown fox jumps.', 'The fast red fox leaps.'],
    ['very good', 'sharp'],
    ['same text', 'same text'],
    ['remove this', ''],
    ['', 'brand new'],
    ['Keep   spacing intact.', 'Keep   spacing clean.'],
  ];
  for (const [before, after] of pairs) {
    const segs = wordDiff(before, after);
    const left = segs.filter((s) => s.kind !== 'ins').map((s) => s.text).join('');
    const right = segs.filter((s) => s.kind !== 'del').map((s) => s.text).join('');
    assert.equal(left, before, `reconstructs before for "${before}"`);
    assert.equal(right, after, `reconstructs after for "${after}"`);
  }

  const diff = wordDiff('This is very good work.', 'This is sharp work.');
  assert.deepEqual(diff, [
    { kind: 'same', text: 'This is ' },
    { kind: 'del', text: 'very good' },
    { kind: 'ins', text: 'sharp' },
    { kind: 'same', text: ' work.' },
  ]);
});

// --- validation & ordering -----------------------------------------------------------------

test('tidyReviews validates items, strips invalid entries, and partitionReviews sorts cleanly', () => {
  const id = newReviewId();
  assert.equal(isReviewId(id), true);

  const items = [
    { id: 'r_late', kind: 'comment', scope: 'inline', body: 'Later', status: 'open', anchor: { block: 4, start: 2, end: 6, quote: 'word' }, createdAt: 20 },
    { id: 'r_gen', kind: 'general', scope: 'document', body: 'Big picture', author: ' Reviewer ', status: 'open', createdAt: 30 },
    { id: 'r_early', kind: 'suggestion', scope: 'inline', body: '', suggestion: 'better', status: 'open', anchor: { block: 1, start: 0, end: 4, quote: 'good' }, createdAt: 10 },
    { id: 'r_bad', kind: 'bogus', scope: 'inline', body: 'bad', status: 'open', createdAt: 1 },
    { id: 'r_early', kind: 'comment', scope: 'inline', body: 'duplicate id', status: 'open', anchor: { block: 0, start: 0, end: 1, quote: 'a' }, createdAt: 99 },
  ];

  const clean = tidyReviews(items);
  assert.equal(clean.length, 3);
  assert.equal(clean.find((r) => r.id === 'r_gen').author, 'Reviewer');
  assert.equal(isValidReview(tidyReview(clean[0])), true);

  const { general, anchored } = partitionReviews(clean, { status: 'open' });
  assert.deepEqual(general.map((r) => r.id), ['r_gen']);
  assert.deepEqual(anchored.map((r) => r.id), ['r_early', 'r_late']);
});

// --- format persistence --------------------------------------------------------------------

test('format serialize omits reviews when empty, persists when non-empty, and never leaks into readable() or plainText()', () => {
  const base = {
    html: '<p># Title</p><p><br></p><p>A plain paragraph to review.</p>',
    groups: {},
    overflow: '',
  };

  // Plain document with no reviews stays plain Markdown (no write_on comment).
  const plainSaved = serialize(base);
  assert.equal(plainSaved, '# Title\n\nA plain paragraph to review.\n');
  assert.equal(serialize({ ...base, reviews: [] }), plainSaved, 'empty reviews array produces identical bytes');
  assert.equal('reviews' in parse(plainSaved).state, false, 'parsed plain file omits reviews key');

  // With reviews present, serialize stores them in write_on meta and parse restores them.
  const blocks = htmlToBlocks(base.html);
  const anchor = resolveAnchor(blocks, { quote: 'plain paragraph' }).anchor;
  const reviews = [
    { id: 'rgen001', kind: 'general', scope: 'document', author: 'Agent', body: 'Clear structure.', status: 'open', createdAt: 1000 },
    { id: 'rsug002', kind: 'suggestion', scope: 'inline', author: 'Agent', body: 'More vivid', suggestion: 'crisp paragraph', status: 'open', anchor, createdAt: 1001 },
  ];
  const withReviews = { ...base, reviews };
  const saved = serialize(withReviews);
  assert.match(saved, /<!-- write_on \{.*"reviews":\[/);

  const roundTripped = parse(saved);
  assert.equal(roundTripped.note, null);
  assert.deepEqual(roundTripped.state.reviews, reviews);

  // readable() and plainText() (Markdown export & Post to X) NEVER include review comments!
  const readOut = readable(withReviews);
  assert.equal(readOut.includes('Clear structure.'), false, 'readable() omits general review comments');
  assert.equal(readOut.includes('crisp paragraph'), false, 'readable() omits review suggestions');
  assert.equal(readOut.includes('"reviews"'), false, 'readable() omits reviews key');

  const mdExport = plainText(withReviews, { withoutGhost: true, markdown: true });
  const xExport = plainText(withReviews, { withoutGhost: true, headingMarker: false });
  assert.equal(mdExport, '# Title\n\nA plain paragraph to review.');
  assert.equal(xExport, 'Title\n\nA plain paragraph to review.');

  // Clearing reviews restores byte-for-byte clean plain Markdown!
  const cleared = serialize({ ...withReviews, reviews: [] });
  assert.equal(cleared, plainSaved);
});

test('parse remaps reviews when Markdown is edited outside Write On', () => {
  const base = {
    html: '<p># Title</p><p><br></p><p>First line.</p><p><br></p><p>Keep this target phrase intact.</p>',
    groups: {},
    overflow: '',
  };
  const blocks = htmlToBlocks(base.html);
  const anchor = resolveAnchor(blocks, { quote: 'target phrase' }).anchor;
  const reviews = [
    { id: 'rrem001', kind: 'comment', scope: 'inline', body: 'Nice phrase', status: 'open', anchor, createdAt: 1000 },
  ];
  const saved = serialize({ ...base, reviews });
  // Simulate external editor prepending a paragraph before the anchored paragraph.
  const externallyEdited = saved.replace('First line.', 'New intro.\n\nFirst line.');
  const { state } = parse(externallyEdited);
  assert.equal(state.reviews.length, 1);
  assert.equal(state.reviews[0].anchor.detached, undefined);
  const newBlocks = htmlToBlocks(state.html);
  const a = state.reviews[0].anchor;
  assert.equal(newBlocks[a.block].runs.map((r) => r.text).join('').slice(a.start, a.end), 'target phrase');
});

// --- M12: explicit anchor/item state, content hash and the apply guard ----------------------

const textAt = (blocks, i) => blockTextOf(blocks[i]);
const suggestionOn = (blocks, where, suggestion, id = 'rsug') => {
  const res = resolveAnchor(blocks, where);
  assert.equal(res.ok, true, `anchor resolves: ${JSON.stringify(where)}`);
  return { id, kind: 'suggestion', scope: res.scope, body: '', suggestion, status: 'open', anchor: res.anchor, createdAt: 1 };
};

test('contentHash is a deterministic 8-hex FNV-1a and every created anchor stores it', () => {
  assert.equal(contentHash(''), '811c9dc5');
  assert.equal(contentHash('a'), 'e40c292c');
  assert.equal(contentHash('hello'), contentHash('hello'));
  assert.notEqual(contentHash('hello'), contentHash('hellp'));
  assert.match(contentHash('Ünïcødé 🎉'), /^[0-9a-f]{8}$/);

  const blocks = blocksFrom(['Read the opening line.', '', 'Keep the closing bright.']);
  assert.equal(resolveAnchor(blocks, { block: 0 }).anchor.contentHash, contentHash('Read the opening line.'));
  assert.equal(resolveAnchor(blocks, { quote: 'opening' }).anchor.contentHash, contentHash('opening'));

  // Older saved files have no contentHash: tidyReview fills it from the quote.
  const legacy = { id: 'rold', kind: 'comment', scope: 'inline', body: 'x', status: 'open', createdAt: 1, anchor: { block: 0, start: 5, end: 8, quote: 'the' } };
  assert.equal(tidyReview(legacy).anchor.contentHash, contentHash('the'));
  // A malformed stored hash is replaced, a good one kept.
  assert.equal(tidyReview({ ...legacy, anchor: { ...legacy.anchor, contentHash: 'nope' } }).anchor.contentHash, contentHash('the'));
  assert.equal(tidyReview({ ...legacy, anchor: { ...legacy.anchor, contentHash: 'deadbeef' } }).anchor.contentHash, 'deadbeef');
});

test('anchorStateOf tags document, attached and detached anchors', () => {
  const blocks = blocksFrom(['Read the opening line.']);
  assert.deepEqual(anchorStateOf({ scope: 'document', kind: 'general' }), { kind: 'document' });
  const item = suggestionOn(blocks, { quote: 'opening' }, 'first');
  assert.deepEqual(anchorStateOf(item), { kind: 'attached', block: 0, start: 9, end: 16, quote: 'opening', contentHash: contentHash('opening') });
  const gone = { ...item, anchor: { ...item.anchor, detached: true } };
  assert.equal(anchorStateOf(gone).kind, 'detached');
  // Legacy anchor without a hash still reports the hash of its quote.
  const { contentHash: _drop, ...bare } = item.anchor;
  assert.equal(anchorStateOf({ ...item, anchor: bare }).contentHash, contentHash('opening'));
});

test('transitionReview: open -> applied | resolved, applied -> open on undo, resolved -> open on reopen, others no-op', () => {
  const blocks = blocksFrom(['Read the opening line.']);
  const open = suggestionOn(blocks, { quote: 'opening' }, 'first');
  const applied = transitionReview(open, { type: 'apply' });
  assert.equal(applied.status, 'applied');
  assert.equal(transitionReview(applied, { type: 'apply' }), applied, 'apply twice is a no-op');
  assert.equal(transitionReview(applied, { type: 'resolve' }), applied, 'cannot resolve an applied item');
  const shifted = { ...open.anchor, start: 0, end: 7 };
  const undone = transitionReview(applied, { type: 'undoApply', prevAnchor: shifted });
  assert.equal(undone.status, 'open');
  assert.deepEqual(undone.anchor, shifted);
  assert.equal(transitionReview(open, { type: 'undoApply' }), open, 'undoApply only from applied');

  const resolved = transitionReview(open, { type: 'resolve' });
  assert.equal(resolved.status, 'resolved');
  assert.equal(transitionReview(resolved, { type: 'apply' }), resolved, 'cannot apply a resolved item');
  assert.equal(transitionReview(resolved, { type: 'reopen' }).status, 'open');
  assert.equal(transitionReview(open, { type: 'reopen' }), open);

  const comment = { ...open, kind: 'comment' };
  assert.equal(transitionReview(comment, { type: 'apply' }), comment, 'comments are never applied');
  assert.equal(transitionReview(open, { type: 'bogus' }), open);

  const general = { id: 'g', kind: 'general', scope: 'document', body: 'b', status: 'open', createdAt: 1 };
  assert.equal(transitionReview(general, { type: 'remap', prevBlocks: blocks, nextBlocks: blocksFrom(['x']) }), general);
  const remapped = transitionReview(open, { type: 'remap', prevBlocks: blocks, nextBlocks: blocksFrom(['New intro.', 'Read the opening line.']) });
  assert.equal(remapped.anchor.block, 1);
});

test('canApplySuggestion guards every scope and status', () => {
  const blocks = blocksFrom(['Read the opening line.', '', 'Keep the closing bright.']);
  const inline = suggestionOn(blocks, { quote: 'opening' }, 'first');
  const para = suggestionOn(blocks, { block: 2 }, 'Keep it bright.');

  assert.deepEqual(canApplySuggestion(inline, blocks), { ok: true, block: 0, start: 9, end: 16 });
  assert.deepEqual(canApplySuggestion(para, blocks), { ok: true, block: 2, start: 0, end: 'Keep the closing bright.'.length });

  const general = { id: 'g', kind: 'general', scope: 'document', body: 'b', status: 'open', createdAt: 1 };
  assert.equal(canApplySuggestion(general, blocks).code, 'not_suggestion');
  assert.equal(canApplySuggestion({ ...inline, kind: 'comment' }, blocks).code, 'not_suggestion');
  assert.equal(canApplySuggestion({ ...inline, status: 'applied' }, blocks).code, 'not_open');
  assert.equal(canApplySuggestion({ ...inline, status: 'resolved' }, blocks).code, 'not_open');
  assert.equal(canApplySuggestion({ ...inline, anchor: { ...inline.anchor, detached: true } }, blocks).code, 'detached');
  assert.equal(canApplySuggestion({ ...inline, anchor: { ...inline.anchor, block: 9 } }, blocks).code, 'detached');

  // Text changed under the anchor: refused for inline AND paragraph.
  const edited = blocksFrom(['Read the opening lines.', '', 'Keep the closing bright and warm.']);
  assert.equal(canApplySuggestion(para, edited).code, 'stale_anchor', 'paragraph scope checks the whole paragraph');
  const movedText = blocksFrom(['Read the OPENING line.', '', 'Keep the closing bright.']);
  assert.equal(canApplySuggestion(inline, movedText).code, 'stale_anchor', 'inline scope checks its slice');
  // A hash that disagrees with the quote is refused too.
  assert.equal(canApplySuggestion({ ...inline, anchor: { ...inline.anchor, contentHash: '00000000' } }, blocks).code, 'stale_anchor');
});

test('Finding 4 (B2): an edited paragraph-scope suggestion detaches, refuses to apply, and re-attaches on undo', () => {
  const original = blocksFrom(['# Notes', '', 'The draft paragraph says too much.', '', 'Closing words.']);
  const item = suggestionOn(original, { block: 2 }, 'The draft says less.');
  const comment = { ...item, id: 'rcom', kind: 'comment', body: 'Shorter?' };

  const typed = blocksFrom(['# Notes', '', 'The draft paragraph says too much, I added this.', '', 'Closing words.']);
  const [afterEdit, commentAfter] = remapReviews([item, comment], original, typed);
  assert.equal(afterEdit.anchor.detached, true, 'suggestion detaches when its paragraph is edited');
  assert.equal(afterEdit.anchor.quote, 'The draft paragraph says too much.', 'keeps the text it was made against');
  assert.equal(canApplySuggestion(afterEdit, typed).ok, false, 'apply is refused, the edit is safe');
  assert.equal(commentAfter.anchor.detached, undefined, 'a paragraph comment follows the edit');
  assert.equal(commentAfter.anchor.quote, textAt(typed, 2));

  // Even a stale still-attached anchor (e.g. an old file) cannot overwrite the edit.
  assert.equal(canApplySuggestion(item, typed).code, 'stale_anchor');

  const [afterUndo] = remapReviews([afterEdit], typed, original);
  assert.equal(afterUndo.anchor.detached, undefined, 'undo back to the exact text re-attaches');
  assert.equal(afterUndo.anchor.block, 2);
  assert.deepEqual(canApplySuggestion(afterUndo, original), { ok: true, block: 2, start: 0, end: textAt(original, 2).length });

  // Inserting a paragraph above still follows it without detaching.
  const above = blocksFrom(['# Notes', '', 'New intro.', '', 'The draft paragraph says too much.', '', 'Closing words.']);
  const [shifted] = remapReviews([item], original, above);
  assert.equal(shifted.anchor.block, 4);
  assert.equal(canApplySuggestion(shifted, above).ok, true);
});

test('Finding 10 (B7): a short quote does not jump to an unrelated match when its words are deleted', () => {
  const original = blocksFrom(['Read the opening line.', '', 'Keep the closing bright.']);
  const item = suggestionOn(original, { block: 0, quote: 'the' }, 'this');
  assert.equal(item.anchor.contextBefore, 'Read ');

  const deleted = blocksFrom(['Read opening line.', '', 'Keep the closing bright.']);
  const [gone] = remapReviews([item], original, deleted);
  assert.equal(gone.anchor.detached, true, 'detaches instead of jumping to block 2');
  assert.equal(canApplySuggestion(gone, deleted).code, 'detached');

  // Later edits elsewhere must not let the detached anchor latch onto block 2 either.
  const later = blocksFrom(['Read opening line.', '', 'Keep the closing bright!']);
  const [stillGone] = remapReviews([gone], deleted, later);
  assert.equal(stillGone.anchor.detached, true);

  // Undo of the deletion re-attaches in block 0.
  const [back] = remapReviews([gone], deleted, original);
  assert.equal(back.anchor.detached, undefined);
  assert.deepEqual([back.anchor.block, back.anchor.start], [0, 5]);
  assert.equal(canApplySuggestion(back, original).ok, true);

  // Moving paragraph 0 (with its context) below block 2 re-attaches there.
  const moved = blocksFrom(['Keep the closing bright.', '', 'Read the opening line.']);
  const [follow] = remapReviews([item], original, moved);
  assert.equal(follow.anchor.detached, undefined);
  assert.deepEqual([follow.anchor.block, follow.anchor.start], [2, 5]);
  assert.equal(canApplySuggestion(follow, moved).ok, true);

  // An anchor with no context only re-attaches to a whole-paragraph match.
  const whole = blocksFrom(['the', '', 'Keep the closing bright.']);
  const bare = suggestionOn(whole, { block: 0, quote: 'the' }, 'a');
  assert.equal(bare.anchor.contextBefore, undefined);
  const wiped = blocksFrom(['', '', 'Keep the closing bright.']);
  const [bareGone] = remapReviews([bare], whole, wiped);
  assert.equal(bareGone.anchor.detached, true, 'no-context quote does not jump into a sentence');
});

// Seeded PRNG (mulberry32) so failures reproduce.
function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test('property: canApplySuggestion ok implies the target slice equals the quote, across random edits and undos', () => {
  const WORDS = ['the', 'a', 'opening', 'line', 'keep', 'bright', 'read', 'closing', 'and', 'warm'];
  const base = ['Read the opening line and keep it.', 'A middle line with the words.', 'Keep the closing bright and warm.'];
  let checks = 0;
  let oks = 0;
  for (let seed = 1; seed <= 300; seed += 1) {
    const rnd = seeded(seed);
    const pick = (list) => list[Math.floor(rnd() * list.length)];
    let blocks = blocksFrom(base);
    const items = [
      suggestionOn(blocks, { block: 0, quote: 'the' }, 'this', 'r1'),
      suggestionOn(blocks, { block: 2, quote: 'closing' }, 'final', 'r2'),
      suggestionOn(blocks, { block: 1 }, 'A shorter middle.', 'r3'),
      suggestionOn(blocks, { block: 2 }, 'Stay bright.', 'r4'),
    ];
    let reviews = items;
    const history = [];
    for (let step = 0; step < 25; step += 1) {
      const texts = blocks.map(blockTextOf);
      let nextTexts = texts.slice();
      const op = rnd();
      if (op < 0.2 && history.length) {
        nextTexts = history.pop();
      } else {
        history.push(texts);
        const b = Math.floor(rnd() * nextTexts.length);
        const t = nextTexts[b];
        const at = Math.floor(rnd() * (t.length + 1));
        if (op < 0.45) nextTexts[b] = `${t.slice(0, at)}${pick(WORDS)} ${t.slice(at)}`;
        else if (op < 0.7) nextTexts[b] = `${t.slice(0, at)}${t.slice(Math.min(t.length, at + 1 + Math.floor(rnd() * 6)))}`;
        else if (op < 0.8) nextTexts.splice(b, 0, `${pick(WORDS)} new ${pick(WORDS)}.`);
        else if (op < 0.9 && nextTexts.length > 1) nextTexts.splice(b, 1);
        else {
          const [moved] = nextTexts.splice(b, 1);
          nextTexts.splice(Math.floor(rnd() * (nextTexts.length + 1)), 0, moved);
        }
      }
      const next = blocksFrom(nextTexts.map((t) => t || 'x'));
      reviews = remapReviews(reviews, blocks, next);
      blocks = next;
      for (const item of reviews) {
        const guard = canApplySuggestion(item, blocks);
        checks += 1;
        if (!guard.ok) continue;
        oks += 1;
        const slice = blockTextOf(blocks[guard.block]).slice(guard.start, guard.end);
        assert.equal(slice, item.anchor.quote, `seed ${seed} step ${step} ${item.id}: slice equals quote`);
        assert.equal(contentHash(slice), item.anchor.contentHash, `seed ${seed} step ${step} ${item.id}: hash matches`);
        if (item.scope === 'paragraph') assert.equal(slice, blockTextOf(blocks[guard.block]), 'paragraph scope covers the whole paragraph');
      }
    }
  }
  assert.ok(oks > 100 && oks < checks, `exercised both outcomes (${oks}/${checks})`);
});
