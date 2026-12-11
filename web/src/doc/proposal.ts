// What a pass of the Lab proposes (design spec 6.10), held beside the document and never
// part of it until the writer says so: the passages a trim would cut, the passages a
// marking pass points at, the fixes the typo pass would make.
//
// The model is offered the paragraphs without their ghosted text, which the writer has
// already set aside. What comes back has been checked by ai/parse.js and speaks of that
// offered text; this module ties it back to the blocks.

import { countWords } from './text.ts';
import { rewriteBlock, setGhost } from './blocks.ts';
import { applyCuts } from './trim.ts';
import type { DeletedRun, OfferedText, ParagraphCuts } from './trim.ts';
import type { TextSpan } from './text.ts';
import type { Block, Pos, Range } from '../types/doc.ts';

/** A paragraph as offered to the model. `map[i]` is where character `i` of `text` stands in the block's own text. */
export interface OfferedParagraph extends OfferedText {
  block: number;
  map: number[];
}

/** One cut a trim would make: run `run` of paragraph `n`, and the stretches of its block it takes. */
export interface Cut {
  id: string;
  n: number;
  block: number;
  run: number;
  ranges: TextSpan[];
}

export interface Proposal {
  paragraphs: OfferedParagraph[];
  items: Map<number, ParagraphCuts>;
  cuts: Cut[];
}

/** Anything the Lab points at in a block: a mark, a fix or a cut. */
export interface Passage {
  id: string;
  block: number;
  ranges: TextSpan[];
}

/** A passage a marking pass points at; a fix when it has `replace`. */
export interface Mark extends Passage {
  n: number;
  reason: string;
  replace?: string;
  expected?: string;
}

/** The checked answer of a marking or typo pass, one passage of offered text. */
export interface MarkItem extends TextSpan {
  n: number;
  reason: string;
  replace?: string;
}

export interface ScopeStats {
  range: Range | null;
  words: number;
  eligible: boolean;
  paragraphs: OfferedParagraph[];
}

export const SCOPED_LAB_MIN_WORDS = 10;

const blockLength = (block: Block): number => block.runs.reduce((n, piece) => n + piece.text.length, 0);

/**
 * Normalizes a selection range `{ start: { block, offset }, end: { block, offset } }`
 * against `blocks`: clamps bounds, orders reversed endpoints, and returns null when empty
 * or collapsed.
 */
function normalizeRange(blocks: readonly Block[], range: Range | null | undefined): Range | null {
  if (!range?.start || !range?.end || blocks.length === 0) return null;

  const clamp = (pos: Pos): Pos => {
    const block = Math.max(0, Math.min(blocks.length - 1, pos.block));
    const offset = Math.max(0, Math.min(blockLength(blocks[block]), pos.offset));

    return { block, offset };
  };

  let start = clamp(range.start);
  let end = clamp(range.end);

  if (start.block > end.block || (start.block === end.block && start.offset > end.offset)) {
    [start, end] = [end, start];
  }

  if (start.block === end.block && start.offset === end.offset) return null;

  return { start, end };
}

/**
 * The paragraphs that the model gets, numbered from 1. The list has no blank lines and no
 * ghosted text. It has headings only when `headings` is true: the typo pass reads them.
 * When `range` is a non-collapsed `{ start, end }`, only text intersecting `[start, end]`
 * is offered, trimmed of leading/trailing whitespace while keeping `map` exact.
 * Where this function removes ghosted text, it also closes the gap. Thus the model does not
 * see two spaces, or a space before a comma, that the page does not have.
 * In each paragraph, `map[i]` is where character `i` of `text` stands in the block's own text.
 */
export function offered(blocks: readonly Block[], { headings = false, range = null }: { headings?: boolean; range?: Range | null } = {}): OfferedParagraph[] {
  const scope = normalizeRange(blocks, range);
  const paragraphs: OfferedParagraph[] = [];
  blocks.forEach((block, index) => {
    if (block.kind !== 'p' && !(headings && block.kind === 'h')) return;

    if (scope && (index < scope.start.block || index > scope.end.block)) return;
    const total = blockLength(block);
    const sliceStart = scope && index === scope.start.block ? scope.start.offset : 0;
    const sliceEnd = scope && index === scope.end.block ? scope.end.offset : total;

    if (sliceStart >= sliceEnd) return;
    let text = '';
    let map: number[] = [];
    let at = 0;
    let dropped = true; // so that space at the very start goes the same way

    for (const piece of block.runs) {
      const runStart = at;
      const runEnd = at + piece.text.length;
      at = runEnd;
      const lo = Math.max(runStart, sliceStart);
      const hi = Math.min(runEnd, sliceEnd);

      if (lo >= hi) continue;

      if (piece.ghost) {
        dropped = true;
      } else {
        const sub = lo === runStart && hi === runEnd ? piece.text : piece.text.slice(lo - runStart, hi - runStart);
        let from = 0;

        if (dropped) {
          const space = /^\s*/.exec(sub)?.[0].length ?? 0;

          if (space && (text === '' || /\s$/.test(text))) from = space;

          if (/[,.;:!?]/.test(sub[from] ?? '')) {
            const kept = text.trimEnd().length;
            text = text.slice(0, kept);
            map = map.slice(0, kept);
          }

          dropped = from === sub.length; // nothing of it left: the gap is still open
        }

        text += sub.slice(from);

        for (let i = from; i < sub.length; i++) map.push(lo + i);
      }
    }

    const kept = text.trimEnd().length;

    if (kept) paragraphs.push({ n: paragraphs.length + 1, block: index, text: text.slice(0, kept), map: map.slice(0, kept) });
  });

  return paragraphs;
}

/**
 * Summarizes a selection range for scoped Lab passes: normalized range, non-ghosted word
 * count inside the offered slice, whether it meets the minimum word count, and the offered
 * paragraphs themselves.
 */
export function scopeStats(blocks: readonly Block[], range: Range | null | undefined, { headings = false }: { headings?: boolean } = {}): ScopeStats {
  const normalized = normalizeRange(blocks, range);

  if (!normalized) return { range: null, words: 0, eligible: false, paragraphs: [] };
  const paragraphs = offered(blocks, { headings, range: normalized });
  const words = paragraphs.reduce((sum, paragraph) => sum + countWords(paragraph.text), 0);

  return { range: normalized, words, eligible: words >= SCOPED_LAB_MIN_WORDS, paragraphs };
}

/** The stretches of its block that `start`..`end` of a paragraph's offered text cover. */
function rangesFor(paragraph: OfferedParagraph, start: number, end: number): TextSpan[] {
  const ranges: TextSpan[] = [];

  for (let i = start; i < end; i++) {
    const at = paragraph.map[i];
    const last = ranges[ranges.length - 1];

    if (last && last.end === at) last.end = at + 1;
    else ranges.push({ start: at, end: at + 1 });
  }

  return ranges;
}

// --- trims ------------------------------------------------------------------------------------

/**
 * A trim proposal from what `offered` gave and the checked answer, [{ n, runs: [{index,
 * start, end}], caseFixes }]. Its `cuts` are in the order of the document; `ranges` are the
 * stretches of the block a cut would take, more than one where it runs across ghosted text.
 */
export function makeProposal(paragraphs: OfferedParagraph[], items: readonly ParagraphCuts[]): Proposal {
  const byNumber = new Map(items.map((item) => [item.n, item]));
  const cuts: Cut[] = [];

  for (const paragraph of paragraphs) {
    const item = byNumber.get(paragraph.n);

    if (!item) continue;

    for (const run of [...item.runs].sort((a, b) => a.start - b.start)) {
      cuts.push({ id: `c${cuts.length + 1}`, n: paragraph.n, block: paragraph.block, run: run.index, ranges: rangesFor(paragraph, run.start, run.end) });
    }
  }

  return { paragraphs, items: byNumber, cuts };
}

/** The runs of paragraph `n` that would be cut, leaving out the cuts the writer keeps. */
function accepted(proposal: Proposal, n: number, kept: ReadonlySet<string>): DeletedRun[] {
  const keeping = new Set(proposal.cuts.filter((cut) => cut.n === n && kept.has(cut.id)).map((cut) => cut.run));

  // Only called for a paragraph that has an item (`trimmed` checks first).
  return proposal.items.get(n)!.runs.filter((run) => !keeping.has(run.index));
}

/** A paragraph's offered text with its accepted cuts made, or as it is if it has none. */
function trimmed(proposal: Proposal, paragraph: OfferedParagraph, kept: ReadonlySet<string>): string {
  const item = proposal.items.get(paragraph.n);

  if (!item) return paragraph.text;

  return applyCuts(paragraph.text, accepted(proposal, paragraph.n, kept), item.caseFixes);
}

/** The words the card counts: every one that is not ghosted, headings included. */
export function wordsIn(blocks: readonly Block[]): number {
  let words = 0;

  for (const block of blocks) {
    words += countWords(block.runs.filter((piece) => !piece.ghost).map((piece) => piece.text).join(''));
  }

  return words;
}

/** Words in the piece now, and once the cuts are made. */
export interface WordCounts {
  before: number;
  after: number;
}

/**
 * The numbers on the card: words now and words once the cuts are made. Every word that is
 * not ghosted counts, headings included. For a scoped trim, `scopeWords` supplies the
 * word count of the selected passage so the change is measured against the selection.
 * `kept` holds the ids of the cuts the writer has chosen to keep.
 */
export function counts(
  blocks: readonly Block[],
  proposal: Proposal,
  kept: ReadonlySet<string> = new Set(),
  { scopeWords = null }: { scopeWords?: number | null } = {},
): WordCounts {
  const before = scopeWords ?? wordsIn(blocks);
  let after = before;

  for (const paragraph of proposal.paragraphs) {
    after += countWords(trimmed(proposal, paragraph, kept)) - countWords(paragraph.text);
  }

  return { before, after };
}

/**
 * The blocks with the cuts made, apart from those the writer keeps. A cut is ghosted, not
 * deleted: its words stay where they are, set aside, and Ghost brings them back. Nothing else
 * changes: no space, no letter, no line. The piece as it reads leaves ghosted words out.
 */
export function ghostProposal(blocks: Block[], proposal: Proposal, kept: ReadonlySet<string> = new Set()): Block[] {
  let made = blocks;

  for (const cut of proposal.cuts) {
    if (kept.has(cut.id)) continue;

    for (const range of cut.ranges) made = setGhost(made, { block: cut.block, offset: range.start }, { block: cut.block, offset: range.end }, true);
  }

  return made;
}

// --- marks and fixes --------------------------------------------------------------------------

/**
 * The passages a marking pass points at, or the typo pass would fix, from the checked
 * answer [{ n, start, end, reason, replace? }]. They come in the order of the document;
 * `ranges` as for a cut.
 */
export function makeMarks(paragraphs: readonly OfferedParagraph[], items: readonly MarkItem[]): Mark[] {
  const marks: Mark[] = [];

  for (const paragraph of paragraphs) {
    const here = items.filter((item) => item.n === paragraph.n).sort((a, b) => a.start - b.start);

    for (const { start, end, reason, replace } of here) {
      const mark: Mark = { id: `m${marks.length + 1}`, n: paragraph.n, block: paragraph.block, ranges: rangesFor(paragraph, start, end), reason };

      if (replace !== undefined) {
        mark.replace = replace;
        // What the fix expects to find across its ranges: the block's text there is the
        // offered text from start to end, ghosted text left out.
        mark.expected = paragraph.text.slice(start, end);
      }

      marks.push(mark);
    }
  }

  return marks;
}

/**
 * The blocks with each fix made: what a mark points at becomes its replacement. Marks
 * with no replacement are not fixes. The new words take the place, and the marks, of the
 * first of the old ones; ghosted text in between stays where it is.
 */
export function applyFixes(blocks: Block[], marks: readonly Mark[]): Block[] {
  const byBlock = new Map<number, Map<number, string>>();

  for (const mark of marks) {
    if (mark.replace === undefined) continue;

    if (!fixStillFits(blocks, mark)) continue; // the text moved under it: left alone (B8)
    const replace = mark.replace;
    const becomes = byBlock.get(mark.block) ?? new Map<number, string>();
    mark.ranges.forEach((range, r) => {
      for (let at = range.start; at < range.end; at++) becomes.set(at, r === 0 && at === range.start ? replace : '');
    });
    byBlock.set(mark.block, becomes);
  }

  let made = blocks;

  for (const [index, becomes] of byBlock) {
    const text = blocks[index].runs.map((piece) => piece.text).join('');
    made = rewriteBlock(made, index, (offset) => becomes.get(offset) ?? text[offset]);
  }

  return made;
}

/**
 * Whether a fix still points at what it was made for: its block and ranges are in the
 * text, and, when it knows what it expects there, that text is still there.
 */
export function fixStillFits(blocks: readonly Block[], mark: Mark): boolean {
  const block = blocks[mark.block];

  if (!Number.isInteger(mark.block) || !block || !Array.isArray(mark.ranges) || mark.ranges.length === 0) return false;
  const text = block.runs.map((piece) => piece.text).join('');

  for (const range of mark.ranges) {
    if (!(range.start >= 0 && range.start < range.end && range.end <= text.length)) return false;
  }

  if (mark.expected === undefined) return true;

  return mark.ranges.map((range) => text.slice(range.start, range.end)).join('') === mark.expected;
}

// --- marks through an edit ----------------------------------------------------------------------

const textOfBlock = (block: Block): string => block.runs.map((piece) => piece.text).join('');
const sameText = (a: Block, b: Block): boolean => a === b || textOfBlock(a) === textOfBlock(b);

/** Whether a character is part of a word. Nothing (the edge of the text) is not. */
const wordly = (ch: string | undefined): boolean => ch !== undefined && /[\p{L}\p{N}'’]/u.test(ch);
const nonWordLead = (text: string): string => /^[^\p{L}\p{N}'’]+/u.exec(text)?.[0] ?? '';
const nonWordTrail = (text: string): string => /[^\p{L}\p{N}'’]+$/u.exec(text)?.[0] ?? '';
const hasPunct = (text: string): boolean => /[^\s\p{L}\p{N}'’]/u.test(text);

/** Where each block of a stretch starts in the stretch's text, its blocks one line each. */
function startsOf(texts: readonly string[]): number[] {
  const starts: number[] = [];
  let at = 0;

  for (const text of texts) {
    starts.push(at);
    at += text.length + 1;
  }

  return starts;
}

/** The index of the last start at or before `at`. */
function locate(starts: readonly number[], at: number): number {
  let low = 0;
  let high = starts.length - 1;

  while (low < high) {
    const middle = Math.ceil((low + high) / 2);

    if (starts[middle] <= at) low = middle;
    else high = middle - 1;
  }

  return low;
}

/**
 * The marks as they stand after an edit, from the blocks before it and after it. A mark the
 * edit did not touch moves with its words. One goes if its id is in `dropIds`, if the edit
 * changed any of its words or the text between its parts, ran its words together with letters
 * they stood apart from, or edited boundary punctuation on a typo mark whose fix changes that
 * edge: it was about words that are no longer there as they were. Returns the marks that are
 * left, in the same order; one that has not moved is the same mark.
 */
export function followMarks(
  before: readonly Block[],
  after: readonly Block[],
  marks: Mark[],
  { dropIds = null }: { dropIds?: Iterable<string> | null } = {},
): Mark[] {
  const dropped = dropIds ? (dropIds instanceof Set ? dropIds : new Set(dropIds)) : null;
  const kept = dropped?.size ? marks.filter((mark) => !dropped.has(mark.id)) : marks;
  // Whole blocks that are the same at either end are left out of the reckoning.
  const most = Math.min(before.length, after.length);
  let head = 0;

  while (head < most && sameText(before[head], after[head])) head += 1;

  if (head === before.length && head === after.length) return kept;
  let tail = 0;

  while (tail < most - head && sameText(before[before.length - 1 - tail], after[after.length - 1 - tail])) tail += 1;
  const lastBefore = before.length - tail;
  const wasTexts = before.slice(head, lastBefore).map(textOfBlock);
  const nowTexts = after.slice(head, after.length - tail).map(textOfBlock);
  const was = wasTexts.join('\n');
  const now = nowTexts.join('\n');
  const wasStarts = startsOf(wasTexts);
  const nowStarts = startsOf(nowTexts);

  // What changed, in the text of the blocks between: `was` from `from` to `to` became `now`
  // from `from` to `to + shift`.
  const shorter = Math.min(was.length, now.length);
  let from = 0;

  while (from < shorter && was[from] === now[from]) from += 1;
  let back = 0;

  while (back < shorter - from && was[was.length - 1 - back] === now[now.length - 1 - back]) back += 1;
  const to = was.length - back;
  const shift = now.length - was.length;
  const edited = now.slice(from, to + shift) + was.slice(from, to);

  const left: Mark[] = [];

  for (const mark of kept) {
    if (mark.block < head) {
      left.push(mark);
      continue;
    }

    if (mark.block >= lastBefore) {
      left.push(after.length === before.length ? mark : { ...mark, block: mark.block + after.length - before.length });
      continue;
    }

    const base = wasStarts[mark.block - head];
    const start = base + mark.ranges[0].start;
    const end = base + mark.ranges[mark.ranges.length - 1].end;
    // Text put in where nothing was taken out touches a mark only if it goes inside it.
    const touched = from === to ? start < from && from < end : start < to && from < end;

    if (touched) continue;
    const by = start >= to ? shift : 0;
    const edge = (text: string, at: number): boolean => wordly(text[at]);

    if (edge(was, start - 1) !== edge(now, start + by - 1) || edge(was, end) !== edge(now, end + by)) continue;

    // A typo fix that adds or changes boundary punctuation (e.g. "increased" -> "increased.")
    // leaves the mark's interior and word adjacency intact. Drop it when a boundary edit touches
    // punctuation (or whitespace changed by the fix) at that edge.
    if (mark.replace !== undefined) {
      const orig = mark.ranges.map((range) => was.slice(base + range.start, base + range.end)).join('');
      const atStart = (from === start && to === start) || (to === start && from < start);
      const atEnd = (from === end && to === end) || (from === end && to > end);

      if (atStart && nonWordLead(orig) !== nonWordLead(mark.replace)) {
        const edgeDiff = nonWordLead(orig) + nonWordLead(mark.replace);

        if (hasPunct(edited) || /\s/.test(edgeDiff)) continue;
      }

      if (atEnd && nonWordTrail(orig) !== nonWordTrail(mark.replace)) {
        const edgeDiff = nonWordTrail(orig) + nonWordTrail(mark.replace);

        if (hasPunct(edited) || /\s/.test(edgeDiff)) continue;
      }
    }

    const index = locate(nowStarts, start + by);
    const offset = base + by - nowStarts[index];
    const block = head + index;

    if (block === mark.block && offset === 0) {
      left.push(mark);
      continue;
    }

    left.push({ ...mark, block, ranges: mark.ranges.map((range) => ({ start: range.start + offset, end: range.end + offset })) });
  }

  return left;
}

/** Whether a character position `{ block, offset }` lies inside one of `passage`'s ranges. */
function positionInPassage(passage: Passage, pos: Pos | null | undefined): boolean {
  if (!pos || passage.block !== pos.block) return false;

  return passage.ranges.some((range) => range.start <= pos.offset && pos.offset < range.end);
}

/**
 * The active Lab passage (mark, typo or trim cut) targeted by a Vim visual selection, or null.
 *
 * Normalizes reversed `span`, prefers an exact single-passage match, otherwise returns the sole
 * intersecting passage (including a single character, partial overlap, plain text enclosing one
 * passage, or visual line `V` containing one passage). When two or more passages intersect `span`,
 * falls back to whichever of them contains `cursor`, or null if `cursor` lies outside all of them.
 */
export function passageForSelection<P extends Passage>(
  passages: readonly (P | null | undefined)[] | null | undefined,
  span: Range | null | undefined,
  cursor: Pos | null = null,
): P | null {
  if (!passages?.length || !span?.start || !span?.end) return null;
  let { start, end } = span;

  if (start.block > end.block || (start.block === end.block && start.offset > end.offset)) {
    [start, end] = [end, start];
  }

  if (start.block === end.block && start.offset === end.offset) {
    const pos = cursor ?? start;

    // Unlike the loop below, this path has never skipped a missing entry: one throws here, as before.
    return passages.find((passage) => positionInPassage(passage!, pos)) ?? null;
  }

  const intersecting: P[] = [];

  for (const passage of passages) {
    if (!passage?.ranges?.length) continue;

    if (passage.block < start.block || passage.block > end.block) continue;
    const first = passage.ranges[0];
    const last = passage.ranges[passage.ranges.length - 1];

    if (start.block === end.block && passage.block === start.block && first.start === start.offset && last.end === end.offset) {
      return passage;
    }

    const lo = passage.block === start.block ? start.offset : 0;
    const hi = passage.block === end.block ? end.offset : Infinity;

    if (hi <= lo) continue;

    if (passage.ranges.some((range) => range.end > lo && range.start < hi)) {
      intersecting.push(passage);
    }
  }

  if (intersecting.length === 0) return null;

  if (intersecting.length === 1) return intersecting[0];

  if (!cursor) return null;

  return intersecting.find((passage) => positionInPassage(passage, cursor)) ?? null;
}

/** Where a position is once a mark's fix is made. It keeps to the words beside it. */
export function positionAfterFix(mark: Passage & { replace: string }, pos: Pos): Pos {
  if (pos.block !== mark.block || pos.offset <= mark.ranges[0].start) return pos;
  const start = mark.ranges[0].start;
  const end = mark.ranges[mark.ranges.length - 1].end;

  if (pos.offset < end) return { block: pos.block, offset: start + mark.replace.length };
  const taken = mark.ranges.reduce((n, range) => n + range.end - range.start, 0);

  return { block: pos.block, offset: pos.offset + mark.replace.length - taken };
}
