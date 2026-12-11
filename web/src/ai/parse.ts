// Reading what the model sends back. Nothing here trusts the answer: suggestions are
// cleaned and de-duplicated, and Lab results are checked against the text they claim to
// be about before the app will act on them.

import { trimUnits, sentenceCuts } from '../doc/trim.ts';
import { countWords } from '../doc/text.ts';
import type { FoundSentence, OfferedText, SentenceCuts, TrimUnit } from '../doc/trim.ts';
import type { Scope } from '../types/doc.ts';
import type { LabKind } from './prompts.ts';
import { isJsonArray, isJsonObject, isNumber, isString, parseJson } from '../types/json.ts';
import type { Incoming, JsonObject } from '../types/json.ts';

/** A trim answer, checked: a finding for each sentence the model spoke of. */
export interface TrimAnswer {
  items: FoundSentence[];
  rejected: number;
  sentences: number;
}

/** A passage a marking pass points at; for the typo pass, with its `replace`. */
export interface LabMark {
  n: number;
  start: number;
  end: number;
  reason: string;
  replace?: string;
}

export interface RejectedBy {
  unmatched: number;
  rewrite: number;
  noChange: number;
}

/** A marking or typo answer, checked. */
export interface MarksAnswer {
  items: LabMark[];
  rejected: number;
  rejectedBy: RejectedBy;
}

export interface SuggestionFilterOptions {
  existing?: string[];
  count: number;
  scope: Scope;
}

/** What the model said of a sentence, once its number and text are known to be there. */
interface TrimEntry extends JsonObject {
  s: number;
  text: string;
}

/**
 * An array where the model's list should have an object. It has none of the fields the Lab
 * reads, so it stands in the list as an object with no fields: counted, then rejected.
 */
const NO_FIELDS: JsonObject = {};

// --- streamed suggestions ---------------------------------------------------------------

/** Collects streamed text and hands back whole lines as they complete. */
export class LineStream {
  #pending: string = '';

  push(chunk: string): string[] {
    this.#pending += chunk;
    const lines = this.#pending.split(/\r?\n/);
    this.#pending = lines.pop() ?? '';

    return lines.filter((line) => line.trim() !== '');
  }

  flush(): string[] {
    const rest = this.#pending;
    this.#pending = '';

    return rest.trim() ? [rest] : [];
  }
}

const WRAPPERS: ReadonlyArray<readonly [string, string]> = [
  ['"', '"'],
  ['“', '”'],
  ["'", "'"],
  ['‘', '’'],
  ['`', '`'],
  ['**', '**'],
  ['*', '*'],
  ['_', '_'],
  ['[[', ']]'],
];

/** One line of the model's answer as a usable suggestion, or '' if it is not one. */
export function cleanSuggestion(line: string, scope: Scope): string {
  let text = line.replace(/\s+/g, ' ').trim();

  if (!text || /^`{3}/.test(text)) return '';
  text = text.replace(/^(?:\d+[.)]|[-*•–—])\s+/, '');

  if (text.endsWith(':')) return ''; // "Here are five alternatives:"

  for (let changed = true; changed; ) {
    changed = false;

    if (scope === 'word') {
      const bare = text.replace(/[.,;:]+$/, '');

      if (bare !== text) {
        text = bare;
        changed = true;
      }
    }

    for (const [open, close] of WRAPPERS) {
      if (text.length > open.length + close.length && text.startsWith(open) && text.endsWith(close)) {
        const inner = text.slice(open.length, text.length - close.length);

        if (inner.includes(open) && open !== close) continue;

        if (open === close && open.length === 1 && inner.includes(open)) continue; // a quote inside, not around
        text = inner.trim();
        changed = true;
      }
    }
  }

  return text;
}

/**
 * A filter for streaming: feed it lines one at a time and it returns the suggestion to
 * add, or null. It drops repeats of what the writer already has (ignoring case), repeats
 * of itself, over-long "words", and anything past `count`.
 */
export function suggestionFilter({ existing = [], count, scope }: SuggestionFilterOptions): (line: string) => string | null {
  const seen = new Set(existing.map((v) => v.trim().toLowerCase()));
  let accepted = 0;

  return (line) => {
    if (accepted >= count) return null;
    const text = cleanSuggestion(line, scope);

    if (!text) return null;

    if (scope === 'word' && countWords(text) > 12) return null;
    const key = text.toLowerCase();

    if (seen.has(key)) return null;
    seen.add(key);
    accepted += 1;

    return text;
  };
}

export function acceptSuggestions(lines: readonly string[], existing: string[] | undefined, count: number, scope: Scope): string[] {
  const accept = suggestionFilter({ existing, count, scope });

  return lines.flatMap((line) => {
    const text = accept(line);

    return text === null ? [] : [text];
  });
}

// --- Lab answers ----------------------------------------------------------------------------

const UNREADABLE = 'The AI did not answer in the expected form.';

function readJSON(raw: string): JsonObject {
  const text = raw.trim();
  const candidates = [text, text.replace(/^```[a-z]*\s*/i, '').replace(/\s*```$/, '')];
  const open = text.indexOf('{');
  const close = text.lastIndexOf('}');

  if (open >= 0 && close > open) candidates.push(text.slice(open, close + 1));

  for (const candidate of candidates) {
    try {
      const value = parseJson(candidate);

      if (isJsonObject(value)) return value;
    } catch {
      // try the next way of reading it
    }
  }

  throw new Error(UNREADABLE);
}

function list(data: JsonObject, key: string): JsonObject[] {
  const items = data[key];

  if (!isJsonArray(items)) throw new Error(UNREADABLE);

  return items.flatMap((item) => (isJsonObject(item) ? [item] : isJsonArray(item) ? [NO_FIELDS] : []));
}

/**
 * The items of the answer's list that have arrived whole, from an answer still on its way.
 * A long answer (a trim sends every paragraph back) takes seconds to arrive, and what is
 * there can be shown meanwhile. Reads the objects of the first list in `rawText`, leaving
 * out the one still being written; anything else in the list is passed over.
 */
export function arrivedSoFar(rawText: string): unknown[] {
  const items: unknown[] = [];
  const from = rawText.indexOf('[');

  if (from < 0) return items;
  let depth = 0; // of braces, inside the list
  let start = -1;
  let quoted = false;

  for (let i = from + 1; i < rawText.length; i++) {
    const ch = rawText[i];

    if (quoted) {
      if (ch === '\\') i += 1;
      else if (ch === '"') quoted = false;
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === '{') {
      if (depth === 0) start = i;
      depth += 1;
    } else if (ch === '}') {
      depth -= 1;

      if (depth === 0 && start >= 0) {
        try {
          items.push(JSON.parse(rawText.slice(start, i + 1)));
        } catch {
          // not an item after all
        }

        start = -1;
      }
    } else if (ch === ']' && depth === 0) {
      break;
    }
  }

  return items;
}

const plainQuotes = (text: string): string => text.replace(/[’‘]/g, "'").replace(/[“”]/g, '"');

/** Finds `quote` in `text` at or after `from`, also matching straight quotes to curly. */
function locate(text: string, quote: string, from: number): number {
  const exact = text.indexOf(quote, from);

  if (exact >= 0) return exact;

  return plainQuotes(text).indexOf(plainQuotes(quote), from); // same length, so offsets hold
}

const REACH = 6; // how far the numbers may have slipped

/**
 * What a sentence loses in becoming what the model sent for it, or null if that is not
 * the sentence with words deleted. Some models give it its number again, as the draft does.
 */
function lost(unit: TrimUnit, entry: TrimEntry): SentenceCuts | null {
  const shorter = entry.text.trim();
  const bare = shorter.replace(new RegExp(`^\\[${entry.s}\\]\\s*`), '');

  return sentenceCuts(unit, shorter) ?? (bare === shorter ? null : sentenceCuts(unit, bare));
}

/**
 * Whether what the model sent for a sentence is that sentence at all, reworded as it may
 * be: three in five of its words are the sentence's. A sentence reworded is still spoken
 * of. Another sentence under this one's number is not, and how much the piece is said to
 * need it is not to be taken as said of this one.
 */
function alike(unit: TrimUnit, shorter: string): boolean {
  const words = (text: string): string[] => plainQuotes(text).toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  const has = new Map<string, number>();

  for (const word of words(unit.text)) has.set(word, (has.get(word) ?? 0) + 1);
  const said = words(shorter);
  let shared = 0;

  for (const word of said) {
    const left = has.get(word);

    if (!left) continue;
    has.set(word, left - 1);
    shared += 1;
  }

  return said.length > 0 && shared * 5 >= said.length * 3;
}

/**
 * How far the model's numbers stand from the sentences its words are of. A long list is
 * easily miscounted: the real model has sent a whole answer back with every sentence under
 * the number of one four further on. That is nought, unless fewer than half of what it
 * sent are their own sentences with words deleted and another reading explains at least
 * two, and more than twice as many. One sentence that could pass for its neighbor moves
 * nothing.
 */
function slipOf(entries: readonly TrimEntry[], units: ReadonlyMap<number, TrimUnit>): number {
  const fitting = (by: number): number =>
    entries.filter((entry) => {
      const unit = units.get(entry.s + by);

      return unit !== undefined && lost(unit, entry);
    }).length;

  const here = fitting(0);

  if (here * 2 >= entries.length) return 0;
  let slip = 0;
  let most = here;

  for (let step = 1; step <= REACH; step++) {
    for (const by of [step, -step]) {
      const fits = fitting(by);

      if (fits > most) [slip, most] = [by, fits];
    }
  }

  return most >= 2 && most > here * 2 ? slip : 0;
}

/**
 * Joins two trim answers about the same piece. The result has each sentence that one of the
 * answers speaks of. Where both speak of a sentence, the second answer wins. (The Lab asks
 * again when an answer leaves out most of the piece.)
 */
export function mergeTrimAnswers(first: TrimAnswer, second: TrimAnswer): TrimAnswer {
  const heard = new Set(second.items.map((item) => item.s));
  const items = [...second.items, ...first.items.filter((item) => !heard.has(item.s))].sort((a, b) => a.s - b.s);

  return { items, rejected: first.rejected + second.rejected, sentences: second.sentences };
}

/** A paragraph number in front of a passage, written in one of the usual ways: [2], (2), 2. or 2), or alone on its line. */
const numberedAs = (n: number): RegExp => new RegExp(`^(?:\\[${n}\\]|\\(${n}\\)|${n}[.)]|${n}(?=\\n))\\s*`);

/** A passage without line breaks at its ends: a paragraph has none. */
function unbroken(text: string): string;
function unbroken(text: Incoming): Incoming;
function unbroken(text: Incoming): Incoming {
  return isString(text) ? text.replace(/^[\r\n]+|[\r\n]+$/g, '') : text;
}

interface Placed {
  n: number;
  quote: string;
  replace: Incoming;
}

/**
 * Where a quoted passage is: `{ n, quote, replace }`, or null if no one paragraph has it.
 * Some models put the paragraph number in front of the passage, as the draft shows it, and
 * in front of the replacement too. Then the Lab takes the number off. Some models give the
 * wrong paragraph number. Then the Lab uses the one paragraph that has the passage.
 */
function place(byNumber: ReadonlyMap<number, string>, n: Incoming, given: string, replacement: Incoming): Placed | null {
  const quote = unbroken(given);
  const replace = unbroken(replacement);
  const tries: { quote: string; replace: Incoming }[] = [{ quote, replace }];
  const number = isNumber(n) && Number.isInteger(n) ? numberedAs(n) : null;

  if (number?.test(quote)) tries.push({ quote: quote.replace(number, ''), replace: isString(replace) ? replace.replace(number, '') : replace });
  const usable = tries.filter((one) => one.quote.trim() !== '');

  for (const one of usable) {
    // Paragraph numbers are numbers: anything else finds no paragraph, as `get` would.
    if (!isNumber(n)) continue;
    const text = byNumber.get(n);

    if (text !== undefined && locate(text, one.quote, 0) >= 0) return { n, ...one };
  }

  // The Lab looks in other paragraphs only for a passage with a word in it: a number or a
  // mark could be anywhere.
  for (const one of usable.filter((other) => /\p{L}{2}/u.test(other.quote))) {
    const holders = [...byNumber].filter(([, text]) => locate(text, one.quote, 0) >= 0);

    if (holders.length === 1) return { n: holders[0][0], ...one };
  }

  return null;
}

const wordTokens = (text: string): string[] => plainQuotes(text).toLowerCase().match(/[\p{L}\p{N}]+(?:'[\p{L}\p{N}]+)*/gu) ?? [];

// A typo fix changes at most three words on one side and five in total (so multi-word slips
// like "take a back" -> "taken aback" pass, while clause rewrites do not). Pure punctuation
// and capitalization fixes change zero word tokens.
const MOST_SIDE_CHANGED = 3;
const MOST_TOTAL_CHANGED = 5;

/** Whether a typo replacement stays within typo/punctuation scale rather than rewriting. */
function isSmallFix(before: string, after: string): boolean {
  const a = wordTokens(before);
  const b = wordTokens(after);
  // The most words that the two have in common, in the same order.
  let row: number[] = Array.from({ length: b.length + 1 }, () => 0);

  for (const word of a) {
    const next = [0];

    for (let j = 1; j <= b.length; j++) next[j] = word === b[j - 1] ? row[j - 1] + 1 : Math.max(row[j], next[j - 1]);
    row = next;
  }

  const shared = row[b.length];
  const removed = a.length - shared;
  const added = b.length - shared;

  return Math.max(removed, added) <= MOST_SIDE_CHANGED && removed + added <= MOST_TOTAL_CHANGED;
}

/** How much the piece needs a sentence: 1 to 5, and 5 where the model does not say. */
const needOf = (value: Incoming): number => (isNumber(value) && Number.isInteger(value) ? Math.min(5, Math.max(1, value)) : 5);

/**
 * Checks a Lab answer against the paragraphs it was asked about.
 *
 * - 'trim':  items are { s, n, start, end, need, runs, caseFixes }, one for each sentence the
 *            model spoke of: where it stands in its paragraph, how much the piece needs it,
 *            and the words it could lose (none, where it came back as anything but itself
 *            with words deleted). What is then cut is for doc/trim.js to choose. `sentences`
 *            is how many it was asked about.
 * - 'typos': items are { n, start, end, replace, reason }
 * - marks:   items are { n, start, end, reason }
 *
 * Anything that does not check out is left out and counted in `rejected` (and for 'typos'
 * and marks, broken down in `rejectedBy` as `{ unmatched, rewrite, noChange }`).
 * Throws if the answer is not JSON of the expected shape at all.
 */
export function parseLabResponse(kind: 'trim', rawText: string, paragraphs: readonly OfferedText[]): TrimAnswer;
export function parseLabResponse(kind: Exclude<LabKind, 'trim'>, rawText: string, paragraphs: readonly OfferedText[]): MarksAnswer;
export function parseLabResponse(kind: LabKind, rawText: string, paragraphs: readonly OfferedText[]): TrimAnswer | MarksAnswer;
export function parseLabResponse(kind: LabKind, rawText: string, paragraphs: readonly OfferedText[]): TrimAnswer | MarksAnswer {
  const data = readJSON(rawText);
  const byNumber = new Map(paragraphs.map((p) => [p.n, p.text]));
  let rejected = 0;

  if (kind === 'trim') {
    const items: FoundSentence[] = [];
    const units = new Map(trimUnits(paragraphs).map((unit) => [unit.s, unit]));
    const entries = list(data, 'sentences');
    const said = entries.filter((entry): entry is TrimEntry => Number.isInteger(entry.s) && isString(entry.text));
    rejected += entries.length - said.length;
    const slip = slipOf(said.filter((entry) => entry.text.trim() !== ''), units);
    const done = new Set();

    for (const entry of said) {
      const unit = units.get(entry.s + slip);

      if (!unit || done.has(unit.s)) {
        rejected += 1;
        continue;
      }

      // Reworded, it loses nothing, though it may still go whole. So does one left empty.
      // Words that are not the sentence's at all say nothing of it.
      const shorter = entry.text.trim();
      const cuts = shorter === '' ? null : lost(unit, entry);

      if (!cuts && shorter !== '') {
        rejected += 1;

        if (!alike(unit, shorter)) continue;
      }

      done.add(unit.s);
      items.push({ s: unit.s, n: unit.n, start: unit.start, end: unit.end, need: needOf(entry.need), ...(cuts ?? { runs: [], caseFixes: [] }) });
    }

    items.sort((a, b) => a.s - b.s);

    return { items, rejected, sentences: units.size };
  }

  const items: LabMark[] = [];
  const typos = kind === 'typos';
  const taken = new Map<number, [number, number][]>(); // paragraph number -> [start, end] ranges already used
  const rejectedBy: RejectedBy = { unmatched: 0, rewrite: 0, noChange: 0 };

  for (const entry of list(data, typos ? 'fixes' : 'marks')) {
    const quoted = typos ? entry.find : entry.text;
    const found = isString(quoted) ? place(byNumber, entry.n, quoted, entry.replace) : null;

    if (found === null) {
      rejectedBy.unmatched += 1;
      continue;
    }

    const { n, quote, replace } = found;
    // `place` only finds a passage in a paragraph that `byNumber` has.
    const text = byNumber.get(n)!;
    const ranges = taken.get(n) ?? [];
    let fix: string | undefined; // the replacement, for a typo that checks out
    // A quote that repeats ("really … really") marks the next occurrence each time.
    let start = locate(text, quote, 0);

    while (start >= 0 && ranges.some(([s, e]) => start === s && start + quote.length === e)) start = locate(text, quote, start + 1);

    if (start < 0) {
      rejectedBy.unmatched += 1;
      continue;
    }

    const end = start + quote.length;

    if (typos) {
      const actual = text.slice(start, end);

      if (!isString(replace) || /[\r\n]/.test(replace) || !isSmallFix(quote, replace)) {
        rejectedBy.rewrite += 1;
        continue;
      }

      if (replace === quote || replace === actual) {
        rejectedBy.noChange += 1;
        continue;
      }

      fix = replace;
    }

    if (ranges.some(([s, e]) => start < e && end > s)) continue; // overlaps an earlier one
    ranges.push([start, end]);
    taken.set(n, ranges);
    const reason = isString(entry.reason) ? entry.reason.trim() : '';
    items.push(typos && fix !== undefined ? { n, start, end, replace: fix, reason } : { n, start, end, reason });
  }

  rejected = rejectedBy.unmatched + rejectedBy.rewrite + rejectedBy.noChange;

  return { items, rejected, rejectedBy };
}
