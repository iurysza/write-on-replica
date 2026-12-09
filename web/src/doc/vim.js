// Pure Vim motions and edits over Write On's block document model.
//
// Each block is one logical line (see doc/blocks.js); a position is { block, offset }.
// Nothing here touches the DOM or editor state: every edit returns new blocks, a caret
// position and (when it removes or yanks text) the register entry to keep.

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

const WORD = /[\p{L}\p{N}_]/u;
const SPACE = /\s/;

export function charClass(ch) {
  if (!ch) return 'space';
  if (SPACE.test(ch)) return 'space';
  if (WORD.test(ch)) return 'word';
  return 'punct';
}

/** Offset of the first non-whitespace character in `text`, or 0 if blank/all spaces. */
export function firstNonBlank(text) {
  for (let i = 0; i < text.length; i++) {
    if (!SPACE.test(text[i])) return i;
  }
  return 0;
}

/** Clamps a position into normal-mode bounds: 0..len-1 on non-empty lines, 0 on empty lines. */
export function clampNormal(blocks, pos) {
  if (!blocks.length) return { block: 0, offset: 0 };
  const block = clamp(pos.block, 0, blocks.length - 1);
  const len = lengthOf(blocks[block]);
  return { block, offset: len === 0 ? 0 : clamp(pos.offset, 0, len - 1) };
}

/** Clamps a position into insert-mode bounds: 0..len. */
export function clampInsert(blocks, pos) {
  if (!blocks.length) return { block: 0, offset: 0 };
  const block = clamp(pos.block, 0, blocks.length - 1);
  return { block, offset: clamp(pos.offset, 0, lengthOf(blocks[block])) };
}

const precedes = (a, b) => a.block < b.block || (a.block === b.block && a.offset < b.offset);
const samePos = (a, b) => a.block === b.block && a.offset === b.offset;

function order(a, b) {
  return precedes(b, a) ? [b, a] : [a, b];
}

// --- single-step word helpers --------------------------------------------------------------

/**
 * One step of `w`. When `forOperator` is true, returns `{ pos, crossed, reachedEol }` so
 * `dw`/`yw` can stop at the end of the line instead of joining with the next line.
 */
function stepWordForward(blocks, pos) {
  const text = textOf(blocks[pos.block]);
  const lastBlock = blocks.length - 1;

  if (text.length === 0) {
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

  let i = Math.min(pos.offset, text.length - 1);
  const cls = charClass(text[i]);
  if (cls !== 'space') {
    while (i < text.length && charClass(text[i]) === cls) i += 1;
  }
  while (i < text.length && charClass(text[i]) === 'space') i += 1;

  if (i < text.length) {
    return { pos: { block: pos.block, offset: i }, crossedFrom: null, reachedEol: false };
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
    pos: { block: pos.block, offset: Math.max(0, text.length - 1) },
    crossedFrom: null,
    reachedEol: true,
  };
}

function stepWordBackward(blocks, pos) {
  let block = pos.block;
  let text = textOf(blocks[block]);
  let i = pos.offset - 1;

  while (i >= 0 && charClass(text[i]) === 'space') i -= 1;

  if (i < 0) {
    if (block === 0) return { block: 0, offset: 0 };
    block -= 1;
    text = textOf(blocks[block]);
    if (text.length === 0) return { block, offset: 0 };
    i = text.length - 1;
    while (i >= 0 && charClass(text[i]) === 'space') i -= 1;
    if (i < 0) return { block, offset: 0 };
  }

  const cls = charClass(text[i]);
  while (i > 0 && charClass(text[i - 1]) === cls) i -= 1;
  return { block, offset: i };
}

function stepWordEnd(blocks, pos) {
  let block = pos.block;
  let text = textOf(blocks[block]);
  let i = pos.offset + 1;

  // Move off the current character, crossing into following lines if needed.
  while (true) {
    while (i < text.length && charClass(text[i]) === 'space') i += 1;
    if (i < text.length) break;
    if (block >= blocks.length - 1) {
      return { block, offset: Math.max(0, text.length - 1) };
    }
    block += 1;
    text = textOf(blocks[block]);
    i = 0;
  }

  const cls = charClass(text[i]);
  while (i + 1 < text.length && charClass(text[i + 1]) === cls) i += 1;
  return { block, offset: i };
}

// --- motions -------------------------------------------------------------------------------

/**
 * Computes the destination of a normal-mode motion.
 * `count` is null when the user typed no explicit count (matters for `G` vs `3G`, `gg` vs `3gg`).
 * Returns `{ pos, goalCol }`.
 */
export function applyMotion(blocks, pos, motion, count = null, goalCol = null) {
  const from = clampNormal(blocks, pos);
  const n = Math.max(1, count ?? 1);
  const lastBlock = Math.max(0, blocks.length - 1);

  switch (motion) {
    case 'left': {
      const next = { block: from.block, offset: Math.max(0, from.offset - n) };
      return { pos: next, goalCol: next.offset };
    }
    case 'right': {
      const len = lengthOf(blocks[from.block]);
      const next = { block: from.block, offset: len === 0 ? 0 : Math.min(len - 1, from.offset + n) };
      return { pos: next, goalCol: next.offset };
    }
    case 'down': {
      const want = goalCol ?? from.offset;
      const block = Math.min(lastBlock, from.block + n);
      const len = lengthOf(blocks[block]);
      const offset = len === 0 ? 0 : want === Infinity ? len - 1 : Math.min(len - 1, want);
      return { pos: { block, offset }, goalCol: want };
    }
    case 'up': {
      const want = goalCol ?? from.offset;
      const block = Math.max(0, from.block - n);
      const len = lengthOf(blocks[block]);
      const offset = len === 0 ? 0 : want === Infinity ? len - 1 : Math.min(len - 1, want);
      return { pos: { block, offset }, goalCol: want };
    }
    case 'lineStart':
      return { pos: { block: from.block, offset: 0 }, goalCol: 0 };
    case 'firstNonBlank': {
      const offset = firstNonBlank(textOf(blocks[from.block]));
      return { pos: { block: from.block, offset }, goalCol: offset };
    }
    case 'lineEnd': {
      const block = Math.min(lastBlock, from.block + n - 1);
      const len = lengthOf(blocks[block]);
      return { pos: { block, offset: Math.max(0, len - 1) }, goalCol: Infinity };
    }
    case 'wordForward': {
      let at = from;
      for (let step = 0; step < n; step++) at = stepWordForward(blocks, at).pos;
      return { pos: at, goalCol: at.offset };
    }
    case 'wordBackward': {
      let at = from;
      for (let step = 0; step < n; step++) at = stepWordBackward(blocks, at);
      return { pos: at, goalCol: at.offset };
    }
    case 'wordEnd': {
      let at = from;
      for (let step = 0; step < n; step++) at = stepWordEnd(blocks, at);
      return { pos: at, goalCol: at.offset };
    }
    case 'top': {
      const block = clamp((count ?? 1) - 1, 0, lastBlock);
      const offset = firstNonBlank(textOf(blocks[block]));
      return { pos: { block, offset }, goalCol: offset };
    }
    case 'bottom': {
      const block = count !== null ? clamp(count - 1, 0, lastBlock) : lastBlock;
      const offset = firstNonBlank(textOf(blocks[block]));
      return { pos: { block, offset }, goalCol: offset };
    }
    default:
      return { pos: from, goalCol: goalCol ?? from.offset };
  }
}

/**
 * Computes the range an operator (`'d'`, `'c'`, `'y'`) acts on for `motion`.
 * Returns:
 *   - `{ kind: 'char', start, end }` (half-open `[start, end)`)
 *   - `{ kind: 'line', from, to }` (inclusive block indices `from..to`)
 *   - `null` when the range is empty (no-op)
 */
export function operatorRange(blocks, pos, motion, count = null, operator = 'd') {
  const from = clampNormal(blocks, pos);
  const n = Math.max(1, count ?? 1);
  const lastBlock = Math.max(0, blocks.length - 1);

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
    return { kind: 'char', start: { block: from.block, offset: Math.max(0, from.offset - n) }, end: from };
  }
  if (motion === 'right') {
    const len = lengthOf(blocks[from.block]);
    if (len === 0) return null;
    const endOffset = Math.min(len, from.offset + n);
    if (endOffset <= from.offset) return null;
    return { kind: 'char', start: from, end: { block: from.block, offset: endOffset } };
  }
  if (motion === 'lineStart') {
    if (from.offset === 0) return null;
    return { kind: 'char', start: { block: from.block, offset: 0 }, end: from };
  }
  if (motion === 'firstNonBlank') {
    const target = { block: from.block, offset: firstNonBlank(textOf(blocks[from.block])) };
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
    const len = lengthOf(blocks[from.block]);
    if (len === 0 && from.block === lastBlock) return null;
    const target = applyMotion(blocks, from, 'wordEnd', n).pos;
    const targetLen = lengthOf(blocks[target.block]);
    const end = { block: target.block, offset: Math.min(targetLen, target.offset + 1) };
    if (samePos(from, end) || precedes(end, from)) return null;
    return { kind: 'char', start: from, end };
  }
  if (motion === 'wordForward') {
    const text = textOf(blocks[from.block]);
    // Vim rule: `cw` on a non-whitespace character changes to the end of the word,
    // keeping trailing spaces (same as `ce`). On whitespace, it changes the whitespace.
    if (operator === 'c' && text.length > 0 && charClass(text[from.offset]) !== 'space') {
      let at = from;
      for (let step = 0; step < n - 1; step++) at = stepWordForward(blocks, at).pos;
      const atText = textOf(blocks[at.block]);
      if (atText.length > 0 && charClass(atText[at.offset]) !== 'space') {
        const cls = charClass(atText[at.offset]);
        let end = at.offset;
        while (end < atText.length && charClass(atText[end]) === cls) end += 1;
        return { kind: 'char', start: from, end: { block: at.block, offset: end } };
      }
      // Last step landed on spaces or empty line: take up to the end of that word.
      const target = stepWordEnd(blocks, at);
      const end = { block: target.block, offset: Math.min(lengthOf(blocks[target.block]), target.offset + 1) };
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
        // Started on a blank line: delete up to the start of the next line.
        return { kind: 'char', start: from, end: at };
      }
      return { kind: 'char', start: from, end };
    }
    if (samePos(from, at)) return null;
    return { kind: 'char', start: from, end: at };
  }

  return null;
}

// --- edits & register ----------------------------------------------------------------------

function linesOf(blocks, from, to) {
  const runs = [];
  const texts = [];
  for (let b = from; b <= to; b++) {
    const len = lengthOf(blocks[b]);
    runs.push(extractRuns(blocks, { block: b, offset: 0 }, { block: b, offset: len })[0]);
    texts.push(textOf(blocks[b]));
  }
  return { text: texts.join('\n'), runs, linewise: true };
}

/** Yanks a resolved `operatorRange` without modifying the document. */
export function yankRange(blocks, range) {
  if (!range) return null;
  if (range.kind === 'line') return linesOf(blocks, range.from, range.to);
  return {
    text: extractText(blocks, range.start, range.end),
    runs: extractRuns(blocks, range.start, range.end),
    linewise: false,
  };
}

/** Deletes (or prepares to change) whole lines `from..to` inclusive. */
export function deleteLines(blocks, from, to, { forChange = false } = {}) {
  const start = clamp(from, 0, blocks.length - 1);
  const end = clamp(to, start, blocks.length - 1);
  const register = linesOf(blocks, start, end);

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
export function deleteMotionRange(blocks, range, { forChange = false } = {}) {
  if (!range) return null;
  if (range.kind === 'line') return deleteLines(blocks, range.from, range.to, { forChange });
  const register = yankRange(blocks, range);
  const cut = deleteRange(blocks, range.start, range.end);
  const caret = forChange ? cut.caret : clampNormal(cut.blocks, cut.caret);
  return { blocks: cut.blocks, caret, register };
}

/** `x`: deletes up to `count` characters starting at `pos` on the current line. */
export function deleteChars(blocks, pos, count = 1) {
  const from = clampNormal(blocks, pos);
  const len = lengthOf(blocks[from.block]);
  if (len === 0) return null;
  const end = { block: from.block, offset: Math.min(len, from.offset + Math.max(1, count)) };
  return deleteMotionRange(blocks, { kind: 'char', start: from, end }, { forChange: false });
}

function makePlainBlocks(lines) {
  return lines.map((runs) => (runs.length ? { kind: 'p', runs: runs.map((r) => ({ ...r })) } : { kind: 'blank', runs: [] }));
}

/** `p` / `P`: pastes `register` after (`before: false`) or before (`before: true`) `pos`, `count` times. */
export function putRegister(blocks, pos, register, { before = false, count = 1 } = {}) {
  if (!register) return null;
  const from = clampNormal(blocks, pos);
  const n = Math.max(1, count);

  if (register.linewise) {
    const lines = register.runs ?? register.text.split('\n').map((line) => (line ? [{ text: line }] : []));
    const added = [];
    for (let k = 0; k < n; k++) added.push(...makePlainBlocks(lines));
    const at = before ? from.block : from.block + 1;
    const next = [...blocks.slice(0, at), ...added, ...blocks.slice(at)];
    return {
      blocks: next,
      caret: { block: at, offset: firstNonBlank(textOf(next[at])) },
    };
  }

  const len = lengthOf(blocks[from.block]);
  const insertAt = before || len === 0 ? from : { block: from.block, offset: Math.min(len, from.offset + 1) };
  let next = blocks;
  let caret = insertAt;
  for (let k = 0; k < n; k++) {
    const placed = register.runs ? insertRuns(next, caret, register.runs) : insertText(next, caret, register.text);
    next = placed.blocks;
    caret = placed.caret;
  }
  const land = caret.offset > 0 ? { block: caret.block, offset: caret.offset - 1 } : caret;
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
