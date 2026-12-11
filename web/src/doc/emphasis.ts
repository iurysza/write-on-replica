// Bold, italic and inline code in a line of Markdown: `**bold**`, `*italic*`, `` `code` ``,
// and `\*` / `\`` for literal markers. Only `*` is read and written for emphasis, never `_`.
// Reading follows CommonMark's rules for code spans and `*`, so another Markdown tool reads
// a saved file the same way.

import type { Marks, Run } from '../types/doc.ts';

/** Bold, italic and inline code: the inline marks a line of Markdown carries. */
type Emphasis = Pick<Marks, 'bold' | 'italic' | 'code'>;

/** A piece of a line being read: plain/code text, or a run of asterisks that may open or close. */
type EmphasisNode =
  | { text: string; size?: undefined; count?: undefined; style: Emphasis }
  | { text?: undefined; count: number; size: number; canOpen: boolean; canClose: boolean; style: Emphasis };

/** One unit emitted by `writeEmphasis`: either a single plain character or a formatted code span. */
interface EmitUnit {
  raw: string;
  isCode: boolean;
  bold?: boolean;
  italic?: boolean;
}

const SPACE = /\s/u;
const PUNCTUATION = /[\p{P}\p{S}]/u;

/** The text as it reads: what is bold, italic or inline code (spaces only matter inside code). */
export function readingOf(runs: readonly Run[]): string {
  return runs
    .map((run) => {
      let out = '';

      for (const ch of run.text) {
        const em = /\S/u.test(ch) ? (run.bold ? '\u0001' : '') + (run.italic ? '\u0002' : '') : '';
        out += ch + em + (run.code ? '\u0003' : '');
      }

      return out;
    })
    .join('');
}

function merge(runs: readonly Run[]): Run[] {
  const merged: Run[] = [];

  for (const run of runs) {
    if (!run.text) continue;
    const last = merged[merged.length - 1];

    if (
      last &&
      Boolean(last.bold) === Boolean(run.bold) &&
      Boolean(last.italic) === Boolean(run.italic) &&
      Boolean(last.code) === Boolean(run.code)
    ) {
      last.text += run.text;
    } else {
      const made: Run = { text: run.text };

      if (run.bold) made.bold = true;

      if (run.italic) made.italic = true;

      if (run.code) made.code = true;
      merged.push(made);
    }
  }

  return merged;
}

/** Finds the closing backtick run of exact length `tickLen`, starting at `from`, or -1. */
function findClosingTicks(line: string, from: number, tickLen: number): number {
  for (let i = from; i < line.length; ) {
    if (line[i] !== '`') {
      i += 1;
      continue;
    }

    let j = i;

    while (line[j] === '`') j += 1;

    if (j - i === tickLen) return i;
    i = j;
  }

  return -1;
}

/** Formats inline code text with a matching backtick fence per CommonMark 6.1. */
function formatCodeSpan(text: string): string {
  let longest = 0;
  let current = 0;

  for (let i = 0; i < text.length; i++) {
    if (text[i] === '`') {
      current += 1;

      if (current > longest) longest = current;
    } else {
      current = 0;
    }
  }

  const fence = '`'.repeat(longest + 1);
  const edgeTick = text.startsWith('`') || text.endsWith('`');
  const paddedSpaces = text.length >= 2 && text.startsWith(' ') && text.endsWith(' ') && /[^ ]/.test(text);

  return edgeTick || paddedSpaces ? `${fence} ${text} ${fence}` : `${fence}${text}${fence}`;
}

/**
 * A line of Markdown read into runs of text: `[{ text, bold?, italic?, code? }]`.
 * Asterisks and backticks that do not pair up stay as text.
 */
export function readEmphasis(line: string): Run[] {
  if (!line.includes('*') && !line.includes('`') && !line.includes('\\')) return line ? [{ text: line }] : [];
  const nodes: EmphasisNode[] = [];
  let text = '';

  const flush = () => {
    if (text) nodes.push({ text, style: {} });
    text = '';
  };

  for (let i = 0; i < line.length; ) {
    if (line[i] === '\\' && (line[i + 1] === '*' || line[i + 1] === '`')) {
      text += line[i + 1];
      i += 2;
      continue;
    }

    if (line[i] === '`') {
      let tickEnd = i;

      while (line[tickEnd] === '`') tickEnd += 1;
      const tickLen = tickEnd - i;
      const closeStart = findClosingTicks(line, tickEnd, tickLen);

      if (closeStart >= 0) {
        flush();
        let raw = line.slice(tickEnd, closeStart);

        if (raw.length >= 2 && raw[0] === ' ' && raw[raw.length - 1] === ' ' && /[^ ]/.test(raw)) {
          raw = raw.slice(1, -1);
        }

        nodes.push({ text: raw, style: { code: true } });
        i = closeStart + tickLen;
        continue;
      }

      text += line.slice(i, tickEnd);
      i = tickEnd;
      continue;
    }

    if (line[i] !== '*') {
      text += line[i];
      i += 1;
      continue;
    }

    let j = i;

    while (line[j] === '*') j += 1;
    flush();
    const before = i > 0 ? line[i - 1] : ' ';
    const after = j < line.length ? line[j] : ' ';
    const left = !SPACE.test(after) && (!PUNCTUATION.test(after) || SPACE.test(before) || PUNCTUATION.test(before));
    const right = !SPACE.test(before) && (!PUNCTUATION.test(before) || SPACE.test(after) || PUNCTUATION.test(after));
    nodes.push({ count: j - i, size: j - i, canOpen: left, canClose: right, style: {} });
    i = j;
  }

  flush();

  // Each closer, left to right, takes the nearest opener that it can pair with.
  for (let c = 0; c < nodes.length; c++) {
    const closer = nodes[c];

    if (!closer.size || !closer.canClose) continue;

    while (closer.count > 0) {
      let found = -1;

      for (let o = c - 1; o >= 0; o--) {
        const opener = nodes[o];

        if (!opener.size || !opener.canOpen || opener.count === 0) continue;
        // CommonMark's "rule of three", for runs that can both open and close.
        const both = opener.canClose || closer.canOpen;

        if (both && (opener.size + closer.size) % 3 === 0 && !(opener.size % 3 === 0 && closer.size % 3 === 0)) continue;
        found = o;
        break;
      }

      if (found < 0) break;
      const opener = nodes[found];

      if (!opener.size) break;
      const use = opener.count >= 2 && closer.count >= 2 ? 2 : 1;

      for (let k = found + 1; k < c; k++) {
        const inner = nodes[k];
        inner.style[use === 2 ? 'bold' : 'italic'] = true;

        if (inner.size) inner.canOpen = inner.canClose = false; // left inside: now text
      }

      opener.count -= use;
      closer.count -= use;
    }
  }

  return merge(nodes.map((node) => ({ text: node.size ? '*'.repeat(node.count ?? 0) : (node.text ?? ''), ...node.style })));
}

// The line with markers around each bold or italic stretch, keeping code spans as atomic
// units so emphasis markers always wrap outside backticks. A stretch's spaces at either edge
// go outside its markers, and italic is split where bold starts or ends so markers nest.
function emit(units: readonly EmitUnit[], escape: (unit: EmitUnit) => string): string {
  const isSpace = (unit: EmitUnit): boolean => !unit.isCode && SPACE.test(unit.raw);

  const stretches = (flag: 'bold' | 'italic', part: (index: number) => number = () => 0): Array<[number, number]> => {
    const found: Array<[number, number]> = [];

    for (let i = 0; i < units.length; ) {
      if (!units[i][flag]) {
        i += 1;
        continue;
      }

      let j = i;

      while (j < units.length && units[j][flag] && part(j) === part(i)) j += 1;
      let start = i;
      let end = j;

      while (start < end && isSpace(units[start])) start += 1;

      while (end > start && isSpace(units[end - 1])) end -= 1;

      if (start < end) found.push([start, end]);
      i = j;
    }

    return found;
  };

  const bold = stretches('bold');
  const italic = stretches('italic', (i) => bold.findIndex(([start, end]) => i >= start && i < end));

  const opens = Array.from({ length: units.length + 1 }, () => '');
  const closes = Array.from({ length: units.length + 1 }, () => '');

  for (const [start, end] of bold) {
    opens[start] += '**';
    closes[end] = `${closes[end]}**`;
  }

  for (const [start, end] of italic) {
    opens[start] += '*';
    closes[end] = `*${closes[end]}`;
  }

  let line = '';

  for (let i = 0; i <= units.length; i++) line += closes[i] + opens[i] + (i < units.length ? escape(units[i]) : '');

  return line;
}

/** Runs of text written as a line of Markdown that reads back as the same text. */
export function writeEmphasis(runs: readonly Run[]): string {
  // Most lines: no bold, italic, code, asterisk or backtick, so nothing to mark or escape.
  if (!runs.some((run) => run.bold || run.italic || run.code || run.text.includes('*') || run.text.includes('`'))) {
    return runs.map((run) => run.text).join('');
  }

  const merged = merge(runs);
  const units: EmitUnit[] = [];

  for (const run of merged) {
    if (run.code) {
      units.push({ raw: formatCodeSpan(run.text), isCode: true, bold: run.bold, italic: run.italic });
    } else {
      for (let i = 0; i < run.text.length; i++) {
        units.push({ raw: run.text[i], isCode: false, bold: run.bold, italic: run.italic });
      }
    }
  }

  const wanted = readingOf(merged);
  const raw = emit(units, (u) => u.raw);

  if (readingOf(readEmphasis(raw)) === wanted) return raw;

  const escTicks = emit(units, (u) => (!u.isCode && u.raw === '`' ? '\\`' : u.raw));

  if (readingOf(readEmphasis(escTicks)) === wanted) return escTicks;

  const escStars = emit(units, (u) => (!u.isCode && u.raw === '*' ? '\\*' : u.raw));

  if (readingOf(readEmphasis(escStars)) === wanted) return escStars;

  return emit(units, (u) => (!u.isCode && (u.raw === '*' || u.raw === '`') ? `\\${u.raw}` : u.raw));
}
