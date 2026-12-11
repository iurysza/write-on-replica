import type { Scope } from '../types/doc.ts';

export interface TextSpan {
  start: number;
  end: number;
}

export function countWords(text: string): number {
  const trimmed = text.trim();

  return trimmed ? trimmed.split(/\s+/).length : 0;
}

export function countChars(text: string): number {
  return text.length;
}

// Letters, digits and combining marks, with apostrophes and hyphens allowed between them:
// "don’t", "trade-offs". Matching whole words with a regular expression (rather than
// walking code units) is what keeps surrogate pairs intact.
const WORD = /[\p{L}\p{N}\p{M}]+(?:['’-][\p{L}\p{N}\p{M}]+)*/gu;

export function wordAt(text: string, offset: number): TextSpan | null {
  let reach = offset;

  while (reach > 0 && /[^\s\p{L}\p{N}\p{M}]/u.test(text[reach - 1])) reach--;

  WORD.lastIndex = 0;

  for (let match = WORD.exec(text); match; match = WORD.exec(text)) {
    const start = match.index;
    const end = start + match[0].length;

    if (start > offset) return null;

    if (offset <= end || reach === end) return { start, end };
  }

  return null;
}

const TERMINATOR = /[.!?…]+["'”’)\]]*/gu;
const OPENER = /^["'“‘([]*[\p{Lu}\p{N}]/u;

const ABBREVIATIONS = new Set([
  'mr', 'mrs', 'ms', 'dr', 'prof', 'sr', 'jr', 'st', 'vs', 'no', 'inc', 'ltd', 'co', 'fig', 'gen', 'gov', 'sen', 'rep', 'mt',
]);

function endsSentence(text: string, terminatorStart: number, terminator: string): boolean {
  if (terminator[0] !== '.' || terminator.replace(/["'”’)\]]+$/u, '') !== '.') return true;
  const before = /([\p{L}\p{N}.]+)$/u.exec(text.slice(0, terminatorStart));

  if (!before) return true;
  const word = before[1];

  if (/^\p{Lu}$/u.test(word)) return false;

  if (/\./.test(word)) return false;

  return !ABBREVIATIONS.has(word.toLowerCase());
}

export function sentences(text: string): TextSpan[] {
  const ranges: TextSpan[] = [];
  let start = text.search(/\S/);

  if (start < 0) return ranges;

  TERMINATOR.lastIndex = start;

  for (let match = TERMINATOR.exec(text); match; match = TERMINATOR.exec(text)) {
    const end = match.index + match[0].length;
    const rest = text.slice(end);
    const gap = /^\s+/.exec(rest);

    if (!gap) {
      if (rest === '') break;
      continue;
    }

    const next = rest.slice(gap[0].length);

    if (next === '') break;

    if (!OPENER.test(next)) continue;

    if (!endsSentence(text, match.index, match[0])) continue;
    ranges.push({ start, end });
    start = end + gap[0].length;
    TERMINATOR.lastIndex = start;
  }

  ranges.push({ start, end: text.trimEnd().length });

  return ranges;
}

export function sentenceAt(text: string, offset: number): TextSpan | null {
  let found: TextSpan | null = null;

  for (const range of sentences(text)) {
    if (range.start > offset) break;
    found = range;
  }

  return found ?? sentences(text)[0] ?? null;
}

export function scopeOfSelection(text: string, start: number, end: number): Scope {
  const selected = text.slice(start, end);
  const lead = selected.length - selected.trimStart().length;
  const s = start + lead;
  const e = s + selected.trim().length;

  if (e <= s) return 'word';

  const all = sentences(text);

  if (all.length === 0) return 'word';
  const first = all[0];
  const last = all[all.length - 1];

  if (s === first.start && e === last.end) return all.length > 1 ? 'paragraph' : 'sentence';
  const startsOne = all.some((r) => r.start === s);
  const endsOne = all.some((r) => r.end === e);

  return startsOne && endsOne ? 'sentence' : 'word';
}

const VOWEL_NAMED_LETTERS = new Set('AEFHILMNORSX');

const SILENT_H = /^(hour|honest|honou?r|heir)/;

const CONSONANT_SOUND = /^(uni(?![nmd])|us[aeiu]|ut[eio]|ur[aeio]|ubi|uk|eu|ewe|one\b|once\b)/;

export function articleFor(phrase: string): 'a' | 'an' {
  const first = /[\p{L}\p{N}][\p{L}\p{N}'’-]*/u.exec(phrase)?.[0];

  if (!first) return 'a';

  if (/^\d/.test(first)) {
    return /^(8|11(?!\d)|18(?!\d))/.test(first) ? 'an' : 'a';
  }

  const letters = /^\p{L}+/u.exec(first)?.[0] ?? '';

  if (letters.length <= 5 && letters === letters.toUpperCase() && letters !== letters.toLowerCase() && (letters.length > 1 || first.length === 1)) {
    return VOWEL_NAMED_LETTERS.has(letters[0]) ? 'an' : 'a';
  }

  const lower = first.toLowerCase();

  if (SILENT_H.test(lower)) return 'an';

  if (CONSONANT_SOUND.test(lower)) return 'a';

  return /^[aeiou]/.test(lower) ? 'an' : 'a';
}

export function fixArticle(before: string, variant: string): string {
  const match = /(^|[^\p{L}\p{N}'’])(an?|An?|AN)( )$/u.exec(before);

  if (!match) return before;
  const current = match[2];
  let wanted: string = articleFor(variant);

  if (current === 'AN') wanted = wanted.toUpperCase();
  else if (current[0] === 'A') wanted = wanted[0].toUpperCase() + wanted.slice(1);

  if (wanted === current) return before;

  return before.slice(0, before.length - current.length - 1) + wanted + ' ';
}
