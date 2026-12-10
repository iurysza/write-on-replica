import { test } from 'node:test';
import assert from 'node:assert/strict';
import { htmlToBlocks, blocksToHtml } from '../../web/src/doc/format.js';
import { textOf, normalizeBlocks } from '../../web/src/doc/blocks.js';
import {
  clampNormal,
  firstNonBlank,
  nextGraphemeOffset,
  prevGraphemeOffset,
  applyMotion,
  groupVisualLines,
  pickVisualLineOffset,
  applyVisualVerticalMotion,
  operatorRange,
  yankRange,
  deleteMotionRange,
  deleteLines,
  deleteChars,
  putRegister,
  openLineBelow,
  openLineAbove,
  visualRange,
  rangeSpan,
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

// --- grapheme safety: emoji, ZWJ/flag emoji, combining marks -------------------------------

const hasLoneSurrogate = (s) => {
  for (let i = 0; i < s.length; i++) {
    const code = s.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = s.charCodeAt(i + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return true;
      i += 1;
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      return true;
    }
  }
  return false;
};

test('h, l, x, d-motions and p step by whole emoji without leaving lone surrogates', () => {
  const blocks = doc('a😀b end');
  // 'a' (0..1), '😀' (1..3), 'b' (3..4)
  const p1 = applyMotion(blocks, { block: 0, offset: 0 }, 'right', 1).pos;
  assert.deepEqual(p1, { block: 0, offset: 1 });
  const p2 = applyMotion(blocks, p1, 'right', 1).pos;
  assert.deepEqual(p2, { block: 0, offset: 3 }, 'l steps over the whole surrogate pair');
  assert.deepEqual(applyMotion(blocks, p2, 'left', 1).pos, { block: 0, offset: 1 }, 'h steps back to start of emoji');

  // x on emoji removes the entire emoji cleanly.
  const x = deleteChars(blocks, p1, 1);
  assert.equal(texts(x.blocks)[0], 'ab end');
  assert.equal(x.register.text, '😀');
  assert.equal(hasLoneSurrogate(texts(x.blocks)[0]), false);

  // dl on emoji removes the entire emoji; dh from 'b' removes the entire emoji.
  const dl = deleteMotionRange(blocks, operatorRange(blocks, p1, 'right', 1, 'd'));
  assert.equal(texts(dl.blocks)[0], 'ab end');
  const dh = deleteMotionRange(blocks, operatorRange(blocks, p2, 'left', 1, 'd'));
  assert.equal(texts(dh.blocks)[0], 'ab end');

  // p after emoji inserts after the whole emoji and lands on a grapheme start.
  const y = yankRange(blocks, operatorRange(blocks, p1, 'right', 1, 'y'));
  const put = putRegister(blocks, p1, y, { before: false });
  assert.equal(texts(put.blocks)[0], 'a😀😀b end');
  assert.deepEqual(put.caret, { block: 0, offset: 3 });
  assert.equal(hasLoneSurrogate(texts(put.blocks)[0]), false);
});

test('ZWJ emoji, flag emoji, and combining marks step and delete as single graphemes', () => {
  const family = '👨‍👩‍👧‍👦'; // 11 UTF-16 code units, 1 grapheme
  const flag = '🇧🇷'; // 4 UTF-16 code units, 1 grapheme
  const combined = 'e\u0301'; // 2 UTF-16 code units, 1 grapheme ('é')

  // ZWJ emoji
  const zwjBlocks = doc(`x${family}y`);
  const onFamily = applyMotion(zwjBlocks, { block: 0, offset: 0 }, 'right', 1).pos;
  assert.deepEqual(onFamily, { block: 0, offset: 1 });
  const afterFamily = applyMotion(zwjBlocks, onFamily, 'right', 1).pos;
  assert.deepEqual(afterFamily, { block: 0, offset: 1 + family.length });
  assert.deepEqual(applyMotion(zwjBlocks, afterFamily, 'left', 1).pos, onFamily);
  const xZwj = deleteChars(zwjBlocks, onFamily, 1);
  assert.equal(texts(xZwj.blocks)[0], 'xy');
  assert.equal(xZwj.register.text, family);

  // Flag emoji
  const flagBlocks = doc(`a${flag}b`);
  const onFlag = applyMotion(flagBlocks, { block: 0, offset: 0 }, 'right', 1).pos;
  assert.deepEqual(applyMotion(flagBlocks, onFlag, 'right', 1).pos, { block: 0, offset: 1 + flag.length });
  assert.equal(texts(deleteChars(flagBlocks, onFlag, 1).blocks)[0], 'ab');

  // Combining mark stays inside words and deletes whole grapheme
  const combBlocks = doc(`caf${combined} test`);
  // 'c'(0) 'a'(1) 'f'(2) 'e\u0301'(3..5) ' '(5) 't'(6)
  const onE = applyMotion(combBlocks, { block: 0, offset: 0 }, 'right', 3).pos;
  assert.deepEqual(onE, { block: 0, offset: 3 });
  assert.deepEqual(applyMotion(combBlocks, onE, 'right', 1).pos, { block: 0, offset: 5 });
  assert.equal(texts(deleteChars(combBlocks, onE, 1).blocks)[0], 'caf test');
  assert.deepEqual(applyMotion(combBlocks, { block: 0, offset: 0 }, 'wordEnd', 1).pos, { block: 0, offset: 3 });
  const de = deleteMotionRange(combBlocks, operatorRange(combBlocks, { block: 0, offset: 0 }, 'wordEnd', 1, 'd'));
  assert.equal(texts(de.blocks)[0], ' test');
  const cw = deleteMotionRange(combBlocks, operatorRange(combBlocks, { block: 0, offset: 0 }, 'wordForward', 1, 'c'), { forChange: true });
  assert.equal(texts(cw.blocks)[0], ' test');

  // next/prev grapheme helpers for `a` and `Esc` step-back
  assert.equal(nextGraphemeOffset(`a${family}b`, 1, 1), 1 + family.length);
  assert.equal(prevGraphemeOffset(`a${family}b`, 1 + family.length, 1), 1);

  // Vertical j/k across emoji lines never lands mid-surrogate
  const multi = doc('a😀b', '1234');
  const down = applyMotion(multi, { block: 0, offset: 3 }, 'down', 1, null); // col 2 ('b')
  assert.deepEqual(down.pos, { block: 1, offset: 2 });
  const up = applyMotion(multi, down.pos, 'up', 1, down.goalCol);
  assert.deepEqual(up.pos, { block: 0, offset: 3 });
});

test('dd then p preserves alternatives, ghosted text and headings while yy p does not duplicate group ids', () => {
  const blocks = htmlToBlocks('<p># Title</p><p>Most of the <span data-vid="w1">tension</span> and <span data-ghost>noise</span> here.</p>');
  const groups = { w1: { scope: 'word', variants: ['tension', 'pressure'], active: 0 } };

  // dd removes line 1; normalizeBlocks drops w1 from document groups
  const dd = deleteLines(blocks, 1, 1, { groups });
  const afterDd = normalizeBlocks(dd.blocks, groups);
  assert.equal(afterDd.groups.w1, undefined);

  // p restores the moved line with its group w1 and ghosted span intact
  const put1 = putRegister(afterDd.blocks, { block: 0, offset: 0 }, dd.register, { before: false, groups: afterDd.groups });
  const tidy1 = normalizeBlocks(put1.blocks, put1.groups);
  assert.equal(tidy1.groups.w1.variants[0], 'tension');
  assert.equal(tidy1.groups.w1.variants[1], 'pressure');
  assert.equal(blocksToHtml(tidy1.blocks), '<p># Title</p><p>Most of the <span data-vid="w1">tension</span> and <span data-ghost>noise</span> here.</p>');

  // Pasting a second time (or yy p) does NOT duplicate w1, keeping ghosted text and leaving original w1 intact
  const put2 = putRegister(tidy1.blocks, { block: 1, offset: 0 }, dd.register, { before: false, groups: tidy1.groups });
  const tidy2 = normalizeBlocks(put2.blocks, put2.groups);
  assert.equal(tidy2.blocks.length, 3);
  assert.equal(tidy2.groups.w1.variants[0], 'tension');
  assert.equal(tidy2.blocks[2].runs.some((r) => r.vid), false);
  assert.equal(tidy2.blocks[2].runs.some((r) => r.ghost), true);
});

// --- visual mode ---------------------------------------------------------------------------

test('visualRange charwise takes the character under the cursor, whichever way it was drawn', () => {
  const blocks = doc('one two three', '', 'last');
  const at = (block, offset) => ({ block, offset });
  assert.deepEqual(visualRange(blocks, at(0, 4), at(0, 4)), { kind: 'char', start: at(0, 4), end: at(0, 5) });
  assert.deepEqual(visualRange(blocks, at(0, 4), at(0, 6)), { kind: 'char', start: at(0, 4), end: at(0, 7) });
  assert.deepEqual(visualRange(blocks, at(0, 6), at(0, 4)), { kind: 'char', start: at(0, 4), end: at(0, 7) });
  assert.deepEqual(visualRange(blocks, at(0, 8), at(2, 1)), { kind: 'char', start: at(0, 8), end: at(2, 2) });
  // A blank line has no character to take.
  assert.deepEqual(visualRange(blocks, at(0, 8), at(1, 0)), { kind: 'char', start: at(0, 8), end: at(1, 0) });
  // Positions past the last character are brought back onto it.
  assert.deepEqual(visualRange(blocks, at(2, 0), at(2, 99)), { kind: 'char', start: at(2, 0), end: at(2, 4) });
});

test('visualRange takes whole graphemes', () => {
  const blocks = doc('a👩‍👩‍👧b');
  const range = visualRange(blocks, { block: 0, offset: 0 }, { block: 0, offset: 1 });
  assert.equal(textOf(blocks[0]).slice(range.start.offset, range.end.offset), 'a👩‍👩‍👧');
});

test('visualRange linewise covers whole lines in either direction', () => {
  const blocks = doc('one', 'two', 'three');
  assert.deepEqual(visualRange(blocks, { block: 1, offset: 2 }, { block: 1, offset: 0 }, true), { kind: 'line', from: 1, to: 1 });
  assert.deepEqual(visualRange(blocks, { block: 2, offset: 1 }, { block: 0, offset: 2 }, true), { kind: 'line', from: 0, to: 2 });
});

test('rangeSpan gives the positions a range covers', () => {
  const blocks = doc('one', 'two two', '');
  assert.deepEqual(rangeSpan(blocks, { kind: 'line', from: 0, to: 1 }), { start: { block: 0, offset: 0 }, end: { block: 1, offset: 7 } });
  assert.deepEqual(rangeSpan(blocks, { kind: 'line', from: 2, to: 2 }), { start: { block: 2, offset: 0 }, end: { block: 2, offset: 0 } });
  const char = { kind: 'char', start: { block: 0, offset: 1 }, end: { block: 1, offset: 3 } };
  assert.deepEqual(rangeSpan(blocks, char), { start: char.start, end: char.end });
});

test('a visual range works with the operators as a motion range does', () => {
  const blocks = doc('one two three', 'last');
  const range = visualRange(blocks, { block: 0, offset: 4 }, { block: 0, offset: 6 });
  const yanked = yankRange(blocks, range, { groups: {} });
  assert.deepEqual([yanked.text, yanked.linewise], ['two', false]);
  const lines = visualRange(blocks, { block: 0, offset: 4 }, { block: 1, offset: 0 }, true);
  assert.equal(yankRange(blocks, lines, { groups: {} }).linewise, true);
});

// --- visual (wrapped) vertical navigation --------------------------------------------------

test('groupVisualLines groups wrapped grapheme boxes and tolerates inline baseline jitter', () => {
  assert.deepEqual(groupVisualLines([]), [{ items: [] }]);
  const items = [
    { offset: 0, top: 100, height: 26, left: 0, width: 12 },
    { offset: 1, top: 101, height: 26, left: 12, width: 12 },
    { offset: 2, top: 136, height: 26, left: 0, width: 12 },
    { offset: 3, top: 136, height: 26, left: 12, width: 12 },
    { offset: 4, top: 172, height: 26, left: 0, width: 12 },
  ];
  const lines = groupVisualLines(items);
  assert.equal(lines.length, 3);
  assert.deepEqual(
    lines.map((l) => l.items.map((i) => i.offset)),
    [[0, 1], [2, 3], [4]],
  );
});

test('pickVisualLineOffset matches closest horizontal center and handles Infinity and blank lines', () => {
  assert.equal(pickVisualLineOffset({ items: [] }, 50), 0);
  const line = {
    items: [
      { offset: 0, left: 0, width: 6 },
      { offset: 1, left: 6, width: 16 },
      { offset: 2, left: 22, width: 10 },
    ],
  };
  assert.equal(pickVisualLineOffset(line, 0), 0);
  assert.equal(pickVisualLineOffset(line, 15), 1);
  assert.equal(pickVisualLineOffset(line, 25), 2);
  assert.equal(pickVisualLineOffset(line, 500), 2);
  assert.equal(pickVisualLineOffset(line, Infinity), 2);
});

test('applyVisualVerticalMotion steps wrapped lines, counts, goalX and paragraph boundaries', () => {
  const blocks = doc('0123456789abcdefghijWXYZ', '', 'ABCDEFGH123456');
  const makeLine = (start, len, top) => ({
    top,
    height: 26,
    items: Array.from({ length: len }, (_, i) => ({ offset: start + i, left: 100 + i * 10, width: 10 })),
  });
  const measured = {
    0: [makeLine(0, 10, 0), makeLine(10, 10, 36), makeLine(20, 4, 72)],
    1: [{ items: [], left: 100 }],
    2: [makeLine(0, 8, 144), makeLine(8, 6, 180)],
  };
  const measure = (b) => measured[b];

  let r = applyVisualVerticalMotion(blocks, { block: 0, offset: 6 }, 'down', 1, null, measure);
  assert.deepEqual(r.pos, { block: 0, offset: 16 });
  assert.equal(r.goalX, 165);

  r = applyVisualVerticalMotion(blocks, r.pos, 'down', 1, r.goalX, measure);
  assert.deepEqual(r.pos, { block: 0, offset: 23 });
  assert.equal(r.goalX, 165);

  r = applyVisualVerticalMotion(blocks, r.pos, 'down', 1, r.goalX, measure);
  assert.deepEqual(r.pos, { block: 1, offset: 0 });
  assert.equal(r.goalX, 165);

  r = applyVisualVerticalMotion(blocks, r.pos, 'down', 1, r.goalX, measure);
  assert.deepEqual(r.pos, { block: 2, offset: 6 });

  const up3 = applyVisualVerticalMotion(blocks, { block: 2, offset: 10 }, 'up', 3, null, measure);
  assert.deepEqual(up3.pos, { block: 0, offset: 22 });

  const down2 = applyVisualVerticalMotion(blocks, { block: 0, offset: 2 }, 'down', 2, null, measure);
  assert.deepEqual(down2.pos, { block: 0, offset: 22 });

  const atBottom = applyVisualVerticalMotion(blocks, { block: 2, offset: 9 }, 'down', 5, 165, measure);
  assert.deepEqual(atBottom.pos, { block: 2, offset: 9 });

  const atTop = applyVisualVerticalMotion(blocks, { block: 0, offset: 3 }, 'up', 5, 165, measure);
  assert.deepEqual(atTop.pos, { block: 0, offset: 3 });

  const fromBlank = applyVisualVerticalMotion(blocks, { block: 1, offset: 0 }, 'up', 1, null, measure);
  assert.deepEqual(fromBlank.pos, { block: 0, offset: 20 });

  const stickyEnd = applyVisualVerticalMotion(blocks, { block: 0, offset: 9 }, 'down', 1, Infinity, measure);
  assert.deepEqual(stickyEnd.pos, { block: 0, offset: 19 });
  const stickyEnd2 = applyVisualVerticalMotion(blocks, stickyEnd.pos, 'down', 1, stickyEnd.goalX, measure);
  assert.deepEqual(stickyEnd2.pos, { block: 0, offset: 23 });
});
