import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isBlockwiseSelection,
  blockwiseSpan,
  collectTextRangeRects,
  mergeLineRects,
  layoutInlinePills,
} from '../../web/src/editor/selection-paint.ts';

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

test('collectTextRangeRects clamps start/end text nodes, skips empty/outside nodes, and filters zero-area boxes', () => {
  const before = { data: 'outside before' };
  const first = { data: 'Hello world' };
  const empty = { data: '' };
  const middle = { data: 'Middle paragraph' };
  const last = { data: 'Tail text.' };
  const after = { data: 'outside after' };
  const intersecting = new Set([first, empty, middle, last]);

  const range = {
    startContainer: first,
    startOffset: 6,
    endContainer: last,
    endOffset: 9,
    intersectsNode: (node) => intersecting.has(node),
  };

  const calls = [];
  const rects = collectTextRangeRects([before, first, empty, middle, last, after], range, (node, startOffset, endOffset) => {
    calls.push([node.data, startOffset, endOffset]);
    if (node === first) {
      return [
        { left: 160, right: 220, top: 10, bottom: 36, width: 60, height: 26 },
        { left: 220, right: 220.4, top: 10, bottom: 36, width: 0.4, height: 26 }, // sub-pixel artifact filtered
      ];
    }
    if (node === middle) {
      return [
        { left: 100, right: 420, top: 82, bottom: 108, width: 320, height: 26 },
        { left: 100, right: 100, top: 82, bottom: 82, width: 0, height: 0 }, // zero-area box filtered
      ];
    }
    return [{ left: 100, right: 210, top: 154, bottom: 180, width: 110, height: 26 }];
  });

  assert.deepEqual(calls, [
    ['Hello world', 6, 11],
    ['Middle paragraph', 0, 16],
    ['Tail text.', 0, 9],
  ]);
  assert.equal(rects.length, 3);
  assert.equal(rects[0].left, 160);
  assert.equal(rects[1].right, 420);
  assert.equal(rects[2].top, 154);

  // Collapsed clamped endpoints (e.g. endContainer at offset 0) and blank paragraphs yield zero rects
  const boundaryCalls = [];
  const boundaryRects = collectTextRangeRects(
    [last],
    {
      startContainer: last,
      startOffset: 0,
      endContainer: last,
      endOffset: 0,
      intersectsNode: () => true,
    },
    (node, start, end) => {
      boundaryCalls.push([node.data, start, end]);
      return [{ left: 0, right: 10, top: 0, bottom: 20, width: 10, height: 20 }];
    },
  );
  assert.deepEqual(boundaryCalls, []);
  assert.deepEqual(boundaryRects, []);
});

test('layoutInlinePills classifies single-line vs multi-line, keeps flush seams, and preserves blank-line gaps', () => {
  const origin = { left: 100, top: 50 };

  // Single-line selection stays a snug 5px rounded pill
  const single = layoutInlinePills([{ left: 140, right: 220, top: 70, bottom: 96 }], origin);
  assert.equal(single.kind, 'single');
  assert.equal(single.boxes.length, 1);
  assert.deepEqual(single.boxes[0], {
    left: 37,
    top: 18.5,
    width: 86,
    height: 29,
    corners: { topLeft: 5, topRight: 5, bottomRight: 5, bottomLeft: 5 },
  });

  // Multi-line selection across two wrapped lines, a blank paragraph gap, and a shorter trailing line
  const multi = layoutInlinePills(
    [
      { left: 180, right: 820, top: 70, bottom: 96 }, // line 0: starts mid-line
      { left: 100, right: 860, top: 106, bottom: 132 }, // line 1: wrapped full line, flush with line 0
      { left: 100, right: 440, top: 178, bottom: 204 }, // line 2: after blank <p><br></p> (gap 46px > 26*0.9)
      { left: 100, right: 620, top: 214, bottom: 240 }, // line 3: consecutive paragraph, wider than line 2
    ],
    origin,
  );
  assert.equal(multi.kind, 'multiline');
  assert.equal(multi.boxes.length, 4);

  const [b0, b1, b2, b3] = multi.boxes;
  // Flush integer-pixel seam between line 0 and line 1 (zero overlap, zero gap)
  assert.equal(b0.top + b0.height, b1.top);
  assert.equal(Number.isInteger(b1.top), true);
  // Line 0 corners: top outer rounded, bottom tucked against wider line 1
  assert.deepEqual(b0.corners, { topLeft: 4, topRight: 4, bottomRight: 0, bottomLeft: 0 });
  // Line 1 corners: overhangs line 0 on both left and right, bottom exposed above blank line
  assert.deepEqual(b1.corners, { topLeft: 4, topRight: 4, bottomRight: 4, bottomLeft: 4 });

  // Blank paragraph gap between line 1 and line 2 is NOT bridged
  assert.ok(b2.top > b1.top + b1.height + 20);

  // Line 2 and line 3 share a flush seam; line 3 sticks out to the right so its topRight is rounded
  assert.equal(b2.top + b2.height, b3.top);
  assert.deepEqual(b2.corners, { topLeft: 4, topRight: 4, bottomRight: 0, bottomLeft: 0 });
  assert.deepEqual(b3.corners, { topLeft: 0, topRight: 4, bottomRight: 4, bottomLeft: 4 });

  // Horizontally disjoint consecutive lines (e.g. end of line 0 to start of line 1) stay separate with rounded corners
  const disjoint = layoutInlinePills(
    [
      { left: 760, right: 840, top: 70, bottom: 96 },
      { left: 100, right: 200, top: 106, bottom: 132 },
    ],
    origin,
  );
  assert.equal(disjoint.kind, 'multiline');
  assert.ok(disjoint.boxes[1].top > disjoint.boxes[0].top + disjoint.boxes[0].height);
  assert.deepEqual(disjoint.boxes[0].corners, { topLeft: 4, topRight: 4, bottomRight: 4, bottomLeft: 4 });
  assert.deepEqual(disjoint.boxes[1].corners, { topLeft: 4, topRight: 4, bottomRight: 4, bottomLeft: 4 });
});
