// Bold and italic in a line of Markdown: `**bold**`, `*italic*`, and `\*` for an asterisk.
// Only `*` is read and written, never `_`. Reading follows CommonMark's rules for `*`, so
// another Markdown tool reads a saved file the same way.

import type { Marks, Run } from '../types/doc.ts';

/** Bold and italic: the only marks a line of Markdown carries. */
type Emphasis = Pick<Marks, 'bold' | 'italic'>;

/** A piece of a line being read: plain text, or a run of asterisks that may open or close. */
type EmphasisNode =
  | { text: string; size?: undefined; count?: undefined; style: Emphasis }
  | { text?: undefined; count: number; size: number; canOpen: boolean; canClose: boolean; style: Emphasis };

const SPACE = /\s/u;
const PUNCTUATION = /[\p{P}\p{S}]/u;

/** The text as it reads: what is bold or italic, except for spaces, which look the same. */
export function readingOf(runs: readonly Run[]): string {
  return runs.map((run) => run.text.replace(/\S/gu, (ch) => ch + (run.bold ? '\u0001' : '') + (run.italic ? '\u0002' : ''))).join('');
}

function merge(runs: readonly Run[]): Run[] {
  const merged: Run[] = [];

  for (const run of runs) {
    if (!run.text) continue;
    const last = merged[merged.length - 1];

    if (last && Boolean(last.bold) === Boolean(run.bold) && Boolean(last.italic) === Boolean(run.italic)) last.text += run.text;
    else {
      const made: Run = { text: run.text };

      if (run.bold) made.bold = true;

      if (run.italic) made.italic = true;
      merged.push(made);
    }
  }

  return merged;
}

/**
 * A line of Markdown read into runs of text: `[{ text, bold?, italic? }]`. Asterisks that do
 * not pair up stay as text.
 */
export function readEmphasis(line: string): Run[] {
  if (!line.includes('*')) return line ? [{ text: line }] : []; // most lines: nothing to read
  const nodes: EmphasisNode[] = [];
  let text = '';

  const flush = () => {
    if (text) nodes.push({ text, style: {} });
    text = '';
  };

  for (let i = 0; i < line.length; ) {
    if (line[i] === '\\' && line[i + 1] === '*') {
      text += '*';
      i += 2;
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

// The line with markers around each bold or italic stretch. A stretch's spaces at either edge
// go outside its markers, and italic is split where bold starts or ends, so that the
// markers nest. `escape` gives what to write for the character at an index.
function emit(text: string, flags: readonly Emphasis[], escape: (index: number) => string): string {
  const stretches = (flag: 'bold' | 'italic', part: (index: number) => number = () => 0): Array<[number, number]> => {
    const found: Array<[number, number]> = [];

    for (let i = 0; i < text.length; ) {
      if (!flags[i][flag]) {
        i += 1;
        continue;
      }

      let j = i;

      while (j < text.length && flags[j][flag] && part(j) === part(i)) j += 1;
      let start = i;
      let end = j;

      while (start < end && SPACE.test(text[start])) start += 1;

      while (end > start && SPACE.test(text[end - 1])) end -= 1;

      if (start < end) found.push([start, end]);
      i = j;
    }

    return found;
  };

  const bold = stretches('bold');
  const italic = stretches('italic', (i) => bold.findIndex(([start, end]) => i >= start && i < end));

  const opens = Array.from({ length: text.length + 1 }, () => '');
  const closes = Array.from({ length: text.length + 1 }, () => '');

  for (const [start, end] of bold) {
    opens[start] += '**';
    closes[end] = `${closes[end]}**`;
  }

  for (const [start, end] of italic) {
    opens[start] += '*';
    closes[end] = `*${closes[end]}`;
  }

  let line = '';

  for (let i = 0; i <= text.length; i++) line += closes[i] + opens[i] + (i < text.length ? escape(i) : '');

  return line;
}

/** Runs of text written as a line of Markdown that reads back as the same text. */
export function writeEmphasis(runs: readonly Run[]): string {
  // Most lines: no bold, no italic, no asterisk, so nothing to mark or escape.
  if (!runs.some((run) => run.bold || run.italic || run.text.includes('*'))) return runs.map((run) => run.text).join('');
  const merged = merge(runs);
  const text = merged.map((run) => run.text).join('');
  // One entry for each code unit of the text, as the text is indexed.
  const perUnit: Emphasis[] = [];
  merged.forEach((run) => {
    for (let i = 0; i < run.text.length; i++) perUnit.push({ bold: run.bold, italic: run.italic });
  });
  const raw = emit(text, perUnit, (i) => text[i]);

  if (readingOf(readEmphasis(raw)) === readingOf(merged)) return raw;

  // Some asterisk in the text was read as a marker. `\*` always reads as an asterisk. (A
  // backslash just before a closing marker still breaks the line; then the file keeps a record.)
  return emit(text, perUnit, (i) => (text[i] === '*' ? '\\*' : text[i]));
}
