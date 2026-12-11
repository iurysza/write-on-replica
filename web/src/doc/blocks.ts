// Editing the document as data. A document is a list of blocks (see format.js); a
// position is { block, offset }, an offset into the block's text. Every function here
// returns new blocks and leaves its input alone, so a list of blocks is also a snapshot.
//
// The editor uses these for every edit that changes structure (Return, joining lines,
// deleting across lines, pasting, ghosting, grouping) and lets the browser do plain typing
// inside a paragraph.

import type { Block, Groups, MarkFlag, Marks, Pos, Range, RichBlockKind, Run } from '../types/doc.ts';
import { tidyGroup, setVariantText } from './model.ts';
import { fixArticle, wordAt } from './text.ts';
import type { TextSpan } from './text.ts';

/** The blocks after a structural edit, and where the caret goes. */
export interface BlockEdit {
  blocks: Block[];
  caret: Pos;
}

/** Where a group is: its block and offsets; `whole` for a paragraph group. */
export interface GroupPlace {
  block: number;
  start: number;
  end: number;
  whole: boolean;
}

/** The marks the bold, italic and inline code commands set: every mark but ghost. */
export type EmphasisMark = Exclude<MarkFlag, 'ghost'>;

/** What an inline mark command acts on, and whether it sets the mark or clears it. */
export interface MarkPlan extends Range {
  on: boolean;
}

/** What withRuns copies from the block it is like: its kind, heading level and group. */
type BlockLike = Pick<Block, 'kind' | 'level' | 'vid'>;

// --- runs ---------------------------------------------------------------------------------

export const textOf = (block: Block): string => block.runs.map((run) => run.text).join('');
export const lengthOf = (block: Block): number => block.runs.reduce((n, run) => n + run.text.length, 0);

// The marks a run can carry besides its group: each is either true or absent.
const FLAGS: readonly MarkFlag[] = ['ghost', 'bold', 'italic', 'code'];

const isRichKind = (kind: Block['kind']): kind is RichBlockKind => kind === 'code' || kind === 'quote' || kind === 'ul' || kind === 'ol';

const sameMarks = (a: Marks, b: Marks): boolean => a.vid === b.vid && FLAGS.every((flag) => Boolean(a[flag]) === Boolean(b[flag]));

function run(text: string, marks: Marks = {}): Run {
  const made: Run = { text };

  if (marks.vid) made.vid = marks.vid;

  for (const flag of FLAGS) if (marks[flag]) made[flag] = true;

  return made;
}

function mergeRuns(runs: readonly Run[]): Run[] {
  const merged: Run[] = [];

  for (const piece of runs) {
    if (!piece.text) continue;
    const last = merged[merged.length - 1];

    if (last && sameMarks(last, piece)) last.text += piece.text;
    else merged.push({ ...piece });
  }

  return merged;
}

function splitRuns(runs: readonly Run[], offset: number): [Run[], Run[]] {
  const left: Run[] = [];
  const right: Run[] = [];
  let at = 0;

  for (const piece of runs) {
    const end = at + piece.text.length;

    if (end <= offset) left.push(piece);
    else if (at >= offset) right.push(piece);
    else {
      left.push({ ...piece, text: piece.text.slice(0, offset - at) });
      right.push({ ...piece, text: piece.text.slice(offset - at) });
    }

    at = end;
  }

  return [left, right];
}

/**
 * A block like `like` (its kind, heading level and paragraph group) holding `runs`.
 */
function withRuns(like: BlockLike, runs: readonly Run[]): Block {
  const merged = mergeRuns(runs);
  let block: Block;

  if (like.kind === 'h') block = { kind: 'h', level: like.level, runs: merged };
  else if (isRichKind(like.kind)) block = { kind: like.kind, runs: merged };
  else block = merged.length ? { kind: 'p', runs: merged } : { kind: 'blank', runs: [] };

  if (like.vid) block.vid = like.vid;

  return block;
}

const plain = (runs: readonly Run[]): Block => withRuns({ kind: 'p' }, runs);
const replaceBlocks = (blocks: readonly Block[], from: number, count: number, ...items: Block[]): Block[] => [...blocks.slice(0, from), ...items, ...blocks.slice(from + count)];

/**
 * The marks newly typed text takes at `offset`: those of the run it falls strictly inside,
 * or, on a boundary, only what both neighbors share. So typing at the edge of a group, a
 * ghost run or bold or italic text lands outside it, as it does after "**bold**" in Markdown.
 */
export function marksAt(block: Block, offset: number): Marks {
  let at = 0;
  let left: Run | undefined;
  let right: Run | undefined;

  for (const piece of block.runs) {
    const end = at + piece.text.length;

    if (at < offset && offset < end) return marksOf(piece);

    if (end === offset) left = piece;

    if (at === offset) right = piece;
    at = end;
  }

  const marks: Marks = {};

  if (left && right) {
    if (left.vid && left.vid === right.vid) marks.vid = left.vid;

    for (const flag of FLAGS) if (left[flag] && right[flag]) marks[flag] = true;
  }

  return marks;
}

/** True when `offset` is at the edge of a marked run, where typing must be placed by hand. */
export function atMarkedEdge(block: Block, offset: number): boolean {
  let at = 0;

  for (const piece of block.runs) {
    const end = at + piece.text.length;

    if ((offset === at || offset === end) && (piece.vid || FLAGS.some((flag) => piece[flag]))) return true;
    at = end;
  }

  return false;
}

function marksOf(piece: Run): Marks {
  const { text: _text, ...marks } = run('', piece);

  return marks;
}

// --- structure ------------------------------------------------------------------------------

/**
 * Return. Inside a code block, blockquote or list: pressing Return on a non-empty block
 * continues the same kind on the new line; pressing Return on an empty block exits cleanly
 * back to a plain paragraph. Everywhere else, the text after the caret moves to a new plain
 * paragraph below.
 */
export function splitBlock(blocks: Block[], pos: Pos): BlockEdit {
  const block = blocks[pos.block];

  if (isRichKind(block.kind)) {
    if (block.runs.length === 0) {
      return { blocks: replaceBlocks(blocks, pos.block, 1, { kind: 'blank', runs: [] }), caret: { block: pos.block, offset: 0 } };
    }

    if (pos.offset === 0) {
      return { blocks: replaceBlocks(blocks, pos.block, 0, { kind: block.kind, runs: [] }), caret: { block: pos.block + 1, offset: 0 } };
    }

    const [left, right] = splitRuns(block.runs, pos.offset);

    return {
      blocks: replaceBlocks(blocks, pos.block, 1, withRuns(block, left), withRuns({ kind: block.kind }, right)),
      caret: { block: pos.block + 1, offset: 0 },
    };
  }

  if (pos.offset === 0 && block.kind !== 'blank') {
    return { blocks: replaceBlocks(blocks, pos.block, 0, { kind: 'blank', runs: [] }), caret: { block: pos.block + 1, offset: 0 } };
  }

  const [left, right] = splitRuns(block.runs, pos.offset);

  return {
    blocks: replaceBlocks(blocks, pos.block, 1, withRuns(block, left), plain(right)),
    caret: { block: pos.block + 1, offset: 0 },
  };
}

/** Backspace at the start of block `index`. Null if there is nothing to do. */
export function mergeBackward(blocks: Block[], index: number): BlockEdit | null {
  const block = blocks[index];

  if (block.kind === 'h' || isRichKind(block.kind)) {
    const demoted = withRuns({ kind: 'p', vid: block.vid }, block.runs);

    return { blocks: replaceBlocks(blocks, index, 1, demoted), caret: { block: index, offset: 0 } };
  }

  if (index === 0) return null;
  const previous = blocks[index - 1];

  if (previous.kind === 'blank') return { blocks: replaceBlocks(blocks, index - 1, 1), caret: { block: index - 1, offset: 0 } };
  const caret = { block: index - 1, offset: lengthOf(previous) };

  if (block.kind === 'blank') return { blocks: replaceBlocks(blocks, index, 1), caret };

  return { blocks: replaceBlocks(blocks, index - 1, 2, withRuns(previous, [...previous.runs, ...block.runs])), caret };
}

/** Forward delete at the end of block `index`. Null if there is nothing to do. */
export function mergeForward(blocks: Block[], index: number): BlockEdit | null {
  const block = blocks[index];
  const next = blocks[index + 1];

  if (!next) return null;

  if (block.kind === 'blank') return { blocks: replaceBlocks(blocks, index, 1), caret: { block: index, offset: 0 } };
  const caret = { block: index, offset: lengthOf(block) };

  if (next.kind === 'blank') return { blocks: replaceBlocks(blocks, index + 1, 1), caret };

  return { blocks: replaceBlocks(blocks, index, 2, withRuns(block, [...block.runs, ...next.runs])), caret };
}

/** Removes the text from `start` to `end`, joining what is left of the two end blocks. */
export function deleteRange(blocks: Block[], start: Pos, end: Pos): BlockEdit {
  const first = blocks[start.block];
  const last = blocks[end.block];
  const [left] = splitRuns(first.runs, start.offset);
  const [, right] = splitRuns(last.runs, end.offset);
  const runs = [...left, ...right];
  let joined: Block;

  if (start.block === end.block) joined = withRuns(first, runs);
  else if (mergeRuns(runs).length === 0) joined = { kind: 'blank', runs: [] };
  else joined = withRuns(start.offset === 0 ? last : first, runs); // a block deleted from its start does not pass on its kind

  return { blocks: replaceBlocks(blocks, start.block, end.block - start.block + 1, joined), caret: { ...start } };
}

/** Inserts text at `pos`. Line breaks in the text start new plain paragraphs. */
export function insertText(blocks: Block[], pos: Pos, text: string): BlockEdit {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const block = blocks[pos.block];
  const marks = marksAt(block, pos.offset);
  const [left, right] = splitRuns(block.runs, pos.offset);

  if (lines.length === 1) {
    const typed = withRuns(block.kind === 'blank' ? { kind: 'p', vid: block.vid } : block, [...left, run(lines[0], marks), ...right]);

    return { blocks: replaceBlocks(blocks, pos.block, 1, typed), caret: { block: pos.block, offset: pos.offset + lines[0].length } };
  }

  const lastLine = lines[lines.length - 1];
  const continuation: BlockLike = block.kind === 'code' ? { kind: 'code' } : { kind: 'p' };

  const made = [
    withRuns(block.kind === 'blank' ? { kind: 'p', vid: block.vid } : block, [...left, run(lines[0], marks)]),
    ...lines.slice(1, -1).map((line) => withRuns(continuation, [run(line)])),
    withRuns(continuation, [run(lastLine), ...right]),
  ];

  return {
    blocks: replaceBlocks(blocks, pos.block, 1, ...made),
    caret: { block: pos.block + lines.length - 1, offset: lastLine.length },
  };
}

/** The text between two positions, one line per block. */
export function extractText(blocks: Block[], start: Pos, end: Pos): string {
  const lines: string[] = [];

  for (let i = start.block; i <= end.block; i++) {
    const text = textOf(blocks[i]);
    lines.push(text.slice(i === start.block ? start.offset : 0, i === end.block ? end.offset : text.length));
  }

  return lines.join('\n');
}

/** The text between two positions as runs, one list per block, with bold, italic and code only. */
export function extractRuns(blocks: Block[], start: Pos, end: Pos): Run[][] {
  const lines: Run[][] = [];

  for (let i = start.block; i <= end.block; i++) {
    const [, rest] = splitRuns(blocks[i].runs, i === start.block ? start.offset : 0);
    const [inside] = splitRuns(rest, (i === end.block ? end.offset : lengthOf(blocks[i])) - (i === start.block ? start.offset : 0));
    lines.push(mergeRuns(inside.map((piece) => run(piece.text, { bold: piece.bold, italic: piece.italic, code: piece.code }))));
  }

  return lines;
}

/** Inserts runs from extractRuns at `pos`, each with its own bold, italic and code. */
export function insertRuns(blocks: Block[], pos: Pos, lines: readonly (readonly Run[])[]): BlockEdit {
  const text = lines.map((line) => line.map((piece) => piece.text).join('')).join('\n');
  const typed = insertText(blocks, pos, text);
  let made = typed.blocks;
  lines.forEach((line, k) => {
    const block = pos.block + k;
    let offset = k === 0 ? pos.offset : 0;

    for (const piece of line) {
      const from = { block, offset };
      const to = { block, offset: offset + piece.text.length };
      made = setMark(made, from, to, 'bold', Boolean(piece.bold));
      made = setMark(made, from, to, 'italic', Boolean(piece.italic));
      made = setMark(made, from, to, 'code', Boolean(piece.code));
      offset = to.offset;
    }
  });

  return { blocks: made, caret: typed.caret };
}

// --- ghost ----------------------------------------------------------------------------------

function mapRange(blocks: Block[], start: Pos, end: Pos, change: (piece: Run) => Run): Block[] {
  const out = [...blocks];

  for (let i = start.block; i <= end.block; i++) {
    const block = blocks[i];
    const from = i === start.block ? start.offset : 0;
    const to = i === end.block ? end.offset : lengthOf(block);

    if (to <= from) continue;
    const [before, rest] = splitRuns(block.runs, from);
    const [inside, after] = splitRuns(rest, to - from);
    out[i] = withRuns(block, [...before, ...inside.map(change), ...after]);
  }

  return out;
}

/** Sets or clears ghost on exactly the given range. */
export function setGhost(blocks: Block[], start: Pos, end: Pos, on: boolean): Block[] {
  return mapRange(blocks, start, end, (piece) => run(piece.text, { ...piece, ghost: on }));
}

// --- bold and italic ----------------------------------------------------------------------------

/** Sets or clears `mark` ('bold' or 'italic') on exactly the given range. */
export function setMark(blocks: Block[], start: Pos, end: Pos, mark: EmphasisMark, on: boolean): Block[] {
  return mapRange(blocks, start, end, (piece) => run(piece.text, { ...piece, [mark]: on }));
}

/**
 * What the bold or italic command acts on: the selection, or the word at a caret. `on` is
 * false when all of that text has the mark already, so the command takes it off.
 * Null if there is no word or only spaces.
 */
export function markPlan(blocks: Block[], selection: Range | null | undefined, mark: EmphasisMark): MarkPlan | null {
  if (!selection) return null;
  let { start, end } = selection;

  if (start.block === end.block && start.offset === end.offset) {
    const word = wordAt(textOf(blocks[start.block]), start.offset);

    if (!word) return null;
    end = { block: start.block, offset: word.end };
    start = { block: start.block, offset: word.start };
  }

  if (!/\S/.test(extractText(blocks, start, end))) return null;
  let all = true;

  for (let i = start.block; i <= end.block && all; i++) {
    const from = i === start.block ? start.offset : 0;
    const to = i === end.block ? end.offset : lengthOf(blocks[i]);
    let at = 0;

    for (const piece of blocks[i].runs) {
      const pieceEnd = at + piece.text.length;
      // A space looks the same either way, so only the characters that are not spaces count.
      const inside = piece.text.slice(Math.max(from, at) - at, Math.min(to, pieceEnd) - at);

      if (!piece[mark] && /\S/.test(inside)) all = false;
      at = pieceEnd;
    }
  }

  return { start: { ...start }, end: { ...end }, on: !all };
}

// --- block formatting -------------------------------------------------------------------------

function selectedSpan(blocks: readonly Block[], selection: Range | null | undefined): [number, number] | null {
  if (!selection || blocks.length === 0) return null;
  const from = Math.max(0, Math.min(blocks.length - 1, Math.min(selection.start.block, selection.end.block)));
  const to = Math.max(0, Math.min(blocks.length - 1, Math.max(selection.start.block, selection.end.block)));

  return [from, to];
}

/**
 * Toggles heading `level` (1..6) on the selected block(s). If all non-blank selected blocks
 * (or the single selected block) are already headings of `level`, toggles them back to plain
 * paragraphs; otherwise sets them to heading `level`.
 */
export function toggleHeading(blocks: Block[], selection: Range | null | undefined, level: number): Block[] {
  const span = selectedSpan(blocks, selection);

  if (!span) return blocks;
  const [from, to] = span;
  const slice = blocks.slice(from, to + 1);
  const nonBlank = slice.filter((block) => block.kind !== 'blank');
  const targets = from === to || nonBlank.length === 0 ? slice : nonBlank;
  const already = targets.every((block) => block.kind === 'h' && block.level === level);
  const out = [...blocks];

  for (let i = from; i <= to; i++) {
    const block = blocks[i];

    if (from < to && nonBlank.length > 0 && block.kind === 'blank') continue;
    out[i] = already ? withRuns({ kind: 'p', vid: block.vid }, block.runs) : withRuns({ kind: 'h', level, vid: block.vid }, block.runs);
  }

  return out;
}

/**
 * Toggles `kind` ('code' | 'quote' | 'ul' | 'ol') across the selected block(s). If all
 * non-blank selected blocks (or the single selected block) already have `kind`, toggles
 * them back to plain paragraphs; otherwise sets them to `kind`.
 */
export function toggleBlockKind(blocks: Block[], selection: Range | null | undefined, kind: RichBlockKind): Block[] {
  const span = selectedSpan(blocks, selection);

  if (!span) return blocks;
  const [from, to] = span;
  const slice = blocks.slice(from, to + 1);
  const nonBlank = slice.filter((block) => block.kind !== 'blank');
  const targets = from === to || nonBlank.length === 0 ? slice : nonBlank;
  const already = targets.every((block) => block.kind === kind);
  const out = [...blocks];

  for (let i = from; i <= to; i++) {
    const block = blocks[i];

    if (from < to && nonBlank.length > 0 && block.kind === 'blank') continue;
    out[i] = already ? withRuns({ kind: 'p', vid: block.vid }, block.runs) : withRuns({ kind, vid: block.vid }, block.runs);
  }

  return out;
}

// --- rewriting --------------------------------------------------------------------------------

/**
 * Block `index` with each character of its text passed through `write(offset)`, which
 * gives what to put in its place: the same character, another, or '' to drop it. Marks stay
 * with whatever is left of the text they were on.
 */
export function rewriteBlock(blocks: Block[], index: number, write: (offset: number) => string): Block[] {
  const block = blocks[index];
  let at = 0;

  const runs = block.runs.map((piece) => {
    let text = '';

    for (let i = 0; i < piece.text.length; i++) text += write(at + i);
    at += piece.text.length;

    return run(text, piece);
  });

  const made = withRuns(block, runs);

  // Nothing left: a plain blank line, whatever the block was.
  return replaceBlocks(blocks, index, 1, made.runs.length ? made : { kind: 'blank', runs: [] });
}

// --- groups -----------------------------------------------------------------------------------

/** Marks `start`..`end` of one block as inline group `vid`, replacing any groups inside. */
export function wrapInline(blocks: Block[], index: number, start: number, end: number, vid: string): Block[] {
  return mapRange(blocks, { block: index, offset: start }, { block: index, offset: end }, (piece) => run(piece.text, { ...piece, vid }));
}

/** Makes block `index` a paragraph group, dissolving inline groups inside it. */
export function setBlockGroup(blocks: Block[], index: number, vid: string): Block[] {
  const block = blocks[index];
  const made = withRuns(block, block.runs.map((piece) => run(piece.text, { ...piece, vid: undefined })));
  made.vid = vid;

  return replaceBlocks(blocks, index, 1, made);
}

/** Removes every mark of group `vid`, leaving its text. */
export function clearGroup(blocks: Block[], vid: string): Block[] {
  return blocks.map((block) => {
    const marked = block.vid === vid || block.runs.some((piece) => piece.vid === vid);

    if (!marked) return block;
    const cleared = withRuns(block, block.runs.map((piece) => (piece.vid === vid ? run(piece.text, { ...piece, vid: undefined }) : piece)));

    if (block.vid === vid) delete cleared.vid;

    return cleared;
  });
}

/** Where group `vid` is: `{ block, start, end, whole }`, `whole` for a paragraph group. */
export function locateGroup(blocks: Block[], vid: string): GroupPlace | null {
  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i];

    if (block.vid === vid) return { block: i, start: 0, end: lengthOf(block), whole: true };
    let at = 0;
    let start = -1;

    for (const piece of block.runs) {
      if (piece.vid === vid) {
        if (start < 0) start = at;
      } else if (start >= 0) {
        return { block: i, start, end: at, whole: false };
      }

      at += piece.text.length;
    }

    if (start >= 0) return { block: i, start, end: at, whole: false };
  }

  return null;
}

/** The smallest range around `start`..`end` that does not cut through an inline group. */
export function expandToGroups(block: Block, start: number, end: number): TextSpan {
  let from = start;
  let to = end;
  let at = 0;
  const spans = new Map<string, TextSpan>();

  for (const piece of block.runs) {
    const pieceEnd = at + piece.text.length;

    if (piece.vid) {
      const span = spans.get(piece.vid) ?? { start: at, end: pieceEnd };
      span.end = pieceEnd;
      spans.set(piece.vid, span);
    }

    at = pieceEnd;
  }

  for (const span of spans.values()) {
    if (span.start < to && span.end > from) {
      from = Math.min(from, span.start);
      to = Math.max(to, span.end);
    }
  }

  return { start: from, end: to };
}

/**
 * Shows different text for group `vid`. Ghost marking inside the group belongs to the
 * variant that was showing, so it goes; a group that was ghosted as a whole stays ghosted.
 */
export function setGroupText(blocks: Block[], vid: string, text: string): Block[] {
  const where = locateGroup(blocks, vid);

  if (!where) return blocks;
  const block = blocks[where.block];
  // The new text takes the bold, italic and code of the group's first character.
  const style = (first: Run | undefined): Marks => ({ bold: first?.bold, italic: first?.italic, code: first?.code });

  if (where.whole) return replaceBlocks(blocks, where.block, 1, withRuns(block, [run(text, style(block.runs[0]))]));
  const [before, rest] = splitRuns(block.runs, where.start);
  const [inside, after] = splitRuns(rest, where.end - where.start);
  const ghost = inside.every((piece) => piece.ghost);

  return replaceBlocks(blocks, where.block, 1, withRuns(block, [...before, run(text, { vid, ghost, ...style(inside[0]) }), ...after]));
}

// An "a" or "an" standing alone just before `offset`, with one space after it.
const ARTICLE = /(^|[^\p{L}\p{N}'’])(an?|An?|AN) $/u;

/**
 * Shows different text for group `vid`, as setGroupText does, and says where the group
 * now ends. With `agreeArticle`, an "a" or "an" just before the group is made to agree
 * with the new text ("like a thumbtack" becomes "like an eraser"); the article keeps its
 * capital and its ghosting, and one that is part of another group is left alone.
 * `end` is null if the group is not there.
 */
/** The blocks with a group's text swapped, and where the shown text ends (null if the group is gone). */
export interface ShownVariant {
  blocks: Block[];
  end: Pos | null;
}

export function showVariant(
  blocks: Block[],
  vid: string,
  text: string,
  { agreeArticle = false }: { agreeArticle?: boolean } = {},
): ShownVariant {
  const where = locateGroup(blocks, vid);

  if (!where) return { blocks, end: null };
  let shown = setGroupText(blocks, vid, text);
  let start = where.start;

  if (agreeArticle && !where.whole) {
    const block = shown[where.block];
    const before = textOf(block).slice(0, start);
    const found = ARTICLE.exec(before);
    const agreed = found ? fixArticle(before, text) : before;

    if (found && agreed !== before) {
      const from = found.index + found[1].length;
      const [left, rest] = splitRuns(block.runs, from);
      const [old, right] = splitRuns(rest, found[2].length);

      if (!old.some((piece) => piece.vid)) {
        const article = run(agreed.slice(from, agreed.length - 1), marksOf(old[0]));
        shown = replaceBlocks(shown, where.block, 1, withRuns(block, [...left, article, ...right]));
        start += article.text.length - found[2].length;
      }
    }
  }

  return { blocks: shown, end: { block: where.block, offset: start + text.length } };
}

/**
 * Where a caret at `position` belongs after showVariant has swapped the text of a group.
 * @param was  the group's place before the swap (from locateGroup)
 * @param end  the end of its new text (showVariant's `end`)
 * @param grew by how much the group's block is longer than it was
 * A caret in the group, or at either edge of it, goes to the end of the new text. One
 * later in the same block stays among the words it was in. One before the group, or in
 * another block, stays where it was.
 */
export function carryCaret(position: Pos, was: GroupPlace, end: Pos, grew: number): Pos {
  if (position.block !== was.block) return position;

  if (was.whole || (position.offset >= was.start && position.offset <= was.end)) return end;

  if (position.offset > was.end) return { block: position.block, offset: position.offset + grew };

  return position;
}

// --- normalizing ------------------------------------------------------------------------------

// Blocks that have been through normalizeBlocks and carry no group: in order already, and
// nothing elsewhere in the document can put them out of it.
const settled = new WeakSet<Block>();

function sameBlock(a: Block, b: Block): boolean {
  if (a.kind !== b.kind || a.level !== b.level || a.vid !== b.vid || a.runs.length !== b.runs.length) return false;

  for (let i = 0; i < a.runs.length; i++) {
    const one = a.runs[i];
    const other = b.runs[i];

    if (one.text !== other.text || !sameMarks(one, other)) return false;
  }

  return true;
}

/** Blocks put in order, and the groups that still have text in them. */
export interface NormalizedBlocks {
  blocks: Block[];
  groups: Groups;
}

/**
 * Puts the document back in order after any edit:
 *  - a group keeps one place: the first run of text that carries its id, or the first
 *    block for a paragraph group. Later copies (left by splitting) are unmarked;
 *  - groups do not nest, and a mark with no group, or of the wrong kind, is removed;
 *  - each group's showing variant is re-read from its text;
 *  - groups with no text left in the document are forgotten.
 *
 * A block that was in order already comes back as the same object, so whatever is kept
 * per block (how it renders, its word count, an undo step's copy of it) is kept across
 * the edit, and an edit to one paragraph of a long piece costs little more than that
 * paragraph.
 */
export function normalizeBlocks(blocks: Block[], groups: Groups): NormalizedBlocks {
  const seen = new Map<string, string>(); // vid -> its text
  const out: Block[] = [];

  for (const original of blocks) {
    if (settled.has(original)) {
      out.push(original);
      continue;
    }

    const block = original;
    let blockVid = block.vid;

    if (blockVid) {
      const group = groups[blockVid];

      if (!group || group.scope !== 'paragraph' || seen.has(blockVid) || block.runs.length === 0) blockVid = undefined;
    }

    let previousVid: string | undefined;

    const runs = block.runs.map((piece) => {
      let vid = piece.vid;

      if (vid) {
        const group = groups[vid];
        const continues = previousVid === vid;

        if (blockVid || !group || group.scope === 'paragraph' || (seen.has(vid) && !continues)) vid = undefined;
      }

      previousVid = vid;

      if (vid) seen.set(vid, (seen.get(vid) ?? '') + piece.text);

      return vid === piece.vid ? piece : run(piece.text, { ...piece, vid: undefined });
    });

    const cleaned = withRuns(block.kind === 'blank' ? { kind: 'p' } : block, runs);
    delete cleaned.vid;

    if (blockVid) {
      cleaned.vid = blockVid;
      seen.set(blockVid, textOf(cleaned));
    }

    const kept = sameBlock(cleaned, original) ? original : cleaned;

    if (!kept.vid && !kept.runs.some((piece) => piece.vid)) settled.add(kept);
    out.push(kept);
  }

  const kept: Groups = {};

  for (const [vid, text] of seen) {
    const group = tidyGroup(groups[vid]);
    setVariantText(group, group.active, text);
    kept[vid] = tidyGroup(group);
  }

  if (out.length === 0) out.push({ kind: 'blank', runs: [] });

  return { blocks: out, groups: kept };
}
