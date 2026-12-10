import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveTarget, groupAtCaret, groupForSelection } from '../../web/src/doc/target.js';
import { htmlToBlocks } from '../../web/src/doc/format.js';
import { textOf } from '../../web/src/doc/blocks.js';

const B = (html) => htmlToBlocks(html);
const caret = (block, offset) => ({ start: { block, offset }, end: { block, offset }, collapsed: true });
const range = (block, start, end) => ({ start: { block, offset: start }, end: { block, offset: end }, collapsed: start === end });
/** A selection covering `needle` in block 0. */
const over = (blocks, needle, block = 0) => {
  const at = textOf(blocks[block]).indexOf(needle);
  return range(block, at, at + needle.length);
};

const PLAIN = '<p>Editors can make tough calls about the ending. Then you ship. Then you wait.</p>';
const GROUPS = {
  w: { scope: 'word', variants: ['tough calls', 'hard choices'], active: 0 },
  s: { scope: 'sentence', variants: ['Then you ship.', 'Then it goes out.'], active: 0 },
  para: { scope: 'paragraph', variants: ['A whole paragraph. In two sentences.', 'Another.'], active: 0 },
};

// --- with nothing selected ------------------------------------------------------------------

test('with no selection the target is the word at the caret', () => {
  const blocks = B(PLAIN);
  const at = textOf(blocks[0]).indexOf('tough') + 2;
  assert.deepEqual(resolveTarget(blocks, {}, caret(0, at)), { vid: null, scope: 'word', block: 0, start: 17, end: 22, text: 'tough' });
});

test('a caret just after a word, or after its punctuation, still means that word', () => {
  const blocks = B(PLAIN);
  const text = textOf(blocks[0]);
  assert.equal(resolveTarget(blocks, {}, caret(0, text.indexOf('tough') + 5)).text, 'tough');
  assert.equal(resolveTarget(blocks, {}, caret(0, text.indexOf('ending.') + 7)).text, 'ending');
});

test('there is no target on a blank line, between paragraphs, or without a selection', () => {
  const blocks = B('<p><br></p><p>Some words</p>');
  assert.equal(resolveTarget(blocks, {}, caret(0, 0)), null);
  assert.equal(resolveTarget(blocks, {}, null), null);
  assert.equal(resolveTarget(blocks, {}, { start: { block: 0, offset: 0 }, end: { block: 1, offset: 4 }, collapsed: false }), null);
});

test('a caret inside a group, or at either edge of it, targets that group', () => {
  const blocks = B('<p>Editors can make <span data-vid="w">tough calls</span> about it.</p>');
  const expected = { vid: 'w', scope: 'word', block: 0, start: 17, end: 28, text: 'tough calls' };
  for (const offset of [17, 20, 23, 28]) assert.deepEqual(resolveTarget(blocks, GROUPS, caret(0, offset)), expected, `offset ${offset}`);
  assert.equal(resolveTarget(blocks, GROUPS, caret(0, 14)).text, 'make', 'a word beside the group is its own target');
});

test('anywhere in a paragraph group the target is that group', () => {
  const blocks = B('<p data-vid="para">A whole paragraph. In two sentences.</p>');
  const expected = { vid: 'para', scope: 'paragraph', block: 0, start: 0, end: 36, text: 'A whole paragraph. In two sentences.' };
  assert.deepEqual(resolveTarget(blocks, GROUPS, caret(0, 9)), expected);
  assert.deepEqual(resolveTarget(blocks, GROUPS, range(0, 2, 7)), expected);
});

// --- with a selection ------------------------------------------------------------------------

test('a selected phrase is a word-scope target, trimmed of the spaces around it', () => {
  const blocks = B(PLAIN);
  const at = textOf(blocks[0]).indexOf('tough calls');
  assert.deepEqual(resolveTarget(blocks, {}, range(0, at - 1, at + 12)), { vid: null, scope: 'word', block: 0, start: at, end: at + 11, text: 'tough calls' });
});

test('whole sentences make a sentence target and the whole of a longer paragraph a paragraph target', () => {
  const blocks = B(PLAIN);
  assert.equal(resolveTarget(blocks, {}, over(blocks, 'Then you ship.')).scope, 'sentence');
  assert.equal(resolveTarget(blocks, {}, over(blocks, 'Then you ship. Then you wait.')).scope, 'sentence');
  const all = resolveTarget(blocks, {}, range(0, 0, textOf(blocks[0]).length));
  assert.deepEqual([all.scope, all.start, all.end], ['paragraph', 0, textOf(blocks[0]).length]);
});

test('a heading selected whole is a sentence', () => {
  const blocks = B('<p># Write it more than one way</p>');
  const target = resolveTarget(blocks, {}, range(0, 0, 26));
  assert.deepEqual([target.scope, target.text], ['sentence', 'Write it more than one way']);
});

test('a selection of nothing but spaces has no target', () => {
  assert.equal(resolveTarget(B('<p>one   two</p>'), {}, range(0, 3, 6)), null);
});

test('a selection inside a group, or exactly over it, targets the group', () => {
  const blocks = B('<p>Editors can make <span data-vid="w">tough calls</span> about it.</p>');
  assert.equal(resolveTarget(blocks, GROUPS, range(0, 19, 22)).vid, 'w');
  assert.deepEqual(resolveTarget(blocks, GROUPS, range(0, 17, 28)), { vid: 'w', scope: 'word', block: 0, start: 17, end: 28, text: 'tough calls' });
});

test('a selection that cuts into a group grows to take all of it, as a new target', () => {
  const blocks = B('<p>Editors can make <span data-vid="w">tough calls</span> about it.</p>');
  const target = resolveTarget(blocks, GROUPS, range(0, 12, 22)); // "make tough"
  assert.deepEqual(target, { vid: null, scope: 'word', block: 0, start: 12, end: 28, text: 'make tough calls' });
});

// --- asking for a scope ----------------------------------------------------------------------

test('asking for a scope gives the word, sentence or paragraph around the same spot', () => {
  const blocks = B(PLAIN);
  const text = textOf(blocks[0]);
  const spot = caret(0, text.indexOf('ship') + 1);
  assert.equal(resolveTarget(blocks, {}, spot, 'word').text, 'ship');
  assert.deepEqual(
    resolveTarget(blocks, {}, spot, 'sentence'),
    { vid: null, scope: 'sentence', block: 0, start: text.indexOf('Then you ship.'), end: text.indexOf('Then you ship.') + 14, text: 'Then you ship.' },
  );
  const paragraph = resolveTarget(blocks, {}, spot, 'paragraph');
  assert.deepEqual([paragraph.scope, paragraph.start, paragraph.end], ['paragraph', 0, text.length]);
});

test('a scope asked for where a group of that scope already stands gives that group', () => {
  const blocks = B('<p>First. <span data-vid="s">Then you ship.</span> Last.</p>');
  const inside = caret(0, 12);
  assert.equal(resolveTarget(blocks, GROUPS, inside, 'sentence').vid, 's');
  const paragraph = resolveTarget(blocks, GROUPS, inside, 'paragraph');
  assert.deepEqual([paragraph.vid, paragraph.scope, paragraph.text], [null, 'paragraph', 'First. Then you ship. Last.']);
});

test('a one-sentence paragraph asked for as a paragraph is still a paragraph target', () => {
  const blocks = B('<p>Just the one sentence.</p>');
  assert.equal(resolveTarget(blocks, {}, caret(0, 3), 'paragraph').scope, 'paragraph');
});

test('positions hold for text outside the basic plane', () => {
  const blocks = B('<p>naïve 👍🏽 café</p>');
  const text = textOf(blocks[0]);
  const target = resolveTarget(blocks, {}, caret(0, text.indexOf('café') + 2));
  assert.deepEqual([target.text, target.start], ['café', text.indexOf('café')]);
});

// --- the group a caret is on -----------------------------------------------------------------

test('a line caret is on an inline group from one edge to the other', () => {
  const blocks = B('<p>Make <span data-vid="w">tough calls</span> now.</p>');
  const on = (offset) => groupAtCaret(blocks, GROUPS, { block: 0, offset });
  assert.deepEqual([on(4), on(5), on(10), on(16), on(17)], [null, 'w', 'w', 'w', null]);
});

test('a block caret is on an inline group only when the character under it is in it', () => {
  const blocks = B('<p>Make <span data-vid="w">tough calls</span> now.</p>');
  const on = (offset) => groupAtCaret(blocks, GROUPS, { block: 0, offset }, { onCharacter: true });
  assert.deepEqual([on(4), on(5), on(15), on(16)], [null, 'w', 'w', null]);
});

test('a caret anywhere in a paragraph group is on it, and one nowhere is on nothing', () => {
  const blocks = B('<p data-vid="para">A whole paragraph. In two sentences.</p><p>Plain.</p>');
  assert.equal(groupAtCaret(blocks, GROUPS, { block: 0, offset: 3 }), 'para');
  assert.equal(groupAtCaret(blocks, GROUPS, { block: 0, offset: 3 }, { onCharacter: true }), 'para');
  assert.equal(groupAtCaret(blocks, GROUPS, { block: 1, offset: 2 }), null);
  assert.equal(groupAtCaret(blocks, GROUPS, null), null);
  assert.equal(groupAtCaret(blocks, GROUPS, { block: 9, offset: 0 }), null);
  // A mark whose group is gone is not a group.
  assert.equal(groupAtCaret(B('<p>A <span data-vid="gone">word</span>.</p>'), GROUPS, { block: 0, offset: 3 }), null);
});

// --- the group a visual selection acts on ----------------------------------------------------

test('groupForSelection resolves a single char, partial overlap, enclosing plain text, or V on a line with one group', () => {
  const blocks = B('<p>The <span data-vid="w">quick brown</span> fox jumps.</p><p>Plain second line.</p>');
  const text0 = textOf(blocks[0]);
  const start = text0.indexOf('quick brown');
  const end = start + 'quick brown'.length;

  // Single character inside the group (`v` on 'q' or 'n').
  assert.equal(groupForSelection(blocks, GROUPS, { start: { block: 0, offset: start }, end: { block: 0, offset: start + 1 } }, { block: 0, offset: start }), 'w');
  assert.equal(groupForSelection(blocks, GROUPS, { start: { block: 0, offset: end - 1 }, end: { block: 0, offset: end } }, { block: 0, offset: end - 1 }), 'w');

  // Partial selection inside the group.
  assert.equal(groupForSelection(blocks, GROUPS, { start: { block: 0, offset: start }, end: { block: 0, offset: start + 5 } }), 'w');

  // Selection across plain text + 1 group (including cursor on plain text beside it, like "quick brown f").
  assert.equal(
    groupForSelection(blocks, GROUPS, { start: { block: 0, offset: start }, end: { block: 0, offset: end + 2 } }, { block: 0, offset: end + 1 }),
    'w',
  );
  // Selection enclosing plain text on both sides ("The quick brown fox").
  assert.equal(
    groupForSelection(blocks, GROUPS, { start: { block: 0, offset: 0 }, end: { block: 0, offset: text0.indexOf('fox') + 3 } }, { block: 0, offset: text0.indexOf('fox') + 2 }),
    'w',
  );

  // Visual Line (`V`) on a paragraph containing one inline group.
  assert.equal(groupForSelection(blocks, GROUPS, { start: { block: 0, offset: 0 }, end: { block: 0, offset: text0.length } }, { block: 0, offset: 0 }), 'w');

  // Multi-block selection across 1 group + plain paragraph.
  assert.equal(groupForSelection(blocks, GROUPS, { start: { block: 0, offset: 0 }, end: { block: 1, offset: textOf(blocks[1]).length } }), 'w');

  // Plain text only -> null.
  assert.equal(groupForSelection(blocks, GROUPS, { start: { block: 0, offset: 0 }, end: { block: 0, offset: 3 } }), null);
  assert.equal(groupForSelection(blocks, GROUPS, { start: { block: 1, offset: 0 }, end: { block: 1, offset: 5 } }), null);
});

test('groupForSelection resolves a paragraph group on partial, single-char, or full-line selection', () => {
  const blocks = B('<p data-vid="para">A whole paragraph. In two sentences.</p><p>Plain.</p>');
  const len = textOf(blocks[0]).length;
  assert.equal(groupForSelection(blocks, GROUPS, { start: { block: 0, offset: 2 }, end: { block: 0, offset: 3 } }), 'para');
  assert.equal(groupForSelection(blocks, GROUPS, { start: { block: 0, offset: 2 }, end: { block: 0, offset: 7 } }), 'para');
  assert.equal(groupForSelection(blocks, GROUPS, { start: { block: 0, offset: 0 }, end: { block: 0, offset: len } }), 'para');
  assert.equal(groupForSelection(blocks, GROUPS, { start: { block: 0, offset: 0 }, end: { block: 1, offset: 6 } }), 'para');
});

test('groupForSelection refuses ambiguous 2-group overlap until narrowed or matched exactly', () => {
  const twoGroups = {
    g1: { scope: 'word', variants: ['quick', 'fast'], active: 0 },
    g2: { scope: 'word', variants: ['fox', 'hound'], active: 0 },
    para: GROUPS.para,
    one: { scope: 'word', variants: ['solo'], active: 0 },
  };
  const blocks = B('<p>The <span data-vid="g1">quick</span> brown <span data-vid="g2">fox</span>.</p><p data-vid="para">Second paragraph.</p>');
  const text0 = textOf(blocks[0]);
  const g1Start = text0.indexOf('quick');
  const g1End = g1Start + 'quick'.length;
  const g2Start = text0.indexOf('fox');
  const g2End = g2Start + 'fox'.length;

  // V on a line with 2 groups -> null (overlap).
  assert.equal(groupForSelection(blocks, twoGroups, { start: { block: 0, offset: 0 }, end: { block: 0, offset: text0.length } }), null);

  // Charwise span touching both g1 and g2 -> null (overlap).
  assert.equal(groupForSelection(blocks, twoGroups, { start: { block: 0, offset: g1Start }, end: { block: 0, offset: g2Start + 1 } }), null);

  // Multi-block span touching g2 and paragraph group on block 1 -> null.
  assert.equal(groupForSelection(blocks, twoGroups, { start: { block: 0, offset: g2Start }, end: { block: 1, offset: 4 } }), null);

  // Exact full-text selection of g1 or g2 resolves cleanly.
  assert.equal(groupForSelection(blocks, twoGroups, { start: { block: 0, offset: g1Start }, end: { block: 0, offset: g1End } }), 'g1');
  assert.equal(groupForSelection(blocks, twoGroups, { start: { block: 0, offset: g2Start }, end: { block: 0, offset: g2End } }), 'g2');

  // Narrowing to touch only g1 (even partially or with plain text) resolves g1.
  assert.equal(groupForSelection(blocks, twoGroups, { start: { block: 0, offset: g1Start }, end: { block: 0, offset: g1Start + 2 } }), 'g1');
  assert.equal(groupForSelection(blocks, twoGroups, { start: { block: 0, offset: g1Start }, end: { block: 0, offset: g2Start } }), 'g1');

  // Single-variant groups (variants.length <= 1) are ignored and do not create ambiguity.
  const withSingle = B('<p>The <span data-vid="g1">quick</span> <span data-vid="one">solo</span>.</p>');
  assert.equal(groupForSelection(withSingle, twoGroups, { start: { block: 0, offset: 0 }, end: { block: 0, offset: textOf(withSingle[0]).length } }), 'g1');
  assert.equal(groupForSelection(withSingle, twoGroups, { start: { block: 0, offset: 10 }, end: { block: 0, offset: 14 } }), null);

  // Multi-run group (e.g. bold inside group) counts as one distinct group, not two.
  const multiRun = B('<p>The <span data-vid="g1"><b>qui</b>ck</span> fox.</p>');
  assert.equal(groupForSelection(multiRun, twoGroups, { start: { block: 0, offset: 0 }, end: { block: 0, offset: textOf(multiRun[0]).length } }), 'g1');

  // Null/empty inputs return null.
  assert.equal(groupForSelection(blocks, twoGroups, null), null);
  assert.equal(groupForSelection([], twoGroups, { start: { block: 0, offset: 0 }, end: { block: 0, offset: 1 } }), null);
});
