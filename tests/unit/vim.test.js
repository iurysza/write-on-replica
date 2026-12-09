import { test } from 'node:test';
import assert from 'node:assert/strict';
import { htmlToBlocks, blocksToHtml } from '../../web/src/doc/format.js';
import { textOf, normalizeBlocks } from '../../web/src/doc/blocks.js';
import {
  clampNormal,
  firstNonBlank,
  applyMotion,
  operatorRange,
  yankRange,
  deleteMotionRange,
  deleteLines,
  deleteChars,
  putRegister,
  openLineBelow,
  openLineAbove,
} from '../../web/src/doc/vim.js';

const doc = (...lines) =>
  lines.map((text) => (text === '' ? { kind: 'blank', runs: [] } : { kind: 'p', runs: [{ text }] }));
const texts = (blocks) => blocks.map(textOf);

// --- motions: h j k l, 0 ^ $, gg G ---------------------------------------------------------

test('h and l move within a line with counts and stay in normal bounds', () => {
  const blocks = doc('hello', '');
  assert.deepEqual(applyMotion(blocks, { block: 0, offset: 0 }, 'right', 1).pos, { block: 0, offset: 1 });
  assert.deepEqual(applyMotion(blocks, { block: 0, offset: 0 }, 'right', 3).pos, { block: 0, offset: 3 });
  assert.deepEqual(applyMotion(blocks, { block: 0, offset: 2 }, 'right', 10).pos, { block: 0, offset: 4 });
  assert.deepEqual(applyMotion(blocks, { block: 0, offset: 4 }, 'left', 2).pos, { block: 0, offset: 2 });
  assert.deepEqual(applyMotion(blocks, { block: 0, offset: 1 }, 'left', 5).pos, { block: 0, offset: 0 });
  assert.deepEqual(applyMotion(blocks, { block: 1, offset: 0 }, 'right', 1).pos, { block: 1, offset: 0 });
});

test('j and k remember goalCol across shorter and blank lines', () => {
  const blocks = doc('long first line', 'hi', '', 'another long line');
  let state = applyMotion(blocks, { block: 0, offset: 10 }, 'down', 1, null);
  assert.deepEqual(state.pos, { block: 1, offset: 1 });
  assert.equal(state.goalCol, 10);

  state = applyMotion(blocks, state.pos, 'down', 1, state.goalCol);
  assert.deepEqual(state.pos, { block: 2, offset: 0 });
  assert.equal(state.goalCol, 10);

  state = applyMotion(blocks, state.pos, 'down', 1, state.goalCol);
  assert.deepEqual(state.pos, { block: 3, offset: 10 });

  state = applyMotion(blocks, state.pos, 'up', 3, state.goalCol);
  assert.deepEqual(state.pos, { block: 0, offset: 10 });
});

test('$ sets sticky end-of-line goalCol and accepts counts', () => {
  const blocks = doc('short', 'a much longer line', 'end');
  let state = applyMotion(blocks, { block: 0, offset: 1 }, 'lineEnd', null);
  assert.deepEqual(state.pos, { block: 0, offset: 4 });
  assert.equal(state.goalCol, Infinity);

  state = applyMotion(blocks, state.pos, 'down', 1, state.goalCol);
  assert.deepEqual(state.pos, { block: 1, offset: 17 });

  state = applyMotion(blocks, { block: 0, offset: 0 }, 'lineEnd', 2);
  assert.deepEqual(state.pos, { block: 1, offset: 17 });
});

test('0 and ^ move to column 0 and first non-blank character', () => {
  const blocks = doc('   indented text', '   ', '');
  assert.deepEqual(applyMotion(blocks, { block: 0, offset: 8 }, 'lineStart').pos, { block: 0, offset: 0 });
  assert.deepEqual(applyMotion(blocks, { block: 0, offset: 8 }, 'firstNonBlank').pos, { block: 0, offset: 3 });
  assert.equal(firstNonBlank('   '), 0);
  assert.equal(firstNonBlank(''), 0);
});

test('gg and G jump to top, bottom, or 1-indexed line numbers', () => {
  const blocks = doc('  first', 'second', '   third', 'fourth');
  assert.deepEqual(applyMotion(blocks, { block: 3, offset: 2 }, 'top', null).pos, { block: 0, offset: 2 });
  assert.deepEqual(applyMotion(blocks, { block: 0, offset: 0 }, 'bottom', null).pos, { block: 3, offset: 0 });
  assert.deepEqual(applyMotion(blocks, { block: 0, offset: 0 }, 'top', 3).pos, { block: 2, offset: 3 });
  assert.deepEqual(applyMotion(blocks, { block: 0, offset: 0 }, 'bottom', 2).pos, { block: 1, offset: 0 });
  assert.deepEqual(applyMotion(blocks, { block: 0, offset: 0 }, 'bottom', 99).pos, { block: 3, offset: 0 });
});

// --- word motions: w b e -------------------------------------------------------------------

test('w moves forward across words, punctuation, and line breaks with counts', () => {
  const blocks = doc('one two, three', '', '  four five');
  assert.deepEqual(applyMotion(blocks, { block: 0, offset: 0 }, 'wordForward', 1).pos, { block: 0, offset: 4 });
  assert.deepEqual(applyMotion(blocks, { block: 0, offset: 0 }, 'wordForward', 2).pos, { block: 0, offset: 7 }); // comma
  assert.deepEqual(applyMotion(blocks, { block: 0, offset: 0 }, 'wordForward', 3).pos, { block: 0, offset: 9 }); // three
  assert.deepEqual(applyMotion(blocks, { block: 0, offset: 9 }, 'wordForward', 1).pos, { block: 1, offset: 0 }); // blank line
  assert.deepEqual(applyMotion(blocks, { block: 1, offset: 0 }, 'wordForward', 1).pos, { block: 2, offset: 2 }); // four
  assert.deepEqual(applyMotion(blocks, { block: 2, offset: 2 }, 'wordForward', 2).pos, { block: 2, offset: 10 }); // end of doc
});

test('b moves backward across words, punctuation, and blank lines', () => {
  const blocks = doc('one two, three', '', '  four five');
  assert.deepEqual(applyMotion(blocks, { block: 2, offset: 7 }, 'wordBackward', 1).pos, { block: 2, offset: 2 });
  assert.deepEqual(applyMotion(blocks, { block: 2, offset: 2 }, 'wordBackward', 1).pos, { block: 1, offset: 0 });
  assert.deepEqual(applyMotion(blocks, { block: 1, offset: 0 }, 'wordBackward', 1).pos, { block: 0, offset: 9 });
  assert.deepEqual(applyMotion(blocks, { block: 0, offset: 9 }, 'wordBackward', 2).pos, { block: 0, offset: 4 });
  assert.deepEqual(applyMotion(blocks, { block: 0, offset: 4 }, 'wordBackward', 5).pos, { block: 0, offset: 0 });
});

test('e moves to the end of words, skipping blank lines', () => {
  const blocks = doc('one two.three', '', '  four');
  assert.deepEqual(applyMotion(blocks, { block: 0, offset: 0 }, 'wordEnd', 1).pos, { block: 0, offset: 2 });
  assert.deepEqual(applyMotion(blocks, { block: 0, offset: 2 }, 'wordEnd', 1).pos, { block: 0, offset: 6 });
  assert.deepEqual(applyMotion(blocks, { block: 0, offset: 6 }, 'wordEnd', 1).pos, { block: 0, offset: 7 }); // '.'
  assert.deepEqual(applyMotion(blocks, { block: 0, offset: 7 }, 'wordEnd', 1).pos, { block: 0, offset: 12 }); // 'e' of three
  assert.deepEqual(applyMotion(blocks, { block: 0, offset: 12 }, 'wordEnd', 1).pos, { block: 2, offset: 5 }); // 'r' of four
  assert.deepEqual(applyMotion(blocks, { block: 0, offset: 0 }, 'wordEnd', 3).pos, { block: 0, offset: 7 });
});

// --- operators: d c y + motions, dd cc yy, x, p P, o O -------------------------------------

test('dw deletes word and trailing space, stops at EOL without joining lines', () => {
  const blocks = doc('one two', 'three');
  const r1 = operatorRange(blocks, { block: 0, offset: 0 }, 'wordForward', 1, 'd');
  const d1 = deleteMotionRange(blocks, r1);
  assert.deepEqual(texts(d1.blocks), ['two', 'three']);
  assert.equal(d1.register.text, 'one ');
  assert.deepEqual(d1.caret, { block: 0, offset: 0 });

  // Last word on line 0: must not pull "three" up onto line 0.
  const r2 = operatorRange(blocks, { block: 0, offset: 4 }, 'wordForward', 1, 'd');
  const d2 = deleteMotionRange(blocks, r2);
  assert.deepEqual(texts(d2.blocks), ['one ', 'three']);
  assert.equal(d2.register.text, 'two');
  assert.deepEqual(d2.caret, { block: 0, offset: 3 });

  // Last word in document: deletes the entire last word, including its final char.
  const r3 = operatorRange(blocks, { block: 1, offset: 0 }, 'wordForward', 1, 'd');
  const d3 = deleteMotionRange(blocks, r3);
  assert.deepEqual(texts(d3.blocks), ['one two', '']);
  assert.equal(d3.register.text, 'three');
});

test('cw keeps trailing space on a word while dw removes it', () => {
  const blocks = doc('hello world');
  const r = operatorRange(blocks, { block: 0, offset: 0 }, 'wordForward', 1, 'c');
  const res = deleteMotionRange(blocks, r, { forChange: true });
  assert.deepEqual(texts(res.blocks), [' world']);
  assert.equal(res.register.text, 'hello');
  assert.deepEqual(res.caret, { block: 0, offset: 0 });

  const r2 = operatorRange(blocks, { block: 0, offset: 0 }, 'wordForward', 2, 'c');
  const res2 = deleteMotionRange(blocks, r2, { forChange: true });
  assert.deepEqual(texts(res2.blocks), ['']);
  assert.equal(res2.register.text, 'hello world');
});

test('d$, d0, d^, de, db, dh, dl compute exact ranges', () => {
  const blocks = doc('  alpha beta gamma');
  const dEnd = deleteMotionRange(blocks, operatorRange(blocks, { block: 0, offset: 8 }, 'lineEnd', 1, 'd'));
  assert.deepEqual(texts(dEnd.blocks), ['  alpha ']);
  assert.equal(dEnd.register.text, 'beta gamma');
  assert.deepEqual(dEnd.caret, { block: 0, offset: 7 });

  const dStart = deleteMotionRange(blocks, operatorRange(blocks, { block: 0, offset: 8 }, 'lineStart', 1, 'd'));
  assert.deepEqual(texts(dStart.blocks), ['beta gamma']);
  assert.equal(dStart.register.text, '  alpha ');

  const dFirst = deleteMotionRange(blocks, operatorRange(blocks, { block: 0, offset: 8 }, 'firstNonBlank', 1, 'd'));
  assert.deepEqual(texts(dFirst.blocks), ['  beta gamma']);
  assert.equal(dFirst.register.text, 'alpha ');

  const de = deleteMotionRange(blocks, operatorRange(blocks, { block: 0, offset: 2 }, 'wordEnd', 1, 'd'));
  assert.deepEqual(texts(de.blocks), ['   beta gamma']);
  assert.equal(de.register.text, 'alpha');

  const db = deleteMotionRange(blocks, operatorRange(blocks, { block: 0, offset: 8 }, 'wordBackward', 1, 'd'));
  assert.deepEqual(texts(db.blocks), ['  beta gamma']);
  assert.equal(db.register.text, 'alpha ');

  const dh = deleteMotionRange(blocks, operatorRange(blocks, { block: 0, offset: 3 }, 'left', 1, 'd'));
  assert.deepEqual(texts(dh.blocks), ['  lpha beta gamma']);
  assert.equal(dh.register.text, 'a');

  const dl = deleteMotionRange(blocks, operatorRange(blocks, { block: 0, offset: 2 }, 'right', 2, 'd'));
  assert.deepEqual(texts(dl.blocks), ['  pha beta gamma']);
  assert.equal(dl.register.text, 'al');
});

test('linewise operators: dd, 2dd, cc, yy, dj, dk, dgg, dG', () => {
  const blocks = doc('first', '  second', 'third', 'fourth');

  const dd = deleteLines(blocks, 1, 1);
  assert.deepEqual(texts(dd.blocks), ['first', 'third', 'fourth']);
  assert.equal(dd.register.linewise, true);
  assert.equal(dd.register.text, '  second');
  assert.deepEqual(dd.caret, { block: 1, offset: 0 });

  const dd2 = deleteLines(blocks, 1, 2);
  assert.deepEqual(texts(dd2.blocks), ['first', 'fourth']);
  assert.equal(dd2.register.text, '  second\nthird');

  const cc = deleteLines(blocks, 1, 1, { forChange: true });
  assert.deepEqual(texts(cc.blocks), ['first', '', 'third', 'fourth']);
  assert.deepEqual(cc.caret, { block: 1, offset: 0 });

  // Deleting all lines leaves one blank block.
  const dAll = deleteLines(blocks, 0, 3);
  assert.deepEqual(dAll.blocks, [{ kind: 'blank', runs: [] }]);
  assert.deepEqual(dAll.caret, { block: 0, offset: 0 });

  // dj from line 0 removes lines 0 and 1.
  const dj = deleteMotionRange(blocks, operatorRange(blocks, { block: 0, offset: 0 }, 'down', 1, 'd'));
  assert.deepEqual(texts(dj.blocks), ['third', 'fourth']);

  // dk from line 2 removes lines 1 and 2.
  const dk = deleteMotionRange(blocks, operatorRange(blocks, { block: 2, offset: 0 }, 'up', 1, 'd'));
  assert.deepEqual(texts(dk.blocks), ['first', 'fourth']);

  // dgg from line 2 removes lines 0..2.
  const dgg = deleteMotionRange(blocks, operatorRange(blocks, { block: 2, offset: 0 }, 'top', null, 'd'));
  assert.deepEqual(texts(dgg.blocks), ['fourth']);

  // dG from line 2 removes lines 2..3.
  const dG = deleteMotionRange(blocks, operatorRange(blocks, { block: 2, offset: 0 }, 'bottom', null, 'd'));
  assert.deepEqual(texts(dG.blocks), ['first', '  second']);
});

test('x deletes characters under caret and clamps caret at end of line', () => {
  const blocks = doc('abcd');
  const x1 = deleteChars(blocks, { block: 0, offset: 1 }, 2);
  assert.deepEqual(texts(x1.blocks), ['ad']);
  assert.equal(x1.register.text, 'bc');
  assert.deepEqual(x1.caret, { block: 0, offset: 1 });

  const xEnd = deleteChars(blocks, { block: 0, offset: 3 }, 1);
  assert.deepEqual(texts(xEnd.blocks), ['abc']);
  assert.deepEqual(xEnd.caret, { block: 0, offset: 2 });
});

test('p and P put charwise and linewise registers, preserving bold/italic and counts', () => {
  const blocks = htmlToBlocks('<p><strong>bold</strong> plain</p><p>second</p>');
  const r = operatorRange(blocks, { block: 0, offset: 0 }, 'wordForward', 1, 'y');
  const yanked = yankRange(blocks, r);
  assert.equal(yanked.linewise, false);
  assert.equal(yanked.text, 'bold ');

  const pastedAfter = putRegister(blocks, { block: 1, offset: 5 }, yanked, { before: false, count: 1 });
  assert.equal(blocksToHtml(pastedAfter.blocks), '<p><strong>bold</strong> plain</p><p>second<strong>bold</strong> </p>');
  assert.deepEqual(pastedAfter.caret, { block: 1, offset: 10 });

  const pastedBefore = putRegister(blocks, { block: 1, offset: 0 }, yanked, { before: true, count: 2 });
  assert.equal(texts(pastedBefore.blocks)[1], 'bold bold second');

  // Linewise yy + p / P
  const lineReg = deleteLines(blocks, 0, 0).register;
  const lineAfter = putRegister(blocks, { block: 1, offset: 2 }, lineReg, { before: false, count: 1 });
  assert.deepEqual(texts(lineAfter.blocks), ['bold plain', 'second', 'bold plain']);
  assert.deepEqual(lineAfter.caret, { block: 2, offset: 0 });

  const lineBefore = putRegister(blocks, { block: 0, offset: 2 }, lineReg, { before: true, count: 1 });
  assert.deepEqual(texts(lineBefore.blocks), ['bold plain', 'bold plain', 'second']);
  assert.deepEqual(lineBefore.caret, { block: 0, offset: 0 });
});

test('o and O open blank lines while preserving headings and paragraph groups', () => {
  const blocks = htmlToBlocks('<p># Title</p><p data-vid="p1">Body</p>');
  const below = openLineBelow(blocks, { block: 0, offset: 2 });
  assert.equal(below.blocks.length, 3);
  assert.equal(below.blocks[0].kind, 'h');
  assert.equal(below.blocks[1].kind, 'blank');
  assert.equal(below.blocks[2].vid, 'p1');
  assert.deepEqual(below.caret, { block: 1, offset: 0 });

  const above = openLineAbove(blocks, { block: 1, offset: 2 });
  assert.equal(above.blocks.length, 3);
  assert.equal(above.blocks[1].kind, 'blank');
  assert.equal(above.blocks[2].vid, 'p1');
  assert.deepEqual(above.caret, { block: 1, offset: 0 });
});

test('deletions through normalizeBlocks keep alternative groups and ghosted text consistent', () => {
  const blocks = htmlToBlocks('<p>Most of the <span data-vid="w1">tension</span> and <span data-ghost>noise</span> here.</p>');
  const groups = { w1: { scope: 'word', variants: ['tension', 'pressure'], active: 0 } };

  // Delete the entire marked word: normalizeBlocks drops the emptied group cleanly.
  const r = operatorRange(blocks, { block: 0, offset: 12 }, 'wordForward', 1, 'd');
  const cut = deleteMotionRange(blocks, r);
  const tidy = normalizeBlocks(cut.blocks, groups);
  assert.deepEqual(texts(tidy.blocks), ['Most of the and noise here.']);
  assert.equal(tidy.groups.w1, undefined);

  // Partially edit inside the marked word with `x`: group survives and its active variant updates.
  const x = deleteChars(blocks, { block: 0, offset: 12 }, 1);
  const tidyX = normalizeBlocks(x.blocks, groups);
  assert.equal(tidyX.groups.w1.variants[0], 'ension');
  assert.equal(tidyX.groups.w1.variants[1], 'pressure');

  // Yanking a marked word and pasting it does NOT duplicate the group id.
  const y = yankRange(blocks, operatorRange(blocks, { block: 0, offset: 12 }, 'wordEnd', 1, 'y'));
  const put = putRegister(blocks, { block: 0, offset: 0 }, y, { before: true });
  const tidyPut = normalizeBlocks(put.blocks, groups);
  assert.equal(tidyPut.groups.w1.variants[0], 'tension');
  assert.equal(clampNormal(tidyPut.blocks, put.caret).block, 0);
});
