import test from 'node:test';
import assert from 'node:assert/strict';
import { isBlockwiseSelection, blockwiseSpan, mergeLineRects } from '../../web/src/editor/selection-paint.ts';

const block = (text) => (text ? { kind: 'p', runs: [{ text }] } : { kind: 'blank', runs: [] });

test('isBlockwiseSelection chooses unified frame for Visual Line and multi-paragraph full spans', () => {
  const blocks = [block('First line'), block(''), block('Second line'), block('')];

  // Vim Visual Line is always blockwise (even on a single or blank line)
  assert.equal(isBlockwiseSelection({ start: { block: 0, offset: 0 }, end: { block: 0, offset: 10 }, collapsed: false }, blocks, { linewise: true }), true);
  assert.equal(isBlockwiseSelection({ start: { block: 1, offset: 0 }, end: { block: 1, offset: 0 }, collapsed: true }, blocks, { linewise: true }), true);

  // Full multi-paragraph selection (Cmd+A or dragging whole paragraphs) is blockwise
  assert.equal(isBlockwiseSelection({ start: { block: 0, offset: 0 }, end: { block: 2, offset: 11 }, collapsed: false }, blocks), true);
  assert.equal(isBlockwiseSelection({ start: { block: 0, offset: 0 }, end: { block: 3, offset: 0 }, collapsed: false }, blocks), true);

  // Inline or partial multi-paragraph selection stays snug per-line pills
  assert.equal(isBlockwiseSelection({ start: { block: 0, offset: 3 }, end: { block: 0, offset: 10 }, collapsed: false }, blocks), false);
  assert.equal(isBlockwiseSelection({ start: { block: 0, offset: 4 }, end: { block: 2, offset: 11 }, collapsed: false }, blocks), false);
  assert.equal(isBlockwiseSelection({ start: { block: 0, offset: 0 }, end: { block: 2, offset: 5 }, collapsed: false }, blocks), false);
  assert.equal(isBlockwiseSelection({ start: { block: 0, offset: 0 }, end: { block: 0, offset: 0 }, collapsed: true }, blocks), false);
});

test('blockwiseSpan keeps trailing blank lines in Visual Line mode and trims them for mouse spans', () => {
  const blocks = [block('First'), block(''), block('Second'), block('')];
  const sel = { start: { block: 0, offset: 0 }, end: { block: 3, offset: 0 }, collapsed: false };
  assert.deepEqual(blockwiseSpan(sel, blocks, { linewise: true }), { firstBlock: 0, lastBlock: 3 });
  assert.deepEqual(blockwiseSpan(sel, blocks, { linewise: false }), { firstBlock: 0, lastBlock: 2 });
});

test('mergeLineRects collapses same-line inline spans into one box and preserves wrapped lines', () => {
  const merged = mergeLineRects([
    { left: 100, right: 180, top: 20, bottom: 48, width: 80, height: 28 },
    { left: 180, right: 260, top: 21, bottom: 47, width: 80, height: 26 },
    { left: 260, right: 260.2, top: 20, bottom: 48, width: 0.2, height: 28 }, // zero-width artifact ignored
    { left: 100, right: 210, top: 56, bottom: 84, width: 110, height: 28 },
  ]);
  assert.deepEqual(merged, [
    { left: 100, right: 260, top: 20, bottom: 48 },
    { left: 100, right: 210, top: 56, bottom: 84 },
  ]);
});
