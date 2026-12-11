// Pure review domain model: comments, paragraph annotations, in-place suggestions,
// anchor resolution, edit-resilient anchor remapping, and word-level diffs.
// No DOM here: tested directly in Node (tests/unit/review.test.js).
//
// Review item lifecycle (M12), as explicit states:
//   anchor: document | attached(block, start, end, quote, contentHash) | detached(...)
//   status: open -> applied (apply) | resolved (resolve); applied -> open (undoApply);
//           resolved -> open (reopen)
// Every anchored item carries `contentHash`, a hash of the exact text it was made against.
// `canApplySuggestion` is the single guard for applying: the current text at the anchor must
// still equal the quote, byte for byte, and hash to the stored value, for EVERY scope (B2).
// A paragraph-scope suggestion whose paragraph is edited detaches rather than keeping a stale
// quote; restoring the exact text (undo) re-attaches it. Re-attaching an inline anchor away
// from its own spot needs its surrounding context, not just any lone match of the quote (B7).

import { newId } from './ids.ts';
import type { AnchorState, Block, ReviewAnchor, ReviewItem } from '../types/doc.ts';
import type { Incoming, JsonObject } from '../types/json.ts';
import { isNumber, isString } from '../types/json.ts';

/** Why `resolveAnchor` could not anchor a review item. */
export type ResolveAnchorErrorCode =
  | 'invalid_block'
  | 'invalid_occurrence'
  | 'missing_anchor'
  | 'blank_block'
  | 'quote_not_found'
  | 'occurrence_out_of_range'
  | 'ambiguous_quote';

/** One place an ambiguous quote matched, so the caller can pick it by occurrence. */
export interface AnchorMatch {
  occurrence: number;
  block: number;
  start: number;
  end: number;
  preview: string;
}

export interface ResolveAnchorOptions {
  block?: number | null;
  quote?: string | null;
  occurrence?: number | null;
}

/** `matches` is a count for `occurrence_out_of_range` and the list for `ambiguous_quote`. */
export type ResolveAnchorResult =
  | { ok: true; scope: 'paragraph' | 'inline'; anchor: ReviewAnchor }
  | { ok: false; code: ResolveAnchorErrorCode; error: string; matches?: number | AnchorMatch[] };

export type ApplySuggestionErrorCode = 'not_suggestion' | 'not_open' | 'detached' | 'stale_anchor';

export type ApplySuggestionResult =
  | { ok: true; block: number; start: number; end: number }
  | { ok: false; code: ApplySuggestionErrorCode; error: string };

/** The events `transitionReview` understands (see its comment for when each applies). */
export type ReviewEvent =
  | { type: 'remap'; prevBlocks: Block[] | null | undefined; nextBlocks: Block[] | null | undefined }
  | { type: 'apply' }
  | { type: 'resolve' }
  | { type: 'reopen' }
  | { type: 'undoApply'; prevAnchor?: ReviewAnchor | null };

export interface DiffSegment {
  kind: 'same' | 'del' | 'ins';
  text: string;
}

/** A place a quote occurs: `text` is the whole text of block `block`. */
interface QuoteHit {
  block: number;
  start: number;
  end: number;
  text: string;
}

/** The context either side of a quote, as an anchor stores it. */
interface QuoteContext {
  contextBefore: string;
  contextAfter: string;
}

/** How well a hit matches an anchor's context, and how far it is from where the anchor was. */
interface ContextMatch {
  contextScore: number;
  blockDist: number;
  offsetDist: number;
}

/** Review items split for display: document-wide ones, and those anchored in the text. */
export interface ReviewPartition {
  general: ReviewItem[];
  anchored: ReviewItem[];
}

/** A review item, or its anchor, as it may arrive from disk, IPC or a caller: typed or raw JSON. */
type RawRecord<T> = T | JsonObject;

// Sets of raw values so `isValidReview` can test fields from disk or IPC.
const KINDS = new Set<Incoming>(['general', 'comment', 'suggestion']);
const SCOPES = new Set<Incoming>(['document', 'paragraph', 'inline']);
const STATUSES = new Set<Incoming>(['open', 'applied', 'resolved']);
const CONTEXT_CHARS = 24;

export const blockTextOf = (block: Block | null | undefined): string => (block?.runs ?? []).map((run) => run.text).join('');

/** Deterministic FNV-1a 32-bit hash of `text` (UTF-16 code units), as 8 hex chars. */
export function contentHash(text: string | null | undefined): string {
  const str = String(text ?? '');
  let h = 0x811c9dc5;

  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }

  return h.toString(16).padStart(8, '0');
}

const isHash = (value: Incoming): value is string => isString(value) && /^[0-9a-f]{8}$/.test(value);

/** The hash an anchor was made against: stored, or derived from its quote for older files. */
export const expectedHashOf = (anchor: { contentHash?: string; quote?: string } | null | undefined): string => {
  const stored = anchor?.contentHash;

  return isHash(stored) ? stored : contentHash(anchor?.quote ?? '');
};

/** A fresh attached anchor whose hash always matches its quote. */
function makeAnchor(block: number, start: number, end: number, quote: string, extra: Partial<ReviewAnchor> = {}): ReviewAnchor {
  return { block, start, end, quote, contentHash: contentHash(quote), ...extra };
}

/** Generates a short review item ID (`r` + 6 base-36 chars). */
export function newReviewId(random: () => number = Math.random): string {
  return `r${newId(random).slice(0, 6)}`;
}

export const isReviewId = (value: Incoming): value is string =>
  isString(value) && /^[0-9a-zA-Z_-]{1,32}$/.test(value) && !(value in Object.prototype);

const isInteger = (value: Incoming): value is number => Number.isInteger(value);

/** A non-array object: a typed record, or a JSON object read from outside. */
function isRecord<T extends object>(value: Incoming | T): value is RawRecord<T> {
  return value !== null && value !== undefined && Object(value) === value && !Array.isArray(value);
}

function clipSnippet(text: string, max = 48): string {
  const flat = String(text).replace(/\s+/g, ' ').trim();

  return flat.length <= max ? flat : `${flat.slice(0, max - 1)}…`;
}

function contextAround(text: string, start: number, end: number): QuoteContext {
  const before = text.slice(Math.max(0, start - CONTEXT_CHARS), start);
  const after = text.slice(end, Math.min(text.length, end + CONTEXT_CHARS));

  return { contextBefore: before, contextAfter: after };
}

function previewAround(text: string, start: number, end: number): string {
  const from = Math.max(0, start - 18);
  const to = Math.min(text.length, end + 18);
  const lead = from > 0 ? '…' : '';
  const tail = to < text.length ? '…' : '';

  return `${lead}${text.slice(from, to)}${tail}`;
}

/** Validates a single review item loaded from disk or IPC. */
export function isValidReview(value: Incoming | ReviewItem): value is ReviewItem {
  if (!isRecord(value)) return false;
  // A non-array object from outside: narrow each field.
  const item = value;

  if (!isReviewId(item.id)) return false;

  if (!KINDS.has(item.kind)) return false;

  if (!SCOPES.has(item.scope)) return false;

  if (!STATUSES.has(item.status)) return false;

  if (!isString(item.body)) return false;

  if (item.author !== undefined && !isString(item.author)) return false;

  if (!isNumber(item.createdAt) || !Number.isFinite(item.createdAt)) return false;

  if (item.kind === 'general') {
    if (item.scope !== 'document') return false;

    if (item.body.trim() === '') return false;

    return true;
  }

  if (item.scope === 'document') return false;

  if (item.kind === 'comment' && item.body.trim() === '') return false;

  if (item.kind === 'suggestion' && !isString(item.suggestion)) return false;

  const rawAnchor = item.anchor;

  if (!isRecord(rawAnchor)) return false;
  // Same as above: a non-array object whose fields are narrowed one by one.
  const a = rawAnchor;

  if (!isInteger(a.block) || a.block < 0) return false;

  if (!isInteger(a.start) || a.start < 0) return false;

  if (!isInteger(a.end) || a.end < a.start) return false;

  if (!isString(a.quote)) return false;

  return true;
}

/** Returns a clean, canonical copy of a valid review item. */
export function tidyReview(item: ReviewItem): ReviewItem {
  const clean: ReviewItem = {
    id: item.id,
    kind: item.kind,
    scope: item.scope,
    body: item.body,
    status: item.status,
    createdAt: Math.trunc(item.createdAt),
  };

  const author = isString(item.author) ? item.author.trim() : '';

  if (author) clean.author = author;

  if (item.kind === 'suggestion') clean.suggestion = item.suggestion;

  if (item.scope !== 'document' && item.anchor) {
    const anchor: ReviewAnchor = {
      block: item.anchor.block,
      start: item.anchor.start,
      end: item.anchor.end,
      quote: item.anchor.quote,
      contentHash: expectedHashOf(item.anchor),
    };

    if (isString(item.anchor.contextBefore) && item.anchor.contextBefore) {
      anchor.contextBefore = item.anchor.contextBefore;
    }

    if (isString(item.anchor.contextAfter) && item.anchor.contextAfter) {
      anchor.contextAfter = item.anchor.contextAfter;
    }

    if (item.anchor.detached === true) anchor.detached = true;
    clean.anchor = anchor;
  }

  return clean;
}

/** Filters and normalizes a list of reviews, dropping malformed entries and duplicate IDs. */
export function tidyReviews(list: Incoming | readonly ReviewItem[]): ReviewItem[] {
  if (!Array.isArray(list)) return [];
  const seen = new Set<string>();
  const out: ReviewItem[] = [];

  for (const item of list) {
    if (!isValidReview(item) || seen.has(item.id)) continue;
    seen.add(item.id);
    out.push(tidyReview(item));
  }

  return out;
}

/** Deep-clones a review array. */
export function cloneReviews(list: ReviewItem[] | null | undefined): ReviewItem[] {
  if (!Array.isArray(list) || list.length === 0) return [];

  return list.map((item) => {
    const copy: ReviewItem = { ...item };

    if (item.anchor) copy.anchor = { ...item.anchor };

    return copy;
  });
}

/**
 * Resolves a paragraph or inline quote anchor against `blocks`.
 * Returns `{ ok: true, scope, anchor }` or `{ ok: false, code, error, matches? }`.
 */
export function resolveAnchor(
  blocks: Block[],
  { block = null, quote = null, occurrence = null }: ResolveAnchorOptions = {},
): ResolveAnchorResult {
  const hasBlock = block !== undefined && block !== null;
  const hasQuote = isString(quote) && quote.length > 0;
  const hasOccurrence = occurrence !== undefined && occurrence !== null;

  if (hasBlock && (!Number.isInteger(block) || block < 0 || block >= blocks.length)) {
    return {
      ok: false,
      code: 'invalid_block',
      error: `Block index ${block} is out of range (document has ${blocks.length} block${blocks.length === 1 ? '' : 's'}, 0..${Math.max(0, blocks.length - 1)}).`,
    };
  }

  if (hasOccurrence && (!Number.isInteger(occurrence) || occurrence < 1)) {
    return {
      ok: false,
      code: 'invalid_occurrence',
      error: `Occurrence must be a positive integer (1 or greater), got ${occurrence}.`,
    };
  }

  if (!hasQuote) {
    if (!hasBlock) {
      return {
        ok: false,
        code: 'missing_anchor',
        error: 'Provide either a block index or a quote to anchor this review item.',
      };
    }

    const text = blockTextOf(blocks[block]);

    if (blocks[block].kind === 'blank' || text.length === 0) {
      return {
        ok: false,
        code: 'blank_block',
        error: `Block ${block} is blank and cannot be annotated.`,
      };
    }

    return {
      ok: true,
      scope: 'paragraph',
      anchor: makeAnchor(block, 0, text.length, text),
    };
  }

  const indices = hasBlock ? [block] : blocks.map((_, i) => i);
  const matches: QuoteHit[] = [];

  for (const i of indices) {
    const text = blockTextOf(blocks[i]);

    if (!text) continue;
    let from = 0;

    for (;;) {
      const at = text.indexOf(quote, from);

      if (at < 0) break;
      matches.push({ block: i, start: at, end: at + quote.length, text });
      from = at + 1;
    }
  }

  if (matches.length === 0) {
    const where = hasBlock ? ` in block ${block}` : '';

    return {
      ok: false,
      code: 'quote_not_found',
      error: `Quote "${clipSnippet(quote)}" was not found${where}.`,
    };
  }

  let chosen: QuoteHit;

  if (hasOccurrence) {
    if (occurrence > matches.length) {
      return {
        ok: false,
        code: 'occurrence_out_of_range',
        error: `Occurrence ${occurrence} is out of range: "${clipSnippet(quote)}" matched ${matches.length} time${matches.length === 1 ? '' : 's'}.`,
        matches: matches.length,
      };
    }

    chosen = matches[occurrence - 1];
  } else if (matches.length > 1) {
    return {
      ok: false,
      code: 'ambiguous_quote',
      error: `Quote "${clipSnippet(quote)}" matched ${matches.length} places; pass block or occurrence (1..${matches.length}).`,
      matches: matches.map((m, idx) => ({
        occurrence: idx + 1,
        block: m.block,
        start: m.start,
        end: m.end,
        preview: previewAround(m.text, m.start, m.end),
      })),
    };
  } else {
    chosen = matches[0];
  }

  const ctx = contextAround(chosen.text, chosen.start, chosen.end);
  const anchor = makeAnchor(chosen.block, chosen.start, chosen.end, quote);

  if (ctx.contextBefore) anchor.contextBefore = ctx.contextBefore;

  if (ctx.contextAfter) anchor.contextAfter = ctx.contextAfter;

  return { ok: true, scope: 'inline', anchor };
}

// --- anchor remapping on live edits ---------------------------------------------------------

function commonSuffixLength(a: string, b: string): number {
  let n = 0;
  const max = Math.min(a.length, b.length);

  while (n < max && a[a.length - 1 - n] === b[b.length - 1 - n]) n += 1;

  return n;
}

function commonPrefixLength(a: string, b: string): number {
  let n = 0;
  const max = Math.min(a.length, b.length);

  while (n < max && a[n] === b[n]) n += 1;

  return n;
}

function findQuoteMatches(texts: string[], quote: string, fromBlock = 0, toBlock = texts.length): QuoteHit[] {
  const hits: QuoteHit[] = [];

  for (let b = Math.max(0, fromBlock); b < Math.min(texts.length, toBlock); b += 1) {
    const text = texts[b];

    if (!text) continue;
    let from = 0;

    for (;;) {
      const at = text.indexOf(quote, from);

      if (at < 0) break;
      hits.push({ block: b, start: at, end: at + quote.length, text });
      from = at + 1;
    }
  }

  return hits;
}

function scoreContextMatch(
  hit: QuoteHit,
  anchor: ReviewAnchor,
  targetBlock: number,
): ContextMatch {
  const before = hit.text.slice(Math.max(0, hit.start - CONTEXT_CHARS), hit.start);
  const after = hit.text.slice(hit.end, Math.min(hit.text.length, hit.end + CONTEXT_CHARS));
  const wantBefore = anchor.contextBefore ?? '';
  const wantAfter = anchor.contextAfter ?? '';
  const beforeScore = wantBefore ? commonSuffixLength(before, wantBefore) : 0;
  const afterScore = wantAfter ? commonPrefixLength(after, wantAfter) : 0;
  const exactBefore = wantBefore && before.endsWith(wantBefore) ? 40 : 0;
  const exactAfter = wantAfter && after.startsWith(wantAfter) ? 40 : 0;
  const blockDist = Math.abs(hit.block - targetBlock);
  const offsetDist = Math.abs(hit.start - anchor.start);

  return {
    contextScore: beforeScore + afterScore + exactBefore + exactAfter,
    blockDist,
    offsetDist,
  };
}

// Shared characters on one side needed to call that side of the context a match: all of it,
// or at least this many when the stored context is longer (edits near the quote are tolerated).
const CONTEXT_MATCH_MIN = 8;

function contextSideShared(hit: QuoteHit, anchor: ReviewAnchor): boolean {
  const before = hit.text.slice(Math.max(0, hit.start - CONTEXT_CHARS), hit.start);
  const after = hit.text.slice(hit.end, Math.min(hit.text.length, hit.end + CONTEXT_CHARS));
  const wantBefore = anchor.contextBefore ?? '';
  const wantAfter = anchor.contextAfter ?? '';
  const beforeOk = wantBefore !== '' && commonSuffixLength(before, wantBefore) >= Math.min(wantBefore.length, CONTEXT_MATCH_MIN);
  const afterOk = wantAfter !== '' && commonPrefixLength(after, wantAfter) >= Math.min(wantAfter.length, CONTEXT_MATCH_MIN);

  return beforeOk || afterOk;
}

/**
 * Whether `hit` is a place the anchor may re-attach to when it is not at its own spot (B7).
 * With stored context, one side of it must really match, not one shared space. With no
 * context (the quote was a whole paragraph), only a whole-paragraph match or the anchor's own
 * block will do, so a short quote never jumps into an unrelated sentence.
 */
function contextConfirms(hit: QuoteHit, anchor: ReviewAnchor, targetBlock: number): boolean {
  const hasContext = Boolean(anchor.contextBefore || anchor.contextAfter);

  if (hasContext) return contextSideShared(hit, anchor);

  return hit.text === anchor.quote || hit.block === targetBlock;
}

function pickBestMatch(
  hits: QuoteHit[],
  anchor: ReviewAnchor,
  targetBlock: number,
  { requireContext = false }: { requireContext?: boolean } = {},
): QuoteHit | null {
  const pool = requireContext ? hits.filter((hit) => contextConfirms(hit, anchor, targetBlock)) : hits;

  if (pool.length === 0) return null;

  if (pool.length === 1) return pool[0];
  const scored = pool.map((hit) => ({ hit, ...scoreContextMatch(hit, anchor, targetBlock) }));
  scored.sort((a, b) => {
    if (b.contextScore !== a.contextScore) return b.contextScore - a.contextScore;

    if (a.blockDist !== b.blockDist) return a.blockDist - b.blockDist;

    return a.offsetDist - b.offsetDist;
  });

  if (requireContext) {
    const [first, second] = scored;

    // Two equally good places: refuse to guess.
    if (first.contextScore === second.contextScore && first.blockDist === second.blockDist && first.offsetDist === second.offsetDist) {
      return null;
    }
  }

  return scored[0].hit;
}

function buildAttachedAnchor(hit: QuoteHit, quote: string, hash: string): ReviewAnchor {
  const ctx = contextAround(hit.text, hit.start, hit.end);
  const next: ReviewAnchor = { block: hit.block, start: hit.start, end: hit.end, quote, contentHash: hash };

  if (ctx.contextBefore) next.contextBefore = ctx.contextBefore;

  if (ctx.contextAfter) next.contextAfter = ctx.contextAfter;

  return next;
}

function detachAnchor(anchor: ReviewAnchor): ReviewAnchor {
  if (anchor.detached === true) return anchor;

  return { ...anchor, contentHash: expectedHashOf(anchor), detached: true };
}

function remapSingleInline(
  anchor: ReviewAnchor,
  prevTexts: string[],
  nextTexts: string[],
  prefix: number,
  prevMidEnd: number,
  nextMidEnd: number,
  deltaBlocks: number,
): ReviewAnchor {
  const quote = anchor.quote;

  if (!quote) return detachAnchor(anchor);
  const hash = expectedHashOf(anchor);
  const homeBlock = Math.min(anchor.block, Math.max(0, nextTexts.length - 1));
  const attach = (hit: QuoteHit): ReviewAnchor => buildAttachedAnchor(hit, quote, hash);

  // If previously detached, attempt re-attachment (e.g. after undo restored deleted text),
  // but only where the surrounding context confirms it (B7).
  if (anchor.detached) {
    const best = pickBestMatch(findQuoteMatches(nextTexts, quote), anchor, homeBlock, { requireContext: true });

    return best ? attach(best) : anchor;
  }

  // Block strictly before the changed slice: untouched.
  if (anchor.block < prefix) {
    const text = nextTexts[anchor.block] ?? '';

    if (text.slice(anchor.start, anchor.end) === quote) return anchor;
  }

  // Block strictly after the changed slice: shifted by deltaBlocks.
  if (anchor.block >= prevMidEnd) {
    const mapped = anchor.block + deltaBlocks;
    const text = nextTexts[mapped] ?? '';

    if (mapped >= 0 && mapped < nextTexts.length && text.slice(anchor.start, anchor.end) === quote) {
      if (mapped === anchor.block) return anchor;

      return attach({ block: mapped, start: anchor.start, end: anchor.end, text });
    }
  }

  // Single-paragraph in-place edit fast path: compute exact character delta.
  if (prevMidEnd - prefix === 1 && nextMidEnd - prefix === 1 && anchor.block === prefix) {
    const prevText = prevTexts[prefix] ?? '';
    const nextText = nextTexts[prefix] ?? '';
    let cp = 0;
    const minLen = Math.min(prevText.length, nextText.length);

    while (cp < minLen && prevText[cp] === nextText[cp]) cp += 1;
    let cs = 0;

    while (cs < minLen - cp && prevText[prevText.length - 1 - cs] === nextText[nextText.length - 1 - cs]) cs += 1;
    const prevEditEnd = prevText.length - cs;
    const charDelta = nextText.length - prevText.length;

    if (anchor.end <= cp && nextText.slice(anchor.start, anchor.end) === quote) {
      return attach({ block: prefix, start: anchor.start, end: anchor.end, text: nextText });
    }

    if (anchor.start >= prevEditEnd) {
      const start = anchor.start + charDelta;
      const end = anchor.end + charDelta;

      if (start >= 0 && end <= nextText.length && nextText.slice(start, end) === quote) {
        return attach({ block: prefix, start, end, text: nextText });
      }
    }
  }

  // Fallback 1: look inside the changed slice (handles paragraph splits, merges, boundary edits).
  // A split or merge keeps at least one side of the context, so it is required here too: the
  // anchored words being rewritten must not slide onto another copy of them nearby.
  const localBest = pickBestMatch(findQuoteMatches(nextTexts, quote, prefix, nextMidEnd), anchor, homeBlock, { requireContext: true });

  if (localBest) return attach(localBest);

  // Fallback 2: look anywhere in the document (handles copy/move/reordering). A lone hit is
  // not enough: its context must confirm it, or the anchor detaches (B7).
  const globalBest = pickBestMatch(findQuoteMatches(nextTexts, quote), anchor, homeBlock, { requireContext: true });

  if (globalBest) return attach(globalBest);

  return detachAnchor(anchor);
}

function remapSingleParagraph(
  anchor: ReviewAnchor,
  isSuggestion: boolean,
  prevTexts: string[],
  nextTexts: string[],
  prefix: number,
  prevMidEnd: number,
  nextMidEnd: number,
  deltaBlocks: number,
): ReviewAnchor {
  const quote = anchor.quote;
  const hash = expectedHashOf(anchor);
  const whole = (block: number): ReviewAnchor => ({ block, start: 0, end: nextTexts[block].length, quote: nextTexts[block], contentHash: hash });

  const exactNearest = (from = 0, to = nextTexts.length): number => {
    let best = -1;

    for (let b = Math.max(0, from); b < Math.min(nextTexts.length, to); b += 1) {
      if (nextTexts[b] === quote && (best < 0 || Math.abs(b - anchor.block) < Math.abs(best - anchor.block))) best = b;
    }

    return best;
  };

  // Detached: re-attach only where the paragraph's exact text is back (e.g. after undo).
  if (anchor.detached) {
    const idx = quote ? exactNearest() : -1;

    return idx >= 0 ? whole(idx) : anchor;
  }

  // Untouched before the edit.
  if (anchor.block < prefix) {
    const text = nextTexts[anchor.block] ?? '';

    if (text.length > 0) return anchor;
  }

  // Untouched after the edit.
  if (anchor.block >= prevMidEnd) {
    const mapped = anchor.block + deltaBlocks;

    if (mapped >= 0 && mapped < nextTexts.length && nextTexts[mapped].length > 0) {
      if (mapped === anchor.block) return anchor;

      return { block: mapped, start: 0, end: nextTexts[mapped].length, quote: anchor.quote, contentHash: hash };
    }
  }

  // Exact match of the paragraph text in the changed slice.
  if (quote) {
    const idx = exactNearest(prefix, nextMidEnd);

    if (idx >= 0) return whole(idx);
  }

  // The paragraph's text changed. A suggestion was written against the old text, so it
  // detaches instead of keeping a stale quote that apply would blindly overwrite (B2); an
  // exact restore (undo) re-attaches it above. A comment follows the edited paragraph.
  if (!isSuggestion) {
    // 1-to-1 edit of the same block count: keep attached while non-blank.
    if (prevMidEnd - prefix === nextMidEnd - prefix) {
      const text = nextTexts[anchor.block] ?? '';

      if (text.length > 0) return { block: anchor.block, start: 0, end: text.length, quote: text, contentHash: contentHash(text) };
    }

    // Paragraph was split into multiple blocks: stay on the first non-blank piece.
    if (prevMidEnd - prefix === 1 && nextMidEnd - prefix > 1 && anchor.block === prefix) {
      for (let b = prefix; b < nextMidEnd; b += 1) {
        if (nextTexts[b].length > 0) return { block: b, start: 0, end: nextTexts[b].length, quote: nextTexts[b], contentHash: contentHash(nextTexts[b]) };
      }
    }
  }

  // Whole-document exact fallback (e.g. paragraph moved).
  if (quote) {
    const idx = exactNearest();

    if (idx >= 0) return whole(idx);
  }

  return detachAnchor(anchor);
}

/**
 * Remaps all review anchors after `prevBlocks` transforms into `nextBlocks`.
 * Returns a new array (or the same items where nothing changed).
 */
export function remapReviews(
  reviews: ReviewItem[] | null | undefined,
  prevBlocks: Block[] | null | undefined,
  nextBlocks: Block[] | null | undefined,
): ReviewItem[] {
  if (!Array.isArray(reviews) || reviews.length === 0) return [];
  const prevTexts = (prevBlocks ?? []).map(blockTextOf);
  const nextTexts = (nextBlocks ?? []).map(blockTextOf);

  if (prevTexts.length === nextTexts.length && prevTexts.every((t, i) => t === nextTexts[i])) {
    return reviews;
  }

  let prefix = 0;
  const minBlocks = Math.min(prevTexts.length, nextTexts.length);

  while (prefix < minBlocks && prevTexts[prefix] === nextTexts[prefix]) prefix += 1;

  let suffix = 0;

  while (
    suffix < minBlocks - prefix &&
    prevTexts[prevTexts.length - 1 - suffix] === nextTexts[nextTexts.length - 1 - suffix]
  ) {
    suffix += 1;
  }

  const prevMidEnd = prevTexts.length - suffix;
  const nextMidEnd = nextTexts.length - suffix;
  const deltaBlocks = nextTexts.length - prevTexts.length;

  return reviews.map((review) => {
    if (review.scope === 'document' || !review.anchor) return review;

    const nextAnchor =
      review.scope === 'paragraph'
        ? remapSingleParagraph(review.anchor, review.kind === 'suggestion', prevTexts, nextTexts, prefix, prevMidEnd, nextMidEnd, deltaBlocks)
        : remapSingleInline(review.anchor, prevTexts, nextTexts, prefix, prevMidEnd, nextMidEnd, deltaBlocks);

    if (nextAnchor === review.anchor) return review;

    return { ...review, anchor: nextAnchor };
  });
}

// --- explicit anchor and item state ---------------------------------------------------------

/**
 * The anchor state of a review item, as a tagged value:
 * `{ kind: 'document' }`, or `{ kind: 'attached' | 'detached', block, start, end, quote, contentHash }`.
 */
export function anchorStateOf(item: ReviewItem | null | undefined): AnchorState {
  if (!item || item.scope === 'document' || !item.anchor) return { kind: 'document' };
  const a = item.anchor;

  return {
    kind: a.detached === true ? 'detached' : 'attached',
    block: a.block,
    start: a.start,
    end: a.end,
    quote: a.quote,
    contentHash: expectedHashOf(a),
  };
}

/**
 * Pure status/anchor transitions for one review item. Returns the same object when the
 * event does not apply in the item's current state, so callers can tell a no-op.
 *   remap     { prevBlocks, nextBlocks }  any status: follow the edit (attach/detach)
 *   apply     {}                          open suggestion -> applied
 *   resolve   {}                          open -> resolved
 *   reopen    {}                          resolved -> open
 *   undoApply { prevAnchor? }             applied -> open, anchor restored
 */
export function transitionReview(item: ReviewItem, event: ReviewEvent): ReviewItem {
  if (!item || !event) return item;

  switch (event.type) {
    case 'remap': {
      if (item.scope === 'document' || !item.anchor) return item;

      return remapReviews([item], event.prevBlocks, event.nextBlocks)[0];
    }

    case 'apply':
      return item.kind === 'suggestion' && item.status === 'open' ? { ...item, status: 'applied' } : item;
    case 'resolve':
      return item.status === 'open' ? { ...item, status: 'resolved' } : item;
    case 'reopen':
      return item.status === 'resolved' ? { ...item, status: 'open' } : item;
    case 'undoApply': {
      if (item.status !== 'applied') return item;
      const next: ReviewItem = { ...item, status: 'open' };

      if (event.prevAnchor) next.anchor = { ...event.prevAnchor };

      return next;
    }

    default: {
      // Unknown events (from untyped callers) leave the item unchanged rather than throw.
      const _exhaustive: never = event;

      return item;
    }
  }
}

/**
 * The one guard for applying a suggestion, for every scope. On success returns
 * `{ ok: true, block, start, end }`: the exact range to replace. Otherwise
 * `{ ok: false, code, error }` with code `not_suggestion`, `not_open`, `detached` (no anchor,
 * detached, or block gone) or `stale_anchor` (the text there is no longer what it was made
 * against: the quote and its content hash must both match, byte for byte).
 */
export function canApplySuggestion(item: ReviewItem | null | undefined, blocks: Block[] | null | undefined): ApplySuggestionResult {
  const id = item?.id ?? '?';

  if (!item || item.kind !== 'suggestion') return { ok: false, code: 'not_suggestion', error: `Review item "${id}" is not a suggestion.` };

  if (item.status !== 'open') return { ok: false, code: 'not_open', error: `Suggestion "${id}" is already ${item.status}.` };
  const state = anchorStateOf(item);

  if (state.kind !== 'attached') return { ok: false, code: 'detached', error: `Suggestion "${id}" is detached from the document text.` };
  const block = blocks?.[state.block];

  if (!block) return { ok: false, code: 'detached', error: `Suggestion "${id}" anchor block no longer exists.` };
  const text = blockTextOf(block);
  const start = item.scope === 'paragraph' ? 0 : state.start;
  const end = item.scope === 'paragraph' ? text.length : state.end;
  const current = text.slice(start, end);

  if (end > text.length || current !== state.quote || contentHash(current) !== state.contentHash) {
    return { ok: false, code: 'stale_anchor', error: `The text under suggestion "${id}" has changed since it was made; it will not overwrite it.` };
  }

  return { ok: true, block: state.block, start, end };
}

// --- word-level diff ------------------------------------------------------------------------

const TOKEN_RE = /\s+|[\p{L}\p{N}]+|[^\s\p{L}\p{N}]+/gu;

function tokenize(text: string): string[] {
  if (!text) return [];

  return text.match(TOKEN_RE) ?? [text];
}

function pushSegment(out: DiffSegment[], kind: DiffSegment['kind'], text: string): void {
  if (!text) return;
  const last = out[out.length - 1];

  if (last && last.kind === kind) last.text += text;
  else out.push({ kind, text });
}

/**
 * Computes a clean word-level diff between `before` and `after`.
 * Returns `[{ kind: 'same' | 'del' | 'ins', text }]`.
 */
export function wordDiff(before: string | null | undefined, after: string | null | undefined): DiffSegment[] {
  const aText = String(before ?? '');
  const bText = String(after ?? '');

  if (aText === bText) return aText ? [{ kind: 'same', text: aText }] : [];

  if (!aText) return [{ kind: 'ins', text: bText }];

  if (!bText) return [{ kind: 'del', text: aText }];

  const a = tokenize(aText);
  const b = tokenize(bText);

  let prefix = 0;
  const min = Math.min(a.length, b.length);

  while (prefix < min && a[prefix] === b[prefix]) prefix += 1;

  let suffix = 0;

  while (suffix < min - prefix && a[a.length - 1 - suffix] === b[b.length - 1 - suffix]) suffix += 1;

  const midA = a.slice(prefix, a.length - suffix);
  const midB = b.slice(prefix, b.length - suffix);

  const out: DiffSegment[] = [];

  if (prefix > 0) pushSegment(out, 'same', a.slice(0, prefix).join(''));

  const m = midA.length;
  const n = midB.length;

  if (m === 0) {
    pushSegment(out, 'ins', midB.join(''));
  } else if (n === 0) {
    pushSegment(out, 'del', midA.join(''));
  } else if (m * n > 200_000) {
    // Guard against huge inputs: show whole middle replacement cleanly.
    pushSegment(out, 'del', midA.join(''));
    pushSegment(out, 'ins', midB.join(''));
  } else {
    const dp = Array.from({ length: m + 1 }, () => new Uint32Array(n + 1));

    for (let i = m - 1; i >= 0; i -= 1) {
      const row = dp[i];
      const nextRow = dp[i + 1];
      const tokA = midA[i];

      for (let j = n - 1; j >= 0; j -= 1) {
        if (tokA === midB[j]) row[j] = nextRow[j + 1] + 1;
        else row[j] = nextRow[j] >= row[j + 1] ? nextRow[j] : row[j + 1];
      }
    }

    let i = 0;
    let j = 0;

    while (i < m && j < n) {
      if (midA[i] === midB[j]) {
        pushSegment(out, 'same', midA[i]);
        i += 1;
        j += 1;
      } else if (dp[i + 1][j] >= dp[i][j + 1]) {
        pushSegment(out, 'del', midA[i]);
        i += 1;
      } else {
        pushSegment(out, 'ins', midB[j]);
        j += 1;
      }
    }

    while (i < m) {
      pushSegment(out, 'del', midA[i]);
      i += 1;
    }

    while (j < n) {
      pushSegment(out, 'ins', midB[j]);
      j += 1;
    }
  }

  if (suffix > 0) pushSegment(out, 'same', a.slice(a.length - suffix).join(''));

  return out;
}

/**
 * Splits reviews into general (document-level) and anchored (paragraph/inline) lists,
 * sorted in natural display order: general by createdAt, anchored by block -> start -> createdAt.
 */
export function partitionReviews(
  reviews: ReviewItem[] | null | undefined,
  { status = 'all' }: { status?: string } = {},
): ReviewPartition {
  const filtered = (reviews ?? []).filter((item) => (status === 'open' ? item.status === 'open' : true));

  const general = filtered
    .filter((item) => item.scope === 'document')
    .sort((a, b) => a.createdAt - b.createdAt);

  const anchored = filtered
    .filter((item) => item.scope !== 'document')
    .sort((a, b) => {
      const ab = a.anchor?.block ?? Number.MAX_SAFE_INTEGER;
      const bb = b.anchor?.block ?? Number.MAX_SAFE_INTEGER;

      if (ab !== bb) return ab - bb;
      const as = a.anchor?.start ?? 0;
      const bs = b.anchor?.start ?? 0;

      if (as !== bs) return as - bs;

      return a.createdAt - b.createdAt;
    });

  return { general, anchored };
}
