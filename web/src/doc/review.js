// Pure review domain model: comments, paragraph annotations, in-place suggestions,
// anchor resolution, edit-resilient anchor remapping, and word-level diffs.
// No DOM here: tested directly in Node (tests/unit/review.test.js).

import { newId } from './ids.js';

const KINDS = new Set(['general', 'comment', 'suggestion']);
const SCOPES = new Set(['document', 'paragraph', 'inline']);
const STATUSES = new Set(['open', 'applied', 'resolved']);
const CONTEXT_CHARS = 24;

export const blockTextOf = (block) => (block?.runs ?? []).map((run) => run.text).join('');

/** Generates a short review item ID (`r` + 6 base-36 chars). */
export function newReviewId(random = Math.random) {
  return `r${newId(random).slice(0, 6)}`;
}

export const isReviewId = (value) => typeof value === 'string' && /^[0-9a-zA-Z_-]{1,32}$/.test(value) && !(value in Object.prototype);

function clipSnippet(text, max = 48) {
  const flat = String(text).replace(/\s+/g, ' ').trim();
  return flat.length <= max ? flat : `${flat.slice(0, max - 1)}…`;
}

function contextAround(text, start, end) {
  const before = text.slice(Math.max(0, start - CONTEXT_CHARS), start);
  const after = text.slice(end, Math.min(text.length, end + CONTEXT_CHARS));
  return { contextBefore: before, contextAfter: after };
}

function previewAround(text, start, end) {
  const from = Math.max(0, start - 18);
  const to = Math.min(text.length, end + 18);
  const lead = from > 0 ? '…' : '';
  const tail = to < text.length ? '…' : '';
  return `${lead}${text.slice(from, to)}${tail}`;
}

/** Validates a single review item loaded from disk or IPC. */
export function isValidReview(item) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return false;
  if (!isReviewId(item.id)) return false;
  if (!KINDS.has(item.kind)) return false;
  if (!SCOPES.has(item.scope)) return false;
  if (!STATUSES.has(item.status)) return false;
  if (typeof item.body !== 'string') return false;
  if (item.author !== undefined && typeof item.author !== 'string') return false;
  if (typeof item.createdAt !== 'number' || !Number.isFinite(item.createdAt)) return false;

  if (item.kind === 'general') {
    if (item.scope !== 'document') return false;
    if (item.body.trim() === '') return false;
    return true;
  }
  if (item.scope === 'document') return false;
  if (item.kind === 'comment' && item.body.trim() === '') return false;
  if (item.kind === 'suggestion' && typeof item.suggestion !== 'string') return false;

  const a = item.anchor;
  if (!a || typeof a !== 'object' || Array.isArray(a)) return false;
  if (!Number.isInteger(a.block) || a.block < 0) return false;
  if (!Number.isInteger(a.start) || a.start < 0) return false;
  if (!Number.isInteger(a.end) || a.end < a.start) return false;
  if (typeof a.quote !== 'string') return false;
  return true;
}

/** Returns a clean, canonical copy of a valid review item. */
export function tidyReview(item) {
  const clean = {
    id: item.id,
    kind: item.kind,
    scope: item.scope,
    body: item.body,
    status: item.status,
    createdAt: Math.trunc(item.createdAt),
  };
  const author = typeof item.author === 'string' ? item.author.trim() : '';
  if (author) clean.author = author;
  if (item.kind === 'suggestion') clean.suggestion = item.suggestion;
  if (item.scope !== 'document' && item.anchor) {
    const anchor = {
      block: item.anchor.block,
      start: item.anchor.start,
      end: item.anchor.end,
      quote: item.anchor.quote,
    };
    if (typeof item.anchor.contextBefore === 'string' && item.anchor.contextBefore) {
      anchor.contextBefore = item.anchor.contextBefore;
    }
    if (typeof item.anchor.contextAfter === 'string' && item.anchor.contextAfter) {
      anchor.contextAfter = item.anchor.contextAfter;
    }
    if (item.anchor.detached === true) anchor.detached = true;
    clean.anchor = anchor;
  }
  return clean;
}

/** Filters and normalizes a list of reviews, dropping malformed entries and duplicate IDs. */
export function tidyReviews(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const out = [];
  for (const item of list) {
    if (!isValidReview(item) || seen.has(item.id)) continue;
    seen.add(item.id);
    out.push(tidyReview(item));
  }
  return out;
}

/** Deep-clones a review array. */
export function cloneReviews(list) {
  if (!Array.isArray(list) || list.length === 0) return [];
  return list.map((item) => ({
    ...item,
    ...(item.anchor ? { anchor: { ...item.anchor } } : {}),
  }));
}

/**
 * Resolves a paragraph or inline quote anchor against `blocks`.
 * Returns `{ ok: true, scope, anchor }` or `{ ok: false, code, error, matches? }`.
 */
export function resolveAnchor(blocks, { block = null, quote = null, occurrence = null } = {}) {
  const hasBlock = block !== undefined && block !== null;
  const hasQuote = typeof quote === 'string' && quote.length > 0;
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
      anchor: { block, start: 0, end: text.length, quote: text },
    };
  }

  const indices = hasBlock ? [block] : blocks.map((_, i) => i);
  const matches = [];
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

  let chosen;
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
  const anchor = {
    block: chosen.block,
    start: chosen.start,
    end: chosen.end,
    quote,
  };
  if (ctx.contextBefore) anchor.contextBefore = ctx.contextBefore;
  if (ctx.contextAfter) anchor.contextAfter = ctx.contextAfter;

  return { ok: true, scope: 'inline', anchor };
}

// --- anchor remapping on live edits ---------------------------------------------------------

function commonSuffixLength(a, b) {
  let n = 0;
  const max = Math.min(a.length, b.length);
  while (n < max && a[a.length - 1 - n] === b[b.length - 1 - n]) n += 1;
  return n;
}

function commonPrefixLength(a, b) {
  let n = 0;
  const max = Math.min(a.length, b.length);
  while (n < max && a[n] === b[n]) n += 1;
  return n;
}

function findQuoteMatches(texts, quote, fromBlock = 0, toBlock = texts.length) {
  const hits = [];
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

function scoreContextMatch(hit, anchor, targetBlock) {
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

function pickBestMatch(hits, anchor, targetBlock, { requireContextWhenMultiple = false } = {}) {
  if (hits.length === 0) return null;
  if (hits.length === 1) return hits[0];
  const scored = hits.map((hit) => ({ hit, ...scoreContextMatch(hit, anchor, targetBlock) }));
  scored.sort((a, b) => {
    if (b.contextScore !== a.contextScore) return b.contextScore - a.contextScore;
    if (a.blockDist !== b.blockDist) return a.blockDist - b.blockDist;
    return a.offsetDist - b.offsetDist;
  });
  if (requireContextWhenMultiple && scored[0].contextScore === 0 && scored[0].contextScore === scored[1].contextScore) {
    // Still prefer the closest block/offset match if one is clearly nearest in the same block.
    if (scored[0].blockDist === scored[1].blockDist && scored[0].offsetDist === scored[1].offsetDist) return null;
  }
  return scored[0].hit;
}

function buildAttachedAnchor(hit, quote) {
  const ctx = contextAround(hit.text, hit.start, hit.end);
  const next = {
    block: hit.block,
    start: hit.start,
    end: hit.end,
    quote,
  };
  if (ctx.contextBefore) next.contextBefore = ctx.contextBefore;
  if (ctx.contextAfter) next.contextAfter = ctx.contextAfter;
  return next;
}

function detachAnchor(anchor) {
  if (anchor.detached === true) return anchor;
  return { ...anchor, detached: true };
}

function remapSingleInline(anchor, prevTexts, nextTexts, prefix, prevMidEnd, nextMidEnd, deltaBlocks) {
  const quote = anchor.quote;
  if (!quote) return detachAnchor(anchor);

  // If previously detached, attempt re-attachment (e.g. after undo restored deleted text).
  if (anchor.detached) {
    const allHits = findQuoteMatches(nextTexts, quote);
    const best = pickBestMatch(allHits, anchor, Math.min(anchor.block, Math.max(0, nextTexts.length - 1)), { requireContextWhenMultiple: true });
    return best ? buildAttachedAnchor(best, quote) : anchor;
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
      return buildAttachedAnchor({ block: mapped, start: anchor.start, end: anchor.end, text }, quote);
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
      return buildAttachedAnchor({ block: prefix, start: anchor.start, end: anchor.end, text: nextText }, quote);
    }
    if (anchor.start >= prevEditEnd) {
      const start = anchor.start + charDelta;
      const end = anchor.end + charDelta;
      if (start >= 0 && end <= nextText.length && nextText.slice(start, end) === quote) {
        return buildAttachedAnchor({ block: prefix, start, end, text: nextText }, quote);
      }
    }
  }

  // Fallback 1: look inside the changed slice (handles paragraph splits, merges, boundary edits).
  const localHits = findQuoteMatches(nextTexts, quote, prefix, nextMidEnd);
  const localBest = pickBestMatch(localHits, anchor, Math.min(anchor.block, Math.max(0, nextTexts.length - 1)));
  if (localBest) return buildAttachedAnchor(localBest, quote);

  // Fallback 2: look anywhere in the document (handles copy/move/reordering).
  const globalHits = findQuoteMatches(nextTexts, quote);
  const globalBest = pickBestMatch(globalHits, anchor, Math.min(anchor.block, Math.max(0, nextTexts.length - 1)), {
    requireContextWhenMultiple: true,
  });
  if (globalBest) return buildAttachedAnchor(globalBest, quote);

  return detachAnchor(anchor);
}

function remapSingleParagraph(review, prevTexts, nextTexts, prefix, prevMidEnd, nextMidEnd, deltaBlocks) {
  const anchor = review.anchor;
  const quote = anchor.quote;

  if (anchor.detached) {
    if (quote) {
      const idx = nextTexts.findIndex((t) => t === quote);
      if (idx >= 0) return { block: idx, start: 0, end: nextTexts[idx].length, quote };
    }
    return anchor;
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
      return { block: mapped, start: 0, end: nextTexts[mapped].length, quote: anchor.quote };
    }
  }

  // Exact match of the paragraph text in the changed slice.
  if (quote) {
    for (let b = prefix; b < nextMidEnd; b += 1) {
      if (nextTexts[b] === quote) {
        return { block: b, start: 0, end: nextTexts[b].length, quote };
      }
    }
  }

  // 1-to-1 edit of the same block count: keep attached while non-blank.
  if (prevMidEnd - prefix === nextMidEnd - prefix) {
    const mapped = anchor.block;
    const text = nextTexts[mapped] ?? '';
    if (text.length > 0) {
      // Keep original quote for suggestions (so diff/apply knows what changed); update span length.
      return {
        block: mapped,
        start: 0,
        end: text.length,
        quote: review.kind === 'suggestion' ? anchor.quote : text,
      };
    }
  }

  // Paragraph was split into multiple blocks: stay on the first non-blank piece if it overlaps meaningfully.
  if (prevMidEnd - prefix === 1 && nextMidEnd - prefix > 1 && anchor.block === prefix) {
    for (let b = prefix; b < nextMidEnd; b += 1) {
      if (nextTexts[b].length > 0) {
        return {
          block: b,
          start: 0,
          end: nextTexts[b].length,
          quote: review.kind === 'suggestion' ? anchor.quote : nextTexts[b],
        };
      }
    }
  }

  // Whole-document exact fallback (e.g. paragraph moved).
  if (quote) {
    const idx = nextTexts.findIndex((t) => t === quote);
    if (idx >= 0) return { block: idx, start: 0, end: nextTexts[idx].length, quote };
  }

  return detachAnchor(anchor);
}

/**
 * Remaps all review anchors after `prevBlocks` transforms into `nextBlocks`.
 * Returns a new array (or the same items where nothing changed).
 */
export function remapReviews(reviews, prevBlocks, nextBlocks) {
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
        ? remapSingleParagraph(review, prevTexts, nextTexts, prefix, prevMidEnd, nextMidEnd, deltaBlocks)
        : remapSingleInline(review.anchor, prevTexts, nextTexts, prefix, prevMidEnd, nextMidEnd, deltaBlocks);
    if (nextAnchor === review.anchor) return review;
    return { ...review, anchor: nextAnchor };
  });
}

// --- word-level diff ------------------------------------------------------------------------

const TOKEN_RE = /\s+|[\p{L}\p{N}]+|[^\s\p{L}\p{N}]+/gu;

function tokenize(text) {
  if (!text) return [];
  return text.match(TOKEN_RE) ?? [text];
}

function pushSegment(out, kind, text) {
  if (!text) return;
  const last = out[out.length - 1];
  if (last && last.kind === kind) last.text += text;
  else out.push({ kind, text });
}

/**
 * Computes a clean word-level diff between `before` and `after`.
 * Returns `[{ kind: 'same' | 'del' | 'ins', text }]`.
 */
export function wordDiff(before, after) {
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

  const out = [];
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
export function partitionReviews(reviews, { status = 'all' } = {}) {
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
