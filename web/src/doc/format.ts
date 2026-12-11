// The document on disk, and the conversions around it. No DOM here: the editor hands over
// html in the file's own shape and gets the same shape back.
//
// A saved file is Markdown that any tool can read, followed by two HTML comments:
//
//   # Heading
//
//   One paragraph per line.
//
//   <!-- overflow -->
//
//   Overflow text.
//
//   <!-- write_on {"version":1,"html":"<p># …</p>","groups":{…}} -->
//
// `html` is the editor's own record: one <p> per block, <p><br></p> for a blank line,
// headings as "<p># …</p>", inline groups as <span data-vid="id">, paragraph groups as
// <p data-vid="id">, ghost runs as <span data-ghost>, bold as <strong> and italic as <em>.
//
// In memory a document is a DocState: { html, groups, overflow, reviews? }.

import { readGroup, tidyGroup } from './model.ts';
import { clearGroup } from './blocks.ts';
import { isId } from './ids.ts';
import { readEmphasis, writeEmphasis, readingOf } from './emphasis.ts';
import { tidyReviews, remapReviews } from './review.ts';
import type { Block, DocState, Groups, Marks, ReviewItem, RichBlockKind, Run, VariantGroup } from '../types/doc.ts';
import type { Incoming, JsonObject, JsonValue } from '../types/json.ts';
import { isJsonObject, isString, parseJson } from '../types/json.ts';

/** One part of the file, or one line of it: `kind` is 'text', or 'mark' and 'meta' for the comments. */
export interface FilePart {
  kind: 'text' | 'mark' | 'meta';
  text: string;
}

/** How a block is turned into a line of text. */
export interface LineOptions {
  withoutGhost?: boolean;
  headingMarker?: boolean;
  /** Writes bold and italic with `*`, as the file does. */
  markdown?: boolean;
}

/** The record in a file's last comment, as far as `splitMeta` checks it. The rest is checked where it is used. */
interface FileMeta {
  html: string;
  groups: Incoming;
  reviews: Incoming;
}

/** A file split at its last comment: the text before it, and the record if it could be read. */
interface MetaSplit {
  rest: string;
  meta: FileMeta | null;
  damaged: boolean;
}

/** A file's text split at the overflow marker. */
interface OverflowSplit {
  body: string;
  overflow: string | null;
}

/** The groups that stand after a read, and how many were dropped. */
interface KeptGroups {
  kept: Groups;
  dropped: number;
}

/** A file read back: the document, and what could not be read of it. */
export interface ParsedFile {
  state: DocState;
  note: string | null;
}

/** The parts of a document every way of writing it shares. */
interface FileLayout {
  blocks: Block[];
  groups: Groups;
  reviews: ReviewItem[];
  body: string;
  overflow: string;
  plain: boolean;
}

/** The record written into a file's last comment. */
interface MetaRecord {
  version: number;
  html: string;
  groups: Groups;
  reviews?: ReviewItem[];
}

/** An element's attributes, by lowercased name. */
type Attributes = Map<string, string>;

/** An open <span>: the group it marks, and whether it is a ghost span. */
interface OpenSpan {
  vid: string | undefined;
  ghost: boolean;
}

/** Consecutive runs of one group, or a run that stands alone. */
interface Unit {
  vid: string | undefined;
  runs: Run[];
}

const OVERFLOW_MARK = '<!-- overflow -->';
const META_OPEN = '<!-- write_on ';
const META_CLOSE = ' -->';

// --- html <-> blocks --------------------------------------------------------------------
//
// A block is { kind: 'p' | 'h' | 'code' | 'quote' | 'ul' | 'ol' | 'blank', level?, vid?, runs: [{ text, vid?, ghost?, bold?, italic?, code? }] }.
// Runs are flat; nesting of ghost and group spans is rebuilt when writing.

const ENTITIES = new Map<string, string>(Object.entries({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }));

function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole: string, name: string) => {
    if (name[0] === '#') {
      const code = name[1].toLowerCase() === 'x' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);

      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    }

    return ENTITIES.get(name.toLowerCase()) ?? whole;
  });
}

// An id is checked where it is read, so there is nothing in one to escape. It is escaped
// all the same: what is written into the page's markup must not depend on that.
function escapeAttribute(value: string): string {
  return String(value).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function escapeText(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/ /g, '&nbsp;');
}

function attributes(source: string): Attributes {
  const found: Attributes = new Map();
  const re = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;

  for (let m = re.exec(source); m; m = re.exec(source)) found.set(m[1].toLowerCase(), decodeEntities(m[2] ?? m[3] ?? m[4] ?? ''));

  return found;
}

function sameMarks(a: Marks, b: Marks): boolean {
  return a.vid === b.vid && (['ghost', 'bold', 'italic', 'code'] as const).every((flag) => Boolean(a[flag]) === Boolean(b[flag]));
}

function makeRun(
  text: string,
  vid: string | undefined,
  ghost: boolean,
  style: { bold?: boolean; italic?: boolean; code?: boolean } = {},
): Run {
  const run: Run = { text };

  if (vid) run.vid = vid;

  if (ghost) run.ghost = true;

  if (style.bold) run.bold = true;

  if (style.italic) run.italic = true;

  if (style.code) run.code = true;

  return run;
}

type ParsedBlockKind = 'auto' | 'plain' | 'h' | RichBlockKind;

function finishBlock(blockKind: ParsedBlockKind, blockLevel: number | undefined, vid: string | undefined, runs: Run[]): Block {
  const merged: Run[] = [];

  for (const run of runs) {
    if (!run.text) continue;
    const last = merged[merged.length - 1];

    if (last && sameMarks(last, run)) last.text += run.text;
    else merged.push({ ...run });
  }

  let block: Block;

  if (blockKind === 'code' || blockKind === 'quote' || blockKind === 'ul' || blockKind === 'ol') {
    block = { kind: blockKind, runs: merged };
  } else if (blockKind === 'h' && blockLevel && blockLevel >= 1 && blockLevel <= 6) {
    block = { kind: 'h', level: blockLevel, runs: merged };
  } else if (merged.length === 0) {
    return { kind: 'blank', runs: [] };
  } else if (blockKind === 'plain') {
    block = { kind: 'p', runs: merged };
  } else {
    const text = merged.map((r) => r.text).join('');
    const marker = /^(#{1,6}) /.exec(text);

    if (marker && merged[0].text.length >= marker[0].length) {
      merged[0].text = merged[0].text.slice(marker[0].length);

      if (!merged[0].text) merged.shift();
      block = { kind: 'h', level: marker[1].length, runs: merged };
    } else {
      block = { kind: 'p', runs: merged };
    }
  }

  if (vid && block.runs.length) block.vid = vid;

  return block;
}

/**
 * Reads html in the file's shape. Unknown tags are dropped and their text kept, and so is
 * a mark whose id is not an id (see ids.js): its text is read as plain text. If `unread`
 * is given, `unread.ids` collects the ids that were not taken.
 */
export function htmlToBlocks(html: string, unread: { ids: Set<string> } | null = null): Block[] {
  const blocks: Block[] = [];
  let open = false;
  let blockKind: ParsedBlockKind = 'auto';
  let blockLevel: number | undefined;
  let blockVid: string | undefined;
  let runs: Run[] = [];
  let spans: OpenSpan[] = [];
  let bold = 0; // how many <strong> or <b> are open
  let italic = 0; // and <em> or <i>
  let code = 0; // and <code>

  const idOf = (attrs: Attributes): string | undefined => {
    const value = attrs.get('data-vid');

    if (!value) return undefined;

    if (isId(value)) return value;
    unread?.ids.add(value);

    return undefined;
  };

  const close = () => {
    blocks.push(finishBlock(blockKind, blockLevel, blockVid, runs));
    open = false;
    blockKind = 'auto';
    blockLevel = undefined;
    blockVid = undefined;
    runs = [];
    spans = [];
    bold = 0;
    italic = 0;
    code = 0;
  };

  const token = /<(\/?)([a-zA-Z][a-zA-Z0-9]*)([^>]*)>|([^<]+)|(<)/g;

  for (let m = token.exec(html); m; m = token.exec(html)) {
    const [, closing, rawTag, rawAttrs, text, strayBracket] = m;

    if (text !== undefined || strayBracket !== undefined) {
      const value = decodeEntities(text ?? '<');

      if (!open) {
        if (!value.trim()) continue; // whitespace between blocks
        open = true;
      }

      const vid = [...spans].reverse().find((s) => s.vid)?.vid;
      const ghost = spans.some((s) => s.ghost);
      runs.push(makeRun(value.replace(/[\r\n]+/g, ' '), vid, ghost, { bold: bold > 0, italic: italic > 0, code: code > 0 }));
      continue;
    }

    const tag = rawTag.toLowerCase();

    if (tag === 'p' || tag === 'div' || /^h[1-6]$/.test(tag)) {
      if (open) close();

      if (!closing) {
        open = true;
        const attrs = attributes(rawAttrs);
        blockVid = idOf(attrs);
        const list = attrs.get('data-list');
        const hAttr = Number(attrs.get('data-h'));

        if (attrs.has('data-code')) blockKind = 'code';
        else if (attrs.has('data-quote')) blockKind = 'quote';
        else if (list === 'ul' || list === 'ol') blockKind = list;
        else if (hAttr >= 1 && hAttr <= 6) {
          blockKind = 'h';
          blockLevel = hAttr;
        } else if (/^h[1-6]$/.test(tag)) {
          blockKind = 'h';
          blockLevel = Number(tag[1]);
        } else if (attrs.has('data-plain')) blockKind = 'plain';
        else blockKind = 'auto';
      }
    } else if (tag === 'span') {
      if (closing) spans.pop();
      else {
        const attrs = attributes(rawAttrs);
        spans.push({ vid: idOf(attrs), ghost: attrs.has('data-ghost') });
        open = true;
      }
    } else if (tag === 'strong' || tag === 'b') {
      bold = Math.max(0, bold + (closing ? -1 : 1));
    } else if (tag === 'em' || tag === 'i') {
      italic = Math.max(0, italic + (closing ? -1 : 1));
    } else if (tag === 'code') {
      code = Math.max(0, code + (closing ? -1 : 1));
    }
    // <br> marks a blank block and carries no text; every other tag is ignored.
  }

  if (open) close();

  return blocks;
}

/** A run's text, in <strong>, <em> and <code> as it is bold, italic and inline code. */
function styledText(run: Run): string {
  let html = escapeText(run.text);

  if (run.code) html = `<code>${html}</code>`;

  if (run.italic) html = `<em>${html}</em>`;

  if (run.bold) html = `<strong>${html}</strong>`;

  return html;
}

/** The inline html for a block's runs, with ghost and group spans nested canonically. */
export function runsToHtml(runs: readonly Run[]): string {
  // Consecutive runs of one group form a unit; other runs stand alone.
  const units: Unit[] = [];

  for (const run of runs) {
    const last = units[units.length - 1];

    if (run.vid && last?.vid === run.vid) last.runs.push(run);
    else units.push({ vid: run.vid, runs: [run] });
  }

  const outerGhost = (unit: Unit): boolean => unit.runs.every((r) => r.ghost);

  let html = '';
  let inGhost = false;

  for (const unit of units) {
    const ghost = outerGhost(unit);

    if (ghost !== inGhost) {
      html += ghost ? '<span data-ghost>' : '</span>';
      inGhost = ghost;
    }

    if (!unit.vid) {
      html += styledText(unit.runs[0]);
    } else {
      html += `<span data-vid="${escapeAttribute(unit.vid)}">`;

      for (const run of unit.runs) {
        html += run.ghost && !ghost ? `<span data-ghost>${styledText(run)}</span>` : styledText(run);
      }

      html += '</span>';
    }
  }

  if (inGhost) html += '</span>';

  return html;
}

function blockToHtml(block: Block): string {
  const attr = block.vid ? ` data-vid="${escapeAttribute(block.vid)}"` : '';

  if (block.kind === 'blank') return `<p${attr}><br></p>`;

  if (block.kind === 'h') {
    // A heading always has its level.
    return `<p${attr}>${'#'.repeat(block.level!)} ${runsToHtml(block.runs)}</p>`;
  }

  if (block.kind === 'code') {
    return `<p data-code${attr}>${block.runs.length ? runsToHtml(block.runs) : '<br>'}</p>`;
  }

  if (block.kind === 'quote') {
    return `<p data-quote${attr}>${block.runs.length ? runsToHtml(block.runs) : '<br>'}</p>`;
  }

  if (block.kind === 'ul' || block.kind === 'ol') {
    return `<p data-list="${block.kind}"${attr}>${block.runs.length ? runsToHtml(block.runs) : '<br>'}</p>`;
  }

  const plainAttr = /^#{1,6} /.test(block.runs.map((r) => r.text).join('')) ? ' data-plain' : '';

  return `<p${plainAttr}${attr}>${runsToHtml(block.runs)}</p>`;
}

export function blocksToHtml(blocks: readonly Block[]): string {
  return blocks.map(blockToHtml).join('');
}

// --- markdown <-> blocks ----------------------------------------------------------------

// Where ghosted words opened a sentence: the start of the block, or after a stop.
const OPENS = /(^|[.!?…]["'”’)\]]*)$/;

/** `text` with its first word given a capital, if it is a word of small letters only. */
const capitalized = (text: string): string =>
  text.replace(/^(\s*["'“‘([]*)(\p{Ll})(\p{L}*)/u, (all: string, lead: string, first: string, rest: string) => (/\p{Lu}/u.test(rest) ? all : lead + first.toUpperCase() + rest));

/**
 * The block's runs as they read, with ghosted runs taken out when `withoutGhost` is set and
 * the gaps they leave closed. Each run keeps its marks.
 */
function blockPieces(block: Block, { withoutGhost = false }: LineOptions = {}): Run[] {
  if (!withoutGhost) return block.runs;
  const pieces: Run[] = [];

  const trimEnd = () => {
    while (pieces.length) {
      const last = pieces[pieces.length - 1];
      const kept = last.text.trimEnd();

      if (kept) {
        pieces[pieces.length - 1] = { ...last, text: kept };

        return;
      }

      pieces.pop();
    }
  };

  let text = '';
  let dropped = false;
  let spaced = false; // whether what was dropped had a space at either end of it
  let opened = false; // whether ghosted words opened the block

  for (const run of block.runs) {
    if (run.ghost) {
      if (text === '') opened = true;
      dropped = true;
      spaced = spaced || /^\s|\s$/.test(run.text);
      continue;
    }

    let next = run.text;

    if (dropped) {
      // A sentence that ghosted words opened reads with a capital. The page keeps its letter,
      // so revived words read as they did.
      if (OPENS.test(text.trimEnd())) next = capitalized(next);

      // Close the gap the ghosted run leaves behind: one space where there were two, none
      // before a stop or a comma, and one where the only space went with the ghosted words.
      if (/\s$/.test(text) && /^\s/.test(next)) next = next.trimStart();

      if (/^[,.;:!?]/.test(next)) {
        text = text.trimEnd();
        trimEnd();
      } else if (spaced && text !== '' && !/\s$/.test(text) && !/^\s/.test(next)) {
        text += ' ';
        pieces.push({ text: ' ' });
      }

      dropped = false;
      spaced = false;
    }

    text += next;
    pieces.push({ ...run, text: next });
  }

  trimEnd();

  // What the person put at the start of a line, a tab or spaces, stays. Only the gap that
  // ghosted words left there is closed.
  if (!opened) return pieces;

  while (pieces.length && !pieces[0].text.trimStart()) pieces.shift();

  if (pieces.length) pieces[0] = { ...pieces[0], text: pieces[0].text.trimStart() };

  return pieces;
}

function blockText(block: Block, options: LineOptions = {}): string {
  return blockPieces(block, options)
    .map((piece) => piece.text)
    .join('');
}

/** Escapes block-level Markdown prefixes on plain paragraphs so literal syntax stays plain on reopen. */
function escapeBlockStart(text: string): string {
  if (/^#{1,6} /.test(text)) return `\\${text}`;

  if (/^>(?: |$)/.test(text)) return `\\${text}`;

  if (/^[-*+] /.test(text)) return `\\${text}`;

  if (/^\d+\. /.test(text)) return text.replace(/^(\d+)\. /, '$1\\. ');

  if (/^`{3,}/.test(text)) return `\\${text}`;

  return text;
}

/** Reverses block-start escapes (leaving `\*` and `\`` for `readEmphasis`). */
function unescapeBlockStart(line: string): string {
  if (/^\\(#{1,6} |>(?: |$)|[-+] )/.test(line)) return line.slice(1);

  if (/^\d+\\\. /.test(line)) return line.replace(/^(\d+)\\\. /, '$1. ');

  return line;
}

/** Chooses a backtick fence longer than any backtick run inside `lines`, at least 3. */
function codeFenceFor(lines: readonly string[]): string {
  let longest = 2;

  for (const line of lines) {
    let run = 0;

    for (let i = 0; i < line.length; i++) {
      if (line[i] === '`') {
        run += 1;

        if (run > longest) longest = run;
      } else {
        run = 0;
      }
    }
  }

  return '`'.repeat(longest + 1);
}

interface SerializeBlockOptions extends LineOptions {
  /** Drops blocks that become empty (used by plainText) and collapses consecutive blank lines. */
  dropEmpty?: boolean;
}

function serializeBlocks(blocks: readonly Block[], options: SerializeBlockOptions = {}): string[] {
  const { withoutGhost = false, headingMarker = true, markdown = false, dropEmpty = false } = options;
  const lines: string[] = [];
  let olCounter = 0;
  let codeRun: string[] = [];

  const flushCode = () => {
    if (codeRun.length === 0) return;

    if (dropEmpty && codeRun.every((line) => line === '')) {
      codeRun = [];

      return;
    }

    if (markdown) {
      const fence = codeFenceFor(codeRun);
      lines.push(fence, ...codeRun, fence);
    } else {
      lines.push(...codeRun);
    }

    codeRun = [];
  };

  for (const block of blocks) {
    if (block.kind === 'code') {
      olCounter = 0;
      const raw = blockText(block, { withoutGhost });

      if (dropEmpty && block.runs.length > 0 && raw === '') continue;
      codeRun.push(raw);
      continue;
    }

    flushCode();

    if (block.kind !== 'ol') olCounter = 0;

    if (block.kind === 'blank') {
      if (dropEmpty && lines[lines.length - 1] === '') continue;
      lines.push('');
      continue;
    }

    const pieces = blockPieces(block, { withoutGhost });
    const raw = pieces.map((piece) => piece.text).join('');

    if (dropEmpty && raw === '') continue;
    const text = markdown ? writeEmphasis(pieces) : raw;

    if (block.kind === 'h') {
      const marker = headingMarker !== false ? `${'#'.repeat(block.level!)} ` : '';
      lines.push(marker + text);
    } else if (block.kind === 'quote') {
      lines.push((markdown ? '> ' : '') + text);
    } else if (block.kind === 'ul') {
      lines.push((markdown ? '- ' : '') + text);
    } else if (block.kind === 'ol') {
      olCounter += 1;
      lines.push((markdown ? `${olCounter}. ` : '') + text);
    } else {
      lines.push(markdown ? escapeBlockStart(text) : text);
    }
  }

  flushCode();

  return lines;
}

/**
 * Blocks serialized as Markdown, with nothing trimmed. `marks: false` gives the text as
 * 1.2.3 and earlier wrote it: no `*` or `` ` `` for inline marks, and no escapes.
 */
export function blocksToMarkdown(blocks: readonly Block[], options: { marks?: boolean } = {}): string {
  const { marks = true } = options;

  return serializeBlocks(blocks, { markdown: marks }).join('\n');
}

const toRuns = (text: string): Run[] => readEmphasis(text).map((run) => makeRun(run.text, undefined, false, run));

export function markdownToBlocks(markdown: string): Block[] {
  const lines = markdown.split('\n');
  const blocks: Block[] = [];
  let fenceLen = 0;
  let fenceLines = 0;

  for (const line of lines) {
    if (fenceLen > 0) {
      const close = /^(`{3,})\s*$/.exec(line);

      if (close && close[1].length >= fenceLen) {
        if (fenceLines === 0) blocks.push({ kind: 'code', runs: [] });
        fenceLen = 0;
        fenceLines = 0;
        continue;
      }

      blocks.push({ kind: 'code', runs: line ? [{ text: line }] : [] });
      fenceLines += 1;
      continue;
    }

    const openFence = /^(`{3,})[^`]*$/.exec(line);

    if (openFence) {
      fenceLen = openFence[1].length;
      fenceLines = 0;
      continue;
    }

    if (line === '') {
      blocks.push({ kind: 'blank', runs: [] });
      continue;
    }

    const heading = /^(#{1,6}) (.*)$/.exec(line);

    if (heading) {
      blocks.push({ kind: 'h', level: heading[1].length, runs: toRuns(heading[2]) });
      continue;
    }

    const quote = /^> ?(.*)$/.exec(line);

    if (quote) {
      blocks.push({ kind: 'quote', runs: toRuns(quote[1]) });
      continue;
    }

    const ul = /^[-*+] (.*)$/.exec(line);

    if (ul) {
      blocks.push({ kind: 'ul', runs: toRuns(ul[1]) });
      continue;
    }

    const ol = /^\d+\. (.*)$/.exec(line);

    if (ol) {
      blocks.push({ kind: 'ol', runs: toRuns(ol[1]) });
      continue;
    }

    blocks.push({ kind: 'p', runs: toRuns(unescapeBlockStart(line)) });
  }

  if (fenceLen > 0 && fenceLines === 0) blocks.push({ kind: 'code', runs: [] });

  return blocks;
}

/** Whether two lists of blocks read the same: kinds, text, and bold and italic. */
function sameReading(a: readonly Block[], b: readonly Block[]): boolean {
  const reading = (blocks: readonly Block[]): string => blocks.map((block) => `${block.kind}${block.level ?? ''}|${readingOf(block.runs)}`).join('\n');

  return reading(a) === reading(b);
}

function trimBlankEnd(text: string): string {
  return text.replace(/(?:\n[ \t]*)+$/, '');
}

function trimBlankLines(text: string): string {
  return trimBlankEnd(text.replace(/^(?:[ \t]*\n)+/, ''));
}

function trimBlankBlocks(blocks: Block[]): Block[] {
  let start = 0;
  let end = blocks.length;

  while (start < end && blocks[start].kind === 'blank') start++;

  while (end > start && blocks[end - 1].kind === 'blank') end--;

  return blocks.slice(start, end);
}

// --- writing ----------------------------------------------------------------------------

function groupsInDocumentOrder(blocks: readonly Block[], groups: Groups): Groups {
  const ordered: Groups = {};

  const take = (vid: string | undefined): void => {
    if (vid && groups[vid] && !(vid in ordered)) ordered[vid] = tidyGroup(groups[vid]);
  };

  for (const block of blocks) {
    take(block.vid);

    for (const run of block.runs) take(run.vid);
  }

  return ordered;
}

/**
 * Everything the ways of writing the file share: the visible text, and whether the editor
 * state needs recording at all. A document with no groups and no ghost runs whose blocks
 * can be read straight back from its Markdown is written as plain Markdown.
 */
function layout(
  state: DocState,
  { includeReviews = true }: { includeReviews?: boolean } = {},
): FileLayout {
  const all = state.groups ?? {};
  let blocks: Block[] = htmlToBlocks(state.html);

  // A group of one is the panel looking at a word, not something to keep (design spec 5.1).
  for (const [vid, group] of Object.entries(all)) {
    if (group?.variants?.length === 1) blocks = clearGroup(blocks, vid);
  }

  const groups = groupsInDocumentOrder(blocks, all);
  const reviews: ReviewItem[] = includeReviews ? tidyReviews(state.reviews) : [];
  const rawOverflow = (state.overflow ?? '').replace(/\r\n?/g, '\n');
  const overflow = rawOverflow.trim() ? trimBlankLines(rawOverflow) : '';
  const hasMarks = Object.keys(groups).length > 0 || reviews.length > 0 || blocks.some((b) => b.vid || b.runs.some((r) => r.ghost || r.vid));

  const exactBody = blocksToMarkdown(blocks);
  // Blank lines at the top are written as they stand, as in the author's files. Those at
  // the end would be lost among the blank lines that keep the parts of the file apart.
  const framedBody = trimBlankEnd(exactBody);

  // Rich blocks, inline marks, or Markdown syntax chars: verify Markdown reads back identically.
  const styled = blocks.some(
    (b) =>
      (b.kind !== 'p' && b.kind !== 'blank') ||
      b.runs.some((r) => r.bold || r.italic || r.code || /[*`\\]/.test(r.text)) ||
      /^(#{1,6} |>|[-*+] |\d+\. |`{3})/.test(blockText(b)),
  );

  const plain = !hasMarks && (overflow || styled ? sameReading(markdownToBlocks(overflow ? framedBody : exactBody), blocks) : true);
  // A plain file with no overflow keeps its lines exactly, blank edges included.
  const body = plain && !overflow ? exactBody : framedBody;

  return { blocks, groups, reviews, body, overflow, plain };
}

// Text inside the comment must not be able to end it.
function guardComment(json: string): string {
  return json.replace(/--(!?)>/g, '--$1\\u003e');
}

/**
 * The parts of the file in order: the text, then the overflow behind its marker, then the
 * recorded state. `kind` is 'text', or 'mark' and 'meta' for the two comments a Markdown
 * reader does not show. A blank line goes between one part and the next.
 */
function parts(state: DocState, pretty: boolean): FilePart[] {
  const { blocks, groups, reviews, body, overflow, plain } = layout(state, { includeReviews: !pretty });
  const list: FilePart[] = [{ kind: 'text', text: body }];

  if (overflow) list.push({ kind: 'mark', text: OVERFLOW_MARK }, { kind: 'text', text: overflow });

  if (plain) return list;

  if (!pretty) {
    const record: MetaRecord = { version: 1, html: blocksToHtml(blocks), groups };

    if (reviews.length > 0) record.reviews = reviews;
    const meta = guardComment(JSON.stringify(record));

    return [...list, { kind: 'meta', text: `${META_OPEN}${meta}${META_CLOSE}` }];
  }

  const html = blocks.map((block) => `    ${blockToHtml(block)}`).join('\n');

  const groupLines = JSON.stringify(groups, null, 2)
    .split('\n')
    .map((line, i) => (i === 0 ? line : `  ${line}`))
    .join('\n');

  const meta = `${META_OPEN}{\n  "version": 1,\n  "html": "\n${html}\n  ",\n  "groups": ${groupLines}\n}${META_CLOSE}`;

  return [...list, { kind: 'meta', text: meta }];
}

const joined = (list: readonly FilePart[]): string => `${list.map((part) => part.text).join('\n\n')}\n`;

/** The file exactly as it is saved. */
export function serialize(state: DocState): string {
  return joined(parts(state, false));
}

/** The same file with the recorded state laid out for a person to read. */
export function readable(state: DocState): string {
  return joined(parts(state, true));
}

/**
 * The file a line at a time, for showing it: `[{ kind, text }]`, with `kind` as above.
 * Joined with line breaks, and one more at the end, the lines are the file. `readable`
 * picks the recorded state as saved, or laid out for reading.
 */
export function sourceLines(state: DocState, options: { readable?: boolean } = {}): FilePart[] {
  const { readable: pretty = false } = options;
  const lines: FilePart[] = [];
  parts(state, pretty).forEach((part, index) => {
    if (index > 0) lines.push({ kind: 'text', text: '' });

    for (const text of part.text.split('\n')) lines.push({ kind: part.kind, text });
  });

  return lines;
}

// --- reading ----------------------------------------------------------------------------

/** The record `splitMeta` asks for, or null. It comes from the file, so it may be anything. */
function readFileMeta(value: JsonValue): FileMeta | null {
  if (!isJsonObject(value) || !('html' in value) || !isString(value.html)) return null;

  return { html: value.html, groups: value.groups, reviews: value.reviews };
}

/** A JSON array or object, as `Object.hasOwn` and indexing see it. */
function isContainer(value: Incoming): value is JsonObject | readonly JsonValue[] {
  return value !== null && value !== undefined && Object(value) === value;
}

/**
 * The entry `vid` of a file's recorded groups, if they have one of their own. The record comes
 * from the file, so anything may stand there. Primitives have no own entries a vid can name.
 */
function recordedGroup(groups: Incoming, vid: string): Incoming {
  if (!isContainer(groups) || !Object.hasOwn(groups, vid)) return undefined;

  return Array.isArray(groups) ? groups[Number(vid)] : isJsonObject(groups) ? groups[vid] : undefined;
}

function splitMeta(text: string): MetaSplit {
  // The comment sits on its own line at the end of the file.
  const at = text.lastIndexOf(`\n${META_OPEN}`);
  const start = at >= 0 ? at + 1 : text.startsWith(META_OPEN) ? 0 : -1;

  if (start < 0) return { rest: text, meta: null, damaged: false };

  const rest = text.slice(0, start);
  const end = text.indexOf('-->', start + META_OPEN.length);

  if (end < 0 || text.slice(end + 3).trim() !== '') {
    // No end, or more text after it: if it does not even look like ours, leave it as text.
    const looksLikeOurs = /^<!-- write_on \{\s*"version"/.test(text.slice(start));

    return looksLikeOurs ? { rest, meta: null, damaged: true } : { rest: text, meta: null, damaged: false };
  }

  try {
    const meta = readFileMeta(parseJson(text.slice(start + META_OPEN.length, end)));

    if (meta === null) throw new Error('not a record');

    return { rest, meta, damaged: false };
  } catch {
    return { rest, meta: null, damaged: true };
  }
}

function splitOverflow(text: string): OverflowSplit {
  const lines = text.split('\n');
  const at = lines.lastIndexOf(OVERFLOW_MARK);

  if (at < 0) return { body: text, overflow: null };

  return { body: lines.slice(0, at).join('\n'), overflow: trimBlankLines(lines.slice(at + 1).join('\n')) };
}

/** Removes marks for groups that are missing or malformed; returns the groups that stand. */
function keepValidGroups(blocks: Block[], groups: Incoming): KeptGroups {
  const kept: Groups = {};
  let dropped = 0;

  const check = (vid: string | undefined): boolean => {
    if (!vid) return false;

    if (Object.hasOwn(kept, vid)) return true;
    const group = readGroup(recordedGroup(groups, vid));

    if (group === null) {
      dropped += 1;

      return false;
    }

    kept[vid] = tidyGroup(group);

    return true;
  };

  for (const block of blocks) {
    if (block.vid && !check(block.vid)) delete block.vid;

    for (const run of block.runs) if (run.vid && !check(run.vid)) delete run.vid;
  }

  return { kept, dropped };
}

function findWhole(text: string, needle: string, from: number = 0): number {
  for (let at = text.indexOf(needle, from); at >= 0; at = text.indexOf(needle, at + 1)) {
    const before = text[at - 1];
    const after = text[at + needle.length];
    const edge = (ch: string | undefined): boolean => ch === undefined || !/[\p{L}\p{N}]/u.test(ch);

    if (edge(before) && edge(after)) return at;
  }

  return -1;
}

/** Puts a group back on text read from Markdown, where its active variant still occurs. */
function reattach(blocks: Block[], vid: string, group: VariantGroup, preferred: number): boolean {
  const active = group.variants[group.active];
  const order = [preferred, ...blocks.map((_, i) => i)].filter((i, n, all) => i >= 0 && i < blocks.length && all.indexOf(i) === n);

  for (const index of order) {
    const block = blocks[index];

    if (block.kind === 'blank') continue;

    if (group.scope === 'paragraph') {
      if (!block.vid && block.runs.length === 1 && !block.runs[0].vid && block.runs[0].text === active) {
        block.vid = vid;

        return true;
      }

      continue;
    }

    if (block.vid) continue;

    for (let r = 0; r < block.runs.length; r++) {
      const run = block.runs[r];

      if (run.vid) continue;
      const at = findWhole(run.text, active);

      if (at < 0) continue;
      const pieces = [makeRun(run.text.slice(0, at), undefined, false, run), makeRun(active, vid, false, run), makeRun(run.text.slice(at + active.length), undefined, false, run)];
      block.runs.splice(r, 1, ...pieces.filter((p) => p.text));

      return true;
    }
  }

  return false;
}

/**
 * Reads a file. Never throws: anything that cannot be understood is left out and
 * described in `note`, which is null when the file was read whole.
 */
export function parse(fileText: string): ParsedFile {
  let text = fileText.replace(/^﻿/, '').replace(/\r\n?/g, '\n');
  const { rest, meta, damaged } = splitMeta(text);
  const { body, overflow } = splitOverflow(rest);
  const framed = meta !== null || damaged || overflow !== null;
  text = framed ? trimBlankEnd(body) : body.replace(/\n$/, '');
  const fromMarkdown = markdownToBlocks(text);

  let blocks = fromMarkdown;
  let groups: Groups = {};
  let reviews: ReviewItem[] = [];
  let note: string | null = damaged ? 'The alternatives saved in this file could not be read. The text is intact.' : null;

  if (meta) {
    const unread = { ids: new Set<string>() };
    const recorded = htmlToBlocks(meta.html, unread);
    const loadedReviews = tidyReviews(meta.reviews);
    const total = new Set(recorded.flatMap((b) => [b.vid, ...b.runs.map((r) => r.vid)]).filter(Boolean)).size + unread.ids.size;
    // Blank lines at either end do not count: files differ in whether they keep them. A file
    // that 1.2.3 and earlier wrote has no markers or escapes in its Markdown, and its record still holds.
    const matches = (marks: boolean): boolean => trimBlankLines(blocksToMarkdown(recorded, { marks })) === trimBlankLines(text);

    if (matches(true) || matches(false)) {
      const { kept, dropped } = keepValidGroups(recorded, meta.groups);
      blocks = recorded;
      groups = kept;
      reviews = loadedReviews;
      const lost = dropped + unread.ids.size;

      if (lost) note = `${lost} of ${total} alternatives in this file could not be read.`;
    } else {
      // The Markdown was edited in another tool: it wins. Groups are kept where their
      // showing text can still be found, looking first in the paragraph they were in.
      const position = new Map<string, number>();
      const firstText = (list: readonly Block[]): number => Math.max(0, list.findIndex((block) => block.kind !== 'blank'));
      const shift = firstText(blocks) - firstText(recorded);
      recorded.forEach((block, index) => {
        for (const vid of [block.vid, ...block.runs.map((r) => r.vid)]) if (vid && !position.has(vid)) position.set(vid, index + shift);
      });
      let keptCount = 0;

      for (const [vid, index] of position) {
        const group = readGroup(recordedGroup(meta.groups, vid));

        if (group === null) continue;

        if (reattach(blocks, vid, tidyGroup(group), index)) {
          groups[vid] = tidyGroup(group);
          keptCount += 1;
        }
      }

      reviews = remapReviews(loadedReviews, recorded, blocks);
      note = `The text was changed outside Write On, so it was read as it is now. ${keptCount} of ${total} alternatives were kept.`;
    }
  }

  if (blocks.length === 0) blocks = [{ kind: 'blank', runs: [] }];
  const state: DocState = { html: blocksToHtml(blocks), groups, overflow: overflow ?? '' };

  if (reviews.length > 0) state.reviews = reviews;

  return { state, note };
}

// --- plain text --------------------------------------------------------------------------

/**
 * The document as text, without blank lines at either end.
 */
export function plainText(state: Pick<DocState, 'html'>, options: LineOptions = {}): string {
  const { withoutGhost = false, headingMarker = true, markdown = false } = options;

  const lines = serializeBlocks(trimBlankBlocks(htmlToBlocks(state.html)), {
    withoutGhost,
    headingMarker,
    markdown,
    dropEmpty: true,
  });

  return trimBlankLines(lines.join('\n'));
}

// --- the name a file is offered ------------------------------------------------------------

const NAME_MOST = 80;

// What Finder, Windows or a shell will not take in a name.
const UNNAMEABLE = new RegExp(`[\\\\/:*?"<>|${String.fromCharCode(0)}-${String.fromCharCode(0x1f)}${String.fromCharCode(0x7f)}]+`, 'g');

// At a word where there is one, and never through the middle of a character.
function clipName(name: string): string {
  if (name.length <= NAME_MOST) return name;
  let kept = '';

  for (const { segment } of new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(name)) {
    if (kept.length + segment.length > NAME_MOST) break;
    kept += segment;
  }

  const space = kept.lastIndexOf(' ');

  return (name[kept.length] !== ' ' && space > NAME_MOST / 2 ? kept.slice(0, space) : kept).trim();
}

/** A name for the file, without its extension: the first heading in `blocks` that leaves one, or ''. */
export function suggestedName(blocks: readonly Block[]): string {
  for (const block of blocks) {
    if (block.kind !== 'h') continue;

    const name = blockText(block)
      .replace(UNNAMEABLE, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/^[. ]+|[. ]+$/g, '');

    if (name) return clipName(name);
  }

  return '';
}
