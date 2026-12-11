// Checking a trim, and counting it out. The AI is asked to return each sentence with words
// removed; nothing it sends is trusted. `alignDeletion` accepts a shortened text only if it
// can be reached from the original by deleting tokens, and reports exactly which stretches
// were deleted. A text that was reworded in any way is refused. What a level of trim then
// takes, of what the sentences could lose and of the sentences themselves, is chosen at the
// foot of this file; those stretches are what the Lab fades.

import { countWords, sentences } from './text.ts';
import type { TextSpan } from './text.ts';

export interface OfferedText {
  n: number;
  text: string;
}

export interface DeletedRun extends TextSpan {
  index: number;
}

export interface CaseFix extends TextSpan {
  text: string;
  run: number;
}

export interface Deletion {
  runs: DeletedRun[];
  caseFixes: CaseFix[];
}

export interface SentenceCuts {
  runs: TextSpan[];
  caseFixes: CaseFix[];
}

/** A sentence of the piece, numbered through from 1; `start` and `end` are in its paragraph. */
export interface TrimUnit extends TextSpan {
  s: number;
  n: number;
  text: string;
}

export interface FoundSentence extends SentenceCuts, TextSpan {
  s: number;
  n: number;
  need: number;
}

export interface ParagraphCuts {
  n: number;
  runs: DeletedRun[];
  caseFixes: CaseFix[];
}

export interface ChooseCutsOptions {
  percent?: number;
  after?: number[];
  of?: number;
  depth?: number;
}

type Fate = 'tight' | 'gone';

interface Candidate {
  item: FoundSentence;
  to: Fate;
}

interface Step {
  to: Fate;
  cost: number;
}

const TOKEN = /[\p{L}\p{N}\p{M}]+(?:['’-][\p{L}\p{N}\p{M}]+)*|\s+|[^\s\p{L}\p{N}\p{M}]/gu;

export function tokenize(text: string): string[] {
  return text.match(TOKEN) ?? [];
}

const isSpace = (token: string): boolean => /^\s+$/.test(token);
const isWord = (token: string): boolean => /^[\p{L}\p{N}\p{M}]/u.test(token);

const plainQuotes = (token: string): string => token.replace(/[’‘]/g, "'").replace(/[“”]/g, '"');

function compare(original: string, answer: string): 'same' | 'case' | null {
  if (isSpace(original) && isSpace(answer)) return 'same';
  const a = plainQuotes(original);
  const b = plainQuotes(answer);

  if (a === b) return 'same';
  const [first, ...rest] = a;
  const [other, ...others] = b;

  return rest.join('') === others.join('') && first.toLowerCase() === other.toLowerCase() ? 'case' : null;
}

function recase(word: string, answer: string): string {
  const [, ...rest] = word;

  return [...answer][0] + rest.join('');
}

export function alignDeletion(original: string, trimmed: string): Deletion | null {
  const source = tokenize(original);
  const answer = tokenize(trimmed.trim());

  if (answer.length === 0) return null;

  const deleted: boolean[] = Array.from({ length: source.length }, () => false);
  const recased = new Map<number, string>();
  let j = 0;
  let cutJustBefore = false;

  for (let i = 0; i < source.length; i++) {
    const kind = j < answer.length ? compare(source[i], answer[j]) : null;
    const keep: boolean = kind === 'same' || (kind === 'case' && cutJustBefore);

    if (keep) {
      if (kind === 'case') recased.set(i, recase(source[i], answer[j]));
      j += 1;
    } else {
      deleted[i] = true;
    }

    if (!isSpace(source[i])) cutJustBefore = !keep;
  }

  if (j < answer.length) return null;

  // Where one kept mark or space sits between two cuts and the second cut ends with the
  // same token, keep that later copy instead. ", in my view," then reads as one cut
  // rather than a comma, a kept space, and the rest.
  for (let i = 1; i < source.length - 1; i++) {
    if (deleted[i] || !deleted[i - 1] || !deleted[i + 1] || isWord(source[i])) continue;
    let end = i + 1;

    while (end + 1 < source.length && deleted[end + 1]) end += 1;

    if (compare(source[i], source[end]) === 'same' && !isWord(source[end])) {
      deleted[i] = true;
      deleted[end] = false;
    }
  }

  const offsets: number[] = [];
  let at = 0;

  for (const token of source) {
    offsets.push(at);
    at += token.length;
  }

  const runs: DeletedRun[] = [];
  const runOfToken: number[] = Array.from({ length: source.length }, () => -1);

  for (let i = 0; i < source.length; i++) {
    if (!deleted[i]) continue;
    const last = runs[runs.length - 1];

    if (last && last.end === offsets[i]) last.end += source[i].length;
    else runs.push({ index: runs.length, start: offsets[i], end: offsets[i] + source[i].length });
    runOfToken[i] = runs.length - 1;
  }

  const caseFixes: CaseFix[] = [];

  for (const [i, text] of recased) {
    let before = i - 1;

    while (before >= 0 && runOfToken[before] < 0) before -= 1;

    if (before < 0) return null;
    caseFixes.push({ start: offsets[i], end: offsets[i] + source[i].length, text, run: runOfToken[before] });
  }

  caseFixes.sort((a, b) => a.start - b.start);

  return { runs, caseFixes };
}

export function applyCuts(text: string, runs: readonly DeletedRun[], caseFixes: readonly CaseFix[] = []): string {
  const cuts = [...runs].sort((a, b) => a.start - b.start);
  const accepted = new Set(cuts.map((run) => run.index));
  const fixes = caseFixes.filter((fix) => accepted.has(fix.run)).sort((a, b) => a.start - b.start);

  const keep = (from: number, to: number): string => {
    let piece = '';
    let at = from;

    for (const fix of fixes) {
      if (fix.start < from || fix.end > to) continue;
      piece += text.slice(at, fix.start) + fix.text;
      at = fix.end;
    }

    return piece + text.slice(at, to);
  };

  let result = '';
  let at = 0;

  for (const cut of cuts) {
    result = join(result, keep(at, cut.start), at > 0);
    at = cut.end;
  }

  result = join(result, keep(at, text.length), at > 0);

  return result;
}

function join(left: string, right: string, acrossCut: boolean): string {
  if (!acrossCut) return left + right;

  if (left === '') return right.trimStart();

  if (right === '') return left.trimEnd();

  if (/\s$/.test(left) && /^\s/.test(right)) return left + right.trimStart();

  if (/\s$/.test(left) && /^[,.;:!?]/.test(right)) return left.trimEnd() + right;

  return left + right;
}

export interface WordStats {
  before: number;
  after: number;
}

export function wordStats(text: string, runs: readonly DeletedRun[], caseFixes: readonly CaseFix[] = []): WordStats {
  return { before: countWords(text), after: countWords(applyCuts(text, runs, caseFixes)) };
}

export function percentChange(before: number, after: number): number {
  if (!before) return 0;

  return Math.round(((after - before) / before) * 100) || 0;
}

export function trimUnits(paragraphs: readonly OfferedText[]): TrimUnit[] {
  const units: TrimUnit[] = [];

  for (const { n, text } of paragraphs) {
    for (const { start, end } of sentences(text)) units.push({ s: units.length + 1, n, start, end, text: text.slice(start, end) });
  }

  return units;
}

export function sentenceCuts(unit: Pick<TrimUnit, 'start' | 'text'>, shorter: string): SentenceCuts | null {
  const made = alignDeletion(unit.text, shorter);

  if (!made) return null;

  return {
    runs: made.runs.map((run) => ({ start: unit.start + run.start, end: unit.start + run.end })),
    caseFixes: made.caseFixes.map((fix) => ({ start: unit.start + fix.start, end: unit.start + fix.end, text: fix.text, run: fix.run })),
  };
}

/**
 * Chooses what a trim would cut, from what the model said of each sentence.
 *
 * It goes by stages: first what sentences could lose, and any sentence the piece is better
 * without; then whole sentences, those the piece needs least first. A stage is taken whole
 * while the amount allows. Of the one it runs out in, as much is taken as comes nearest,
 * evenly from first sentence to last, and nothing of the stages after it: no sentence goes
 * while one the piece needs less still stands. If that leaves nothing at all, the least
 * there is to take is taken, so that a level is never empty where something could go.
 *
 * A sentence the piece is said not to work without goes only in a trim to half or more: to
 * halve a piece, something it needs may have to go. Then it goes last, to make up what the
 * rest could not, and only where the whole of it is still wanted, so the count is never
 * carried past what was asked for its sake. (The model is asked to say this of one
 * sentence in three at most. It has said it of more than half, and "Cut in half" then
 * came to 29%.)
 *
 * A paragraph may go whole. The piece may not.
 *
 * A level holds everything the lighter levels took: it is reached by going through their
 * amounts first, each adding to the last.
 *
 * - paragraphs: [{ n, text }] as the model was offered them
 * - found: [{ s, n, start, end, need, runs, caseFixes }]: for each sentence, how much the
 *   piece needs it (1 to 5) and what it could lose (`sentenceCuts`)
 * - percent: how much of the piece to cut
 * - after: the amounts of the lighter levels, to be gone through first
 * - of: the number of words those are percentages of, where it is not those offered
 * - depth: in place of an amount, for an answer still arriving: how many stages to take
 *   whole, four at most. What is chosen for a sentence then depends on nothing that
 *   arrives after it.
 *
 * Returns [{ n, runs: [{ index, start, end }], caseFixes }] for the paragraphs that lose
 * something, as `makeProposal` takes them.
 */
export function chooseCuts(
  paragraphs: readonly OfferedText[],
  found: readonly FoundSentence[],
  { percent = 0, after = [], of, depth }: ChooseCutsOptions = {},
): ParagraphCuts[] {
  const texts = new Map(paragraphs.map((paragraph) => [paragraph.n, paragraph.text]));
  const said = found.filter((item) => texts.has(item.n)).sort((a, b) => a.s - b.s);
  const offered = paragraphs.reduce((sum, paragraph) => sum + countWords(paragraph.text), 0);

  const whole = new Map<number, number>();
  const tight = new Map<number, number>();

  for (const item of said) {
    // `said` holds only sentences whose paragraph is in `texts`.
    const text = texts.get(item.n)!.slice(item.start, item.end);
    const inside = <T extends TextSpan>(range: T): T => ({ ...range, start: range.start - item.start, end: range.end - item.start });
    whole.set(item.s, countWords(text));
    tight.set(item.s, countWords(applyCuts(text, item.runs.map((run, index) => ({ index, ...inside(run) })), item.caseFixes.map(inside))));
  }

  const state = new Map<number, Fate>();
  // Every sentence in `said` has its counts in `whole` and `tight`.
  const now = (item: FoundSentence): number => (state.get(item.s) === 'gone' ? 0 : state.get(item.s) === 'tight' ? tight.get(item.s)! : whole.get(item.s)!);

  const stages: Candidate[][] = [
    said.filter((item) => item.need === 1 || item.runs.length > 0).map((item): Candidate => ({ item, to: item.need === 1 ? 'gone' : 'tight' })),
    ...[2, 3, 4, 5].map((need) => said.filter((item) => item.need === need).map((item): Candidate => ({ item, to: 'gone' }))),
  ];

  const SPARED = 4; // the stages before the last: after them come the sentences the piece is said to need
  const HALF = 50; // the percentage from which those may go
  const EVEN = 1e-9; // so that an amount met exactly is met, whatever the arithmetic left over
  let cut = 0;

  const step = ({ item, to }: Candidate): Step | null => {
    let how: Fate = to;

    if (how === 'gone' && cut + now(item) >= offered) how = 'tight';
    const cost = now(item) - (how === 'gone' ? 0 : tight.get(item.s)!);

    return cost > 0 ? { to: how, cost } : null;
  };

  const take = (item: FoundSentence, { to, cost }: Step): void => {
    state.set(item.s, to);
    cut += cost;
  };

  const takeUpTo = (wanted: number, most: number): void => {
    for (const stage of stages.slice(0, most)) {
      if (cut >= wanted) return;
      const open = stage.filter((candidate) => step(candidate));
      const all = open.reduce((sum, candidate) => sum + (step(candidate)?.cost ?? 0), 0);

      if (all === 0) continue;
      const share = Math.min(1, (wanted - cut) / all);
      const part = stage === stages[SPARED] ? 1 : 0.5;
      let owed = 0;

      for (const candidate of open) {
        const made = step(candidate);

        if (!made) continue;
        owed += made.cost * share;

        if (owed + EVEN < made.cost * part) continue;
        take(candidate.item, made);
        owed -= made.cost;
      }

      if (share < 1) return;
    }
  };

  if (depth) takeUpTo(Infinity, Math.min(depth, SPARED));

  for (const part of depth ? [] : [...after, percent].sort((a, b) => a - b)) {
    const wanted = Math.round(((of ?? offered) * part) / 100);

    if (wanted <= 0) continue;
    takeUpTo(wanted, part >= HALF ? stages.length : SPARED);

    if (cut > 0) continue;

    for (const stage of stages.slice(0, SPARED)) {
      const open = stage
        .map((candidate) => ({ candidate, made: step(candidate) }))
        .filter((entry): entry is { candidate: Candidate; made: Step } => entry.made !== null);

      if (open.length === 0) continue;
      const least = open.reduce((best, one) => (one.made.cost < best.made.cost ? one : best));
      take(least.candidate.item, least.made);
      break;
    }
  }

  const byParagraph = new Map<number, ParagraphCuts>();

  for (const item of said) {
    const how = state.get(item.s);

    if (!how) continue;
    const made: ParagraphCuts = byParagraph.get(item.n) ?? { n: item.n, runs: [], caseFixes: [] };
    byParagraph.set(item.n, made);

    if (how === 'gone') {
      made.runs.push({ index: made.runs.length, start: item.start, end: item.end });
      continue;
    }

    const first = made.runs.length;

    for (const run of item.runs) made.runs.push({ index: made.runs.length, start: run.start, end: run.end });

    for (const fix of item.caseFixes) made.caseFixes.push({ ...fix, run: first + fix.run });
  }

  return paragraphs.flatMap((paragraph) => {
    const made = byParagraph.get(paragraph.n);

    return made ? [made] : [];
  });
}
