// Pure Vim motions and edits over Write On's block document model.
//
// Each block is one logical line (see doc/blocks.js); a position is { block, offset } in
// UTF-16 code units, always stepped and clamped on grapheme cluster boundaries so emoji,
// ZWJ sequences, flags and combining marks are never split. Nothing here touches the DOM or
// editor state: every edit returns new blocks, a caret position and (when it removes or
// yanks text) the register entry to keep.

import {
  textOf,
  lengthOf,
  deleteRange,
  insertText,
  insertRuns,
  extractText,
  extractRuns,
} from './blocks.js';

const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));

const SEGMENTER = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
const WORD = /^[\p{L}\p{N}_]/u;
const SPACE = /^\s+$/;

/** Grapheme segments of `text`: `[{ start, end, text }, ...]`. */
export function graphemes(text) {
  if (!text) return [];
  const out = [];
  for (const { segment, index } of SEGMENTER.segment(text)) {
    out.push({ start: index, end: index + segment.length, text: segment });
  }
  return out;
}

/** Index of the grapheme containing `offset`, clamped to `0 .. segs.length - 1`. */
function graphemeIndexAt(segs, offset) {
  if (!segs.length || offset <= 0) return 0;
  for (let i = segs.length - 1; i >= 0; i--) {
    if (segs[i].start <= offset) return i;
  }
  return 0;
}

/** UTF-16 offset `steps` graphemes after `offset`, clamped to `text.length`. */
export function nextGraphemeOffset(text, offset, steps = 1) {
  const segs = graphemes(text);
  if (!segs.length) return 0;
  if (offset >= text.length) return text.length;
  const idx = graphemeIndexAt(segs, offset);
  const next = idx + Math.max(1, steps);
  return next >= segs.length ? text.length : segs[next].start;
}

/** UTF-16 offset `steps` graphemes before `offset`, clamped to `0`. */
export function prevGraphemeOffset(text, offset, steps = 1) {
  const segs = graphemes(text);
  if (!segs.length || offset <= 0) return 0;
  const n = Math.max(1, steps);
  if (offset >= text.length) return segs[Math.max(0, segs.length - n)].start;
  const idx = graphemeIndexAt(segs, offset);
  // If offset sat mid-grapheme, the first step snaps to that grapheme's start.
  const target = segs[idx].start < offset ? idx - (n - 1) : idx - n;
  return segs[Math.max(0, target)].start;
}

function lastGraphemeStart(text) {
  const segs = graphemes(text);
  return segs.length ? segs[segs.length - 1].start : 0;
}

export function charClass(grapheme) {
  if (!grapheme) return 'space';
  if (SPACE.test(grapheme)) return 'space';
  if (WORD.test(grapheme)) return 'word';
  return 'punct';
}

/** UTF-16 offset of the first non-whitespace grapheme in `text`, or 0 if blank/all spaces. */
export function firstNonBlank(text) {
  for (const seg of graphemes(text)) {
    if (charClass(seg.text) !== 'space') return seg.start;
  }
  return 0;
}

/** Clamps a position into normal-mode bounds on a grapheme start (0 on empty lines). */
export function clampNormal(blocks, pos) {
  if (!blocks.length) return { block: 0, offset: 0 };
  const block = clamp(pos.block, 0, blocks.length - 1);
  const segs = graphemes(textOf(blocks[block]));
  if (!segs.length) return { block, offset: 0 };
  return { block, offset: segs[graphemeIndexAt(segs, pos.offset)].start };
}

/** Clamps a position into insert-mode bounds on a grapheme boundary: 0..len. */
export function clampInsert(blocks, pos) {
  if (!blocks.length) return { block: 0, offset: 0 };
  const block = clamp(pos.block, 0, blocks.length - 1);
  const text = textOf(blocks[block]);
  if (pos.offset <= 0) return { block, offset: 0 };
  if (pos.offset >= text.length) return { block, offset: text.length };
  const segs = graphemes(text);
  return { block, offset: segs[graphemeIndexAt(segs, pos.offset)].start };
}

const precedes = (a, b) => a.block < b.block || (a.block === b.block && a.offset < b.offset);
const samePos = (a, b) => a.block === b.block && a.offset === b.offset;

function order(a, b) {
  return precedes(b, a) ? [b, a] : [a, b];
}

function graphemeCol(text, offset) {
  const segs = graphemes(text);
  return segs.length ? graphemeIndexAt(segs, offset) : 0;
}

function offsetAtCol(text, col) {
  const segs = graphemes(text);
  if (!segs.length) return 0;
  if (col === Infinity) return segs[segs.length - 1].start;
  return segs[clamp(col, 0, segs.length - 1)].start;
}

// --- single-step word helpers (grapheme-based) ---------------------------------------------

function stepWordForward(blocks, pos) {
  const text = textOf(blocks[pos.block]);
  const segs = graphemes(text);
  const lastBlock = blocks.length - 1;

  if (!segs.length) {
    if (pos.block < lastBlock) {
      const nextBlock = pos.block + 1;
      const nextText = textOf(blocks[nextBlock]);
      return {
        pos: { block: nextBlock, offset: firstNonBlank(nextText) },
        crossedFrom: pos.block,
        reachedEol: false,
      };
    }
    return { pos: { block: pos.block, offset: 0 }, crossedFrom: null, reachedEol: true };
  }

  let i = graphemeIndexAt(segs, pos.offset);
  const cls = charClass(segs[i].text);
  if (cls !== 'space') {
    while (i < segs.length && charClass(segs[i].text) === cls) i += 1;
  }
  while (i < segs.length && charClass(segs[i].text) === 'space') i += 1;

  if (i < segs.length) {
    return { pos: { block: pos.block, offset: segs[i].start }, crossedFrom: null, reachedEol: false };
  }

  if (pos.block < lastBlock) {
    const nextBlock = pos.block + 1;
    const nextText = textOf(blocks[nextBlock]);
    const nextOffset = nextText.length === 0 ? 0 : firstNonBlank(nextText);
    return {
      pos: { block: nextBlock, offset: nextOffset },
      crossedFrom: pos.block,
      reachedEol: false,
    };
  }

  return {
    pos: { block: pos.block, offset: segs[segs.length - 1].start },
    crossedFrom: null,
    reachedEol: true,
  };
}

function stepWordBackward(blocks, pos) {
  let block = pos.block;
  let segs = graphemes(textOf(blocks[block]));
  let i = segs.length ? graphemeIndexAt(segs, pos.offset) - 1 : -1;

  while (i >= 0 && charClass(segs[i].text) === 'space') i -= 1;

  if (i < 0) {
    if (block === 0) return { block: 0, offset: 0 };
    block -= 1;
    segs = graphemes(textOf(blocks[block]));
    if (!segs.length) return { block, offset: 0 };
    i = segs.length - 1;
    while (i >= 0 && charClass(segs[i].text) === 'space') i -= 1;
    if (i < 0) return { block, offset: 0 };
  }

  const cls = charClass(segs[i].text);
  while (i > 0 && charClass(segs[i - 1].text) === cls) i -= 1;
  return { block, offset: segs[i].start };
}

function stepWordEnd(blocks, pos) {
  let block = pos.block;
  let segs = graphemes(textOf(blocks[block]));
  let i = segs.length ? graphemeIndexAt(segs, pos.offset) + 1 : 0;

  while (true) {
    while (i < segs.length && charClass(segs[i].text) === 'space') i += 1;
    if (i < segs.length) break;
    if (block >= blocks.length - 1) {
      return { block, offset: segs.length ? segs[segs.length - 1].start : 0 };
    }
    block += 1;
    segs = graphemes(textOf(blocks[block]));
    i = 0;
  }

  const cls = charClass(segs[i].text);
  while (i + 1 < segs.length && charClass(segs[i + 1].text) === cls) i += 1;
  return { block, offset: segs[i].start };
}

// --- motions -------------------------------------------------------------------------------

/**
 * Computes the destination of a normal-mode motion.
 * `count` is null when the user typed no explicit count (matters for `G` vs `3G`, `gg` vs `3gg`).
 * `goalCol` is a grapheme column index (or `Infinity` after `$`).
 * Returns `{ pos, goalCol }`.
 * @param {any[]} blocks
 * @param {{ block: number, offset: number }} pos
 * @param {string} motion
 * @param {number | null} [count]
 * @param {number | null} [goalCol]
 */
export function applyMotion(blocks, pos, motion, count = null, goalCol = null) {
  const from = clampNormal(blocks, pos);
  const n = Math.max(1, count ?? 1);
  const lastBlock = Math.max(0, blocks.length - 1);
  const fromText = textOf(blocks[from.block]);

  switch (motion) {
    case 'left': {
      const next = { block: from.block, offset: prevGraphemeOffset(fromText, from.offset, n) };
      return { pos: next, goalCol: graphemeCol(fromText, next.offset) };
    }
    case 'right': {
      const segs = graphemes(fromText);
      const nextIdx = segs.length ? Math.min(segs.length - 1, graphemeIndexAt(segs, from.offset) + n) : 0;
      const next = { block: from.block, offset: segs.length ? segs[nextIdx].start : 0 };
      return { pos: next, goalCol: nextIdx };
    }
    case 'down': {
      const want = goalCol ?? graphemeCol(fromText, from.offset);
      const block = Math.min(lastBlock, from.block + n);
      return { pos: { block, offset: offsetAtCol(textOf(blocks[block]), want) }, goalCol: want };
    }
    case 'up': {
      const want = goalCol ?? graphemeCol(fromText, from.offset);
      const block = Math.max(0, from.block - n);
      return { pos: { block, offset: offsetAtCol(textOf(blocks[block]), want) }, goalCol: want };
    }
    case 'lineStart':
      return { pos: { block: from.block, offset: 0 }, goalCol: 0 };
    case 'firstNonBlank': {
      const offset = firstNonBlank(fromText);
      return { pos: { block: from.block, offset }, goalCol: graphemeCol(fromText, offset) };
    }
    case 'lineEnd': {
      const block = Math.min(lastBlock, from.block + n - 1);
      return { pos: { block, offset: lastGraphemeStart(textOf(blocks[block])) }, goalCol: Infinity };
    }
    case 'wordForward': {
      let at = from;
      for (let step = 0; step < n; step++) at = stepWordForward(blocks, at).pos;
      return { pos: at, goalCol: graphemeCol(textOf(blocks[at.block]), at.offset) };
    }
    case 'wordBackward': {
      let at = from;
      for (let step = 0; step < n; step++) at = stepWordBackward(blocks, at);
      return { pos: at, goalCol: graphemeCol(textOf(blocks[at.block]), at.offset) };
    }
    case 'wordEnd': {
      let at = from;
      for (let step = 0; step < n; step++) at = stepWordEnd(blocks, at);
      return { pos: at, goalCol: graphemeCol(textOf(blocks[at.block]), at.offset) };
    }
    case 'top': {
      const block = clamp((count ?? 1) - 1, 0, lastBlock);
      const text = textOf(blocks[block]);
      const offset = firstNonBlank(text);
      return { pos: { block, offset }, goalCol: graphemeCol(text, offset) };
    }
    case 'bottom': {
      const block = count !== null ? clamp(count - 1, 0, lastBlock) : lastBlock;
      const text = textOf(blocks[block]);
      const offset = firstNonBlank(text);
      return { pos: { block, offset }, goalCol: graphemeCol(text, offset) };
    }
    default:
      return { pos: from, goalCol: goalCol ?? graphemeCol(fromText, from.offset) };
  }
}

/**
 * Groups measured grapheme boxes `{ offset, top, height, left, width }` of one block into
 * top-to-bottom visual (wrapped) lines. An empty list yields one empty visual line.
 */
export function groupVisualLines(items) {
  if (!items || !items.length) return [{ items: [] }];
  const lines = [];
  for (const item of items) {
    const entry = { offset: item.offset, left: item.left, width: item.width };
    const prev = lines[lines.length - 1];
    if (prev && Math.abs(item.top - prev.top) <= Math.max(prev.height, item.height) * 0.5) {
      prev.items.push(entry);
    } else {
      lines.push({ top: item.top, height: item.height, items: [entry] });
    }
  }
  return lines;
}

/** Picks the grapheme offset on a visual line whose horizontal center is closest to `targetX`. */
export function pickVisualLineOffset(line, targetX) {
  const items = line?.items;
  if (!items || !items.length) return 0;
  if (targetX === Infinity) return items[items.length - 1].offset;
  let best = items[0];
  let bestDist = Math.abs(best.left + best.width / 2 - targetX);
  for (let i = 1; i < items.length; i++) {
    const item = items[i];
    const dist = Math.abs(item.left + item.width / 2 - targetX);
    if (dist < bestDist - 1e-6) {
      best = item;
      bestDist = dist;
    }
  }
  return best.offset;
}

/**
 * Steps vertically by `count` visual (wrapped) lines in `motion` ('down' or 'up'), using
 * `measure(blockIndex)` to read a block's visual lines on demand. Keeps `goalX` across
 * wrapped lines and steps cleanly across paragraph boundaries at the top/bottom visual line.
 * Returns `{ pos, goalX }`.
 * @param {any[]} blocks
 * @param {{ block: number, offset: number }} pos
 * @param {'up' | 'down'} motion
 * @param {number | null} [count]
 * @param {number | null} [goalX]
 * @param {(blockIndex: number) => Array<{ items: any[] }>} [measure]
 */
export function applyVisualVerticalMotion(blocks, pos, motion, count = null, goalX = null, measure = () => [{ items: [] }]) {
  const from = clampNormal(blocks, pos);
  const n = Math.max(1, count ?? 1);
  const step = motion === 'up' ? -1 : 1;
  const cache = new Map();
  const linesOfBlock = (blockIndex) => {
    if (!cache.has(blockIndex)) {
      const measured = measure(blockIndex);
      cache.set(blockIndex, Array.isArray(measured) && measured.length ? measured : [{ items: [] }]);
    }
    return cache.get(blockIndex);
  };

  let blockIdx = from.block;
  let lines = linesOfBlock(blockIdx);
  let lineIdx = 0;
  let currentItem = null;
  for (let i = 0; i < lines.length; i++) {
    const exact = lines[i].items.find((item) => item.offset === from.offset);
    if (exact) {
      lineIdx = i;
      currentItem = exact;
      break;
    }
  }
  if (!currentItem) {
    for (let i = 0; i < lines.length; i++) {
      for (const item of lines[i].items) {
        if (item.offset <= from.offset) {
          lineIdx = i;
          currentItem = item;
        }
      }
    }
  }

  const wantX =
    goalX !== null
      ? goalX
      : currentItem
        ? currentItem.left + currentItem.width / 2
        : (lines[lineIdx]?.left ?? 0);

  let moved = false;
  for (let s = 0; s < n; s++) {
    if (step > 0) {
      if (lineIdx + 1 < lines.length) {
        lineIdx += 1;
        moved = true;
      } else if (blockIdx + 1 < blocks.length) {
        blockIdx += 1;
        lines = linesOfBlock(blockIdx);
        lineIdx = 0;
        moved = true;
      } else {
        break;
      }
    } else {
      if (lineIdx > 0) {
        lineIdx -= 1;
        moved = true;
      } else if (blockIdx > 0) {
        blockIdx -= 1;
        lines = linesOfBlock(blockIdx);
        lineIdx = lines.length - 1;
        moved = true;
      } else {
        break;
      }
    }
  }

  if (!moved) return { pos: from, goalX: wantX };
  const offset = pickVisualLineOffset(lines[lineIdx], wantX);
  return { pos: clampNormal(blocks, { block: blockIdx, offset }), goalX: wantX };
}

/**
 * Computes the range an operator (`'d'`, `'c'`, `'y'`) acts on for `motion`.
 * Returns:
 *   - `{ kind: 'char', start, end }` (half-open `[start, end)` on grapheme boundaries)
 *   - `{ kind: 'line', from, to }` (inclusive block indices `from..to`)
 *   - `null` when the range is empty (no-op)
 */
export function operatorRange(blocks, pos, motion, count = null, operator = 'd') {
  const from = clampNormal(blocks, pos);
  const n = Math.max(1, count ?? 1);
  const lastBlock = Math.max(0, blocks.length - 1);
  const fromText = textOf(blocks[from.block]);

  // Linewise motions
  if (motion === 'down') {
    const to = Math.min(lastBlock, from.block + n);
    return { kind: 'line', from: from.block, to };
  }
  if (motion === 'up') {
    const start = Math.max(0, from.block - n);
    return { kind: 'line', from: start, to: from.block };
  }
  if (motion === 'top') {
    const target = clamp((count ?? 1) - 1, 0, lastBlock);
    return { kind: 'line', from: Math.min(from.block, target), to: Math.max(from.block, target) };
  }
  if (motion === 'bottom') {
    const target = count !== null ? clamp(count - 1, 0, lastBlock) : lastBlock;
    return { kind: 'line', from: Math.min(from.block, target), to: Math.max(from.block, target) };
  }

  // Characterwise motions
  if (motion === 'left') {
    if (from.offset === 0) return null;
    return { kind: 'char', start: { block: from.block, offset: prevGraphemeOffset(fromText, from.offset, n) }, end: from };
  }
  if (motion === 'right') {
    if (!fromText.length) return null;
    const endOffset = nextGraphemeOffset(fromText, from.offset, n);
    if (endOffset <= from.offset) return null;
    return { kind: 'char', start: from, end: { block: from.block, offset: endOffset } };
  }
  if (motion === 'lineStart') {
    if (from.offset === 0) return null;
    return { kind: 'char', start: { block: from.block, offset: 0 }, end: from };
  }
  if (motion === 'firstNonBlank') {
    const target = { block: from.block, offset: firstNonBlank(fromText) };
    if (samePos(from, target)) return null;
    const [start, end] = order(from, target);
    return { kind: 'char', start, end };
  }
  if (motion === 'lineEnd') {
    const block = Math.min(lastBlock, from.block + n - 1);
    const end = { block, offset: lengthOf(blocks[block]) };
    if (samePos(from, end)) return null;
    return { kind: 'char', start: from, end };
  }
  if (motion === 'wordBackward') {
    const target = applyMotion(blocks, from, 'wordBackward', n).pos;
    if (samePos(from, target)) return null;
    return { kind: 'char', start: target, end: from };
  }
  if (motion === 'wordEnd') {
    if (fromText.length === 0 && from.block === lastBlock) return null;
    const target = applyMotion(blocks, from, 'wordEnd', n).pos;
    const targetText = textOf(blocks[target.block]);
    const end = { block: target.block, offset: nextGraphemeOffset(targetText, target.offset, 1) };
    if (samePos(from, end) || precedes(end, from)) return null;
    return { kind: 'char', start: from, end };
  }
  if (motion === 'wordForward') {
    const fromSegs = graphemes(fromText);
    const fromSeg = fromSegs[graphemeIndexAt(fromSegs, from.offset)];
    // Vim rule: `cw` on a non-whitespace grapheme changes to the end of the word,
    // keeping trailing spaces (same as `ce`). On whitespace, it changes the whitespace.
    if (operator === 'c' && fromSeg && charClass(fromSeg.text) !== 'space') {
      let at = from;
      for (let step = 0; step < n - 1; step++) at = stepWordForward(blocks, at).pos;
      const atText = textOf(blocks[at.block]);
      const atSegs = graphemes(atText);
      const atIdx = graphemeIndexAt(atSegs, at.offset);
      if (atSegs.length && charClass(atSegs[atIdx].text) !== 'space') {
        const cls = charClass(atSegs[atIdx].text);
        let endIdx = atIdx;
        while (endIdx < atSegs.length && charClass(atSegs[endIdx].text) === cls) endIdx += 1;
        return { kind: 'char', start: from, end: { block: at.block, offset: atSegs[endIdx - 1].end } };
      }
      const target = stepWordEnd(blocks, at);
      const targetText = textOf(blocks[target.block]);
      const end = { block: target.block, offset: nextGraphemeOffset(targetText, target.offset, 1) };
      if (samePos(from, end)) return null;
      return { kind: 'char', start: from, end };
    }

    let at = from;
    let lastStep = null;
    for (let step = 0; step < n; step++) {
      lastStep = stepWordForward(blocks, at);
      at = lastStep.pos;
    }
    if (!lastStep) return null;
    if (lastStep.reachedEol) {
      const end = { block: at.block, offset: lengthOf(blocks[at.block]) };
      if (samePos(from, end)) return null;
      return { kind: 'char', start: from, end };
    }
    // Vim rule: when the last `w` step crosses onto a new line, stop at the end of the line
    // it left rather than deleting the newline and joining lines.
    if (lastStep.crossedFrom !== null) {
      const prev = lastStep.crossedFrom;
      const end = { block: prev, offset: lengthOf(blocks[prev]) };
      if (samePos(from, end)) {
        return { kind: 'char', start: from, end: at };
      }
      return { kind: 'char', start: from, end };
    }
    if (samePos(from, at)) return null;
    return { kind: 'char', start: from, end: at };
  }

  return null;
}

// --- visual mode ---------------------------------------------------------------------------

/**
 * What a visual selection covers, in the shape `operatorRange` gives: from `anchor` (where
 * `v` or `V` was pressed) to `cursor`, in either order. Charwise it includes the grapheme
 * under whichever of the two comes last; linewise it is whole lines.
 */
export function visualRange(blocks, anchor, cursor, linewise = false) {
  const a = clampNormal(blocks, anchor);
  const c = clampNormal(blocks, cursor);
  if (linewise) return { kind: 'line', from: Math.min(a.block, c.block), to: Math.max(a.block, c.block) };
  const [start, last] = order(a, c);
  const text = textOf(blocks[last.block]);
  return { kind: 'char', start, end: { block: last.block, offset: text.length ? nextGraphemeOffset(text, last.offset, 1) : 0 } };
}

/** The `{ start, end }` positions a resolved range spans, for showing it as a selection. */
export function rangeSpan(blocks, range) {
  if (range.kind === 'line') return { start: { block: range.from, offset: 0 }, end: { block: range.to, offset: lengthOf(blocks[range.to]) } };
  return { start: range.start, end: range.end };
}

// --- edits & register ----------------------------------------------------------------------

function cloneGroup(group) {
  return {
    scope: group.scope,
    variants: [...group.variants],
    active: group.active,
    ...(group.ai ? { ai: [...group.ai] } : {}),
  };
}

function cloneBlock(block) {
  const copy = { kind: block.kind, runs: block.runs.map((r) => ({ ...r })) };
  if (block.kind === 'h') copy.level = block.level;
  if (block.vid) copy.vid = block.vid;
  return copy;
}

function linesOf(blocks, from, to, groups = null) {
  const savedBlocks = [];
  const runs = [];
  const texts = [];
  const savedGroups = {};
  for (let b = from; b <= to; b++) {
    const block = blocks[b];
    savedBlocks.push(cloneBlock(block));
    if (groups) {
      if (block.vid && groups[block.vid]) savedGroups[block.vid] = cloneGroup(groups[block.vid]);
      for (const piece of block.runs) {
        if (piece.vid && groups[piece.vid]) savedGroups[piece.vid] = cloneGroup(groups[piece.vid]);
      }
    }
    const len = lengthOf(block);
    runs.push(extractRuns(blocks, { block: b, offset: 0 }, { block: b, offset: len })[0]);
    texts.push(textOf(block));
  }
  return { text: texts.join('\n'), runs, blocks: savedBlocks, groups: savedGroups, linewise: true };
}

/** Yanks a resolved `operatorRange` without modifying the document. */
export function yankRange(blocks, range, { groups = null } = {}) {
  if (!range) return null;
  if (range.kind === 'line') return linesOf(blocks, range.from, range.to, groups);
  return {
    text: extractText(blocks, range.start, range.end),
    runs: extractRuns(blocks, range.start, range.end),
    linewise: false,
  };
}

/** Deletes (or prepares to change) whole lines `from..to` inclusive. */
export function deleteLines(blocks, from, to, { forChange = false, groups = null } = {}) {
  const start = clamp(from, 0, blocks.length - 1);
  const end = clamp(to, start, blocks.length - 1);
  const register = linesOf(blocks, start, end, groups);

  if (forChange) {
    const next = [...blocks.slice(0, start), { kind: 'blank', runs: [] }, ...blocks.slice(end + 1)];
    return { blocks: next, caret: { block: start, offset: 0 }, register };
  }

  const remaining = [...blocks.slice(0, start), ...blocks.slice(end + 1)];
  if (remaining.length === 0) {
    return { blocks: [{ kind: 'blank', runs: [] }], caret: { block: 0, offset: 0 }, register };
  }
  const block = Math.min(start, remaining.length - 1);
  return {
    blocks: remaining,
    caret: { block, offset: firstNonBlank(textOf(remaining[block])) },
    register,
  };
}

/** Deletes (or prepares to change) a resolved `operatorRange`. */
export function deleteMotionRange(blocks, range, { forChange = false, groups = null } = {}) {
  if (!range) return null;
  if (range.kind === 'line') return deleteLines(blocks, range.from, range.to, { forChange, groups });
  const register = yankRange(blocks, range, { groups });
  const cut = deleteRange(blocks, range.start, range.end);
  const caret = forChange ? cut.caret : clampNormal(cut.blocks, cut.caret);
  return { blocks: cut.blocks, caret, register };
}

/** `x`: deletes up to `count` graphemes starting at `pos` on the current line. */
export function deleteChars(blocks, pos, count = 1) {
  const from = clampNormal(blocks, pos);
  const text = textOf(blocks[from.block]);
  if (!text.length) return null;
  const end = { block: from.block, offset: nextGraphemeOffset(text, from.offset, Math.max(1, count)) };
  return deleteMotionRange(blocks, { kind: 'char', start: from, end }, { forChange: false });
}

function makePlainBlocks(lines) {
  return lines.map((runs) => (runs.length ? { kind: 'p', runs: runs.map((r) => ({ ...r })) } : { kind: 'blank', runs: [] }));
}

/**
 * Rebuilds a saved block for linewise paste: restores its alternative groups when those ids
 * are no longer in the document (e.g. `dd` then `p` moving a line), and strips group ids
 * when duplicating (`yy p` or pasting a second time) while keeping heading, ghost and style.
 */
function materializeLineBlock(saved, savedGroups, activeGroups) {
  const copy = cloneBlock(saved);
  const takeGroup = (vid) => {
    if (!vid || !activeGroups || !savedGroups?.[vid] || activeGroups[vid]) return false;
    activeGroups[vid] = cloneGroup(savedGroups[vid]);
    return true;
  };
  if (copy.vid && !takeGroup(copy.vid)) delete copy.vid;
  const claimed = new Set();
  copy.runs = copy.runs.map((piece) => {
    if (!piece.vid) return piece;
    if (claimed.has(piece.vid) || takeGroup(piece.vid)) {
      claimed.add(piece.vid);
      return piece;
    }
    const { vid: _dropped, ...rest } = piece;
    return rest;
  });
  return copy;
}

/**
 * `p` / `P`: pastes `register` after (`before: false`) or before (`before: true`) `pos`, `count` times.
 * @param {any[]} blocks
 * @param {{ block: number, offset: number }} pos
 * @param {any} register
 * @param {{ before?: boolean, count?: number, groups?: Record<string, any> | null }} [options]
 */
export function putRegister(blocks, pos, register, { before = false, count = 1, groups = null } = {}) {
  if (!register) return null;
  const from = clampNormal(blocks, pos);
  const n = Math.max(1, count);

  if (register.linewise) {
    const nextGroups = groups ? { ...groups } : null;
    const added = [];
    for (let k = 0; k < n; k++) {
      if (register.blocks) {
        for (const saved of register.blocks) {
          added.push(materializeLineBlock(saved, register.groups, nextGroups));
        }
      } else {
        const lines = register.runs ?? register.text.split('\n').map((line) => (line ? [{ text: line }] : []));
        added.push(...makePlainBlocks(lines));
      }
    }
    const at = before ? from.block : from.block + 1;
    const next = [...blocks.slice(0, at), ...added, ...blocks.slice(at)];
    return {
      blocks: next,
      caret: { block: at, offset: firstNonBlank(textOf(next[at])) },
      ...(nextGroups ? { groups: nextGroups } : {}),
    };
  }

  const fromText = textOf(blocks[from.block]);
  const insertAt = before || fromText.length === 0 ? from : { block: from.block, offset: nextGraphemeOffset(fromText, from.offset, 1) };
  let next = blocks;
  let caret = insertAt;
  for (let k = 0; k < n; k++) {
    const placed = register.runs ? insertRuns(next, caret, register.runs) : insertText(next, caret, register.text);
    next = placed.blocks;
    caret = placed.caret;
  }
  const destText = textOf(next[caret.block]);
  const land = caret.offset > 0 ? { block: caret.block, offset: prevGraphemeOffset(destText, caret.offset, 1) } : caret;
  return { blocks: next, caret: clampNormal(next, land) };
}

/** `o`: opens a new blank line below `pos.block`, leaving `blocks[pos.block]` intact. */
export function openLineBelow(blocks, pos) {
  const from = clampNormal(blocks, pos);
  return {
    blocks: [...blocks.slice(0, from.block + 1), { kind: 'blank', runs: [] }, ...blocks.slice(from.block + 1)],
    caret: { block: from.block + 1, offset: 0 },
  };
}

/** `O`: opens a new blank line above `pos.block`, leaving `blocks[pos.block]` intact. */
export function openLineAbove(blocks, pos) {
  const from = clampNormal(blocks, pos);
  return {
    blocks: [...blocks.slice(0, from.block), { kind: 'blank', runs: [] }, ...blocks.slice(from.block)],
    caret: { block: from.block, offset: 0 },
  };
}
