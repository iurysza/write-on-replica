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
