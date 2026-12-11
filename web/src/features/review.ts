// Review sidebar, in-text highlight interaction, in-place suggestion application,
// and read/review-only CLI bridge handlers.
//
// Suggestions are completely separate from Alternatives (data-vid / groups): applying a
// suggestion edits the document directly as one normal undoable step in History.

import {
  newReviewId,
  resolveAnchor,
  remapReviews,
  wordDiff,
  partitionReviews,
  canApplySuggestion,
  transitionReview,
} from '../doc/review.ts';
import type { ApplySuggestionResult, ResolveAnchorOptions, ResolveAnchorResult } from '../doc/review.ts';
import { deleteRange, insertText, lengthOf, textOf } from '../doc/blocks.ts';
import { plainText } from '../doc/format.ts';
import { countWords } from '../doc/text.ts';
import { byId, closestTo, within } from './dom.ts';
import type { Commands } from '../commands.ts';
import type { Decor } from '../editor/decor.ts';
import type { Editor, EditorSelection } from '../editor/editor.ts';
import type { Native } from '../native.ts';
import type { UI } from '../state.ts';
import type { CliReviewParams } from '../types/bridge.ts';
import { isJsonArray, isJsonObject, isNumber, isString as isText, type JsonValue } from '../types/json.ts';
import type { BlockKind, Pos, ReviewAnchor, ReviewItem, ReviewKind } from '../types/doc.ts';

const SCROLL_EDGE = 124;
const KINDS: readonly ReviewKind[] = ['general', 'comment', 'suggestion'];

/** Which review items the sidebar lists. */
export type ReviewFilter = 'open' | 'all';

export interface ReviewOptions {
  editor: Editor;
  ui: UI;
  decor: Decor;
  commands: Commands;
  native: Native;
}

export interface ReviewCounts {
  total: number;
  open: number;
  applied: number;
  resolved: number;
}

/** Why a review operation was refused (besides anchor and apply-guard failures). */
export type ReviewErrorCode =
  | 'not_found'
  | 'missing_body'
  | 'missing_replace'
  | 'no_change'
  | 'invalid_kind'
  | 'empty_batch'
  | 'invalid_item'
  | 'missing_id';

export type ReviewFailure =
  | { ok: false; code: ReviewErrorCode; error: string }
  | Extract<ResolveAnchorResult, { ok: false }>
  | Extract<ApplySuggestionResult, { ok: false }>;

export type ReviewAdded = { ok: true; review: ReviewItem };

export type ReviewBatchResult = { ok: true; reviews: ReviewItem[]; count: number } | (ReviewFailure & { index?: number });

export type ReviewStatusChange = { ok: true; id: string; status: 'applied' | 'resolved' };

export type ReviewDeleted = { ok: true; id: string; deleted: true };

export type ReviewCleared = { ok: true; removed: number; remaining: number };

/** What `cli.review.open` and `cli.review.close` answer. */
export interface CliReviewPanel {
  ok: true;
  open: boolean;
}

/** What `cli.review.list` answers. */
export interface CliReviewList {
  reviews: ReviewItem[];
  counts: ReviewCounts;
  open: boolean;
  activeId: string | null;
}

/** The interface flags `cli.doc.read` reports. */
export interface CliDocFlags {
  read: boolean;
  alternates: boolean;
  panel: boolean;
  overflow: boolean;
  review: boolean;
  lab: boolean;
  source: boolean;
  vim: boolean;
}

/** What `cli.doc.read` answers. */
export interface CliDocRead {
  text: string;
  markdown: string;
  blocks: DocReadBlock[];
  selection: EditorSelection | null;
  ui: CliDocFlags;
  counts: DocumentStats;
  reviewCount: number;
}

export interface RevealOptions {
  reveal?: boolean;
  pulse?: boolean;
}

export interface FocusOptions {
  scroll?: boolean;
  pulse?: boolean;
  revealSidebar?: boolean;
}

/** The review sidebar handle (window.writeOn.review). */
export interface Review {
  open(): void;
  close(): void;
  isOpen(): boolean;
  list(options?: { status?: string }): ReviewItem[];
  counts(): ReviewCounts;
  activeId(): string | null;
  comment(params?: CliReviewParams, options?: RevealOptions): ReviewAdded | ReviewFailure;
  suggest(params?: CliReviewParams, options?: RevealOptions): ReviewAdded | ReviewFailure;
  batch(items: readonly (CliReviewParams | null)[] | null, options?: RevealOptions): ReviewBatchResult;
  focus(id: string, options?: FocusOptions): ReviewAdded | ReviewFailure;
  apply(id?: string | null): ReviewStatusChange | ReviewFailure;
  resolve(id?: string | null): ReviewStatusChange | ReviewFailure;
  delete(id: string): ReviewDeleted | ReviewFailure;
  clear(options?: { resolvedOnly?: boolean }): ReviewCleared;
  next(): boolean;
  previous(): boolean;
}

/** The visible items in sidebar order: general first, then anchored, and both together. */
interface OrderedReviews {
  general: ReviewItem[];
  anchored: ReviewItem[];
  flat: ReviewItem[];
}

/** Where applying a suggestion left the caret. */
interface LandedCaret {
  caret: Pos | null;
}

export interface DocumentStats {
  words: number;
  chars: number;
}

/** Where the primary button went down over the editor. */
interface PointerPoint {
  x: number;
  y: number;
}

/** One block as `cli.doc.read` reports it. */
export interface DocReadBlock {
  index: number;
  kind: BlockKind;
  text: string;
  length: number;
  level?: number;
}

// CLI params arrive as JSON from WriteOnCLI: the json.ts guards are where their fields are decoded.

/** A batch item: a JSON object, read through the fields `CliReviewParams` names, or null. */
const specOf = (value: JsonValue): CliReviewParams | null => (isJsonObject(value) ? value : null);

const missingId = (action: string): ReviewFailure => ({ ok: false, code: 'missing_id', error: `Provide a review ID to ${action}.` });

/** A CLI anchor as `resolveAnchor` takes it: a non-number block or occurrence becomes NaN, which it refuses. */
function anchorOptionsOf(params: CliReviewParams): ResolveAnchorOptions {
  const { block, quote, occurrence } = params;

  return {
    block: block === undefined || block === null ? null : isNumber(block) ? block : Number.NaN,
    quote: isText(quote) ? quote : null,
    occurrence: occurrence === undefined || occurrence === null ? null : isNumber(occurrence) ? occurrence : Number.NaN,
  };
}

const notFound = (id: string | null | undefined): ReviewFailure => ({ ok: false, code: 'not_found', error: `Review item "${id}" was not found.` });

function clipQuote(text: string | null | undefined, max = 34): string {
  const flat = String(text ?? '').replace(/\s+/g, ' ').trim();

  return flat.length <= max ? flat : `${flat.slice(0, max - 1)}…`;
}

function reducedMotion(): boolean {
  return Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
}

export function createReview({ editor, ui, decor, commands, native }: ReviewOptions): Review {
  const panel = byId('review', HTMLElement);
  const toggle = byId('toggle-review', HTMLButtonElement);
  const badge = within(toggle, '.badge', HTMLElement);
  const countPill = within(panel, '.review-count', HTMLElement);
  const filterWrap = within(panel, '.review-filter', HTMLElement);
  const filterButtons = [...panel.querySelectorAll<HTMLButtonElement>('.review-filter-btn')];
  const clearButton = within(panel, '.review-clear', HTMLButtonElement);
  const bodyEl = within(panel, '.review-body', HTMLElement);
  const emptyEl = within(panel, '.review-empty', HTMLElement);
  const generalSection = within(panel, '.review-section[data-section="general"]', HTMLElement);
  const generalList = within(generalSection, '.review-list', HTMLElement);
  const anchoredSection = within(panel, '.review-section[data-section="anchored"]', HTMLElement);
  const anchoredList = within(anchoredSection, '.review-list', HTMLElement);
  const scroller = byId('scroll', HTMLElement);

  let activeId: string | null = null;
  let hoveredId: string | null = null;
  let filter: ReviewFilter = 'open';
  const arrivedIds = new Set<string>();

  // --- helpers --------------------------------------------------------------------------------

  function allReviews(): ReviewItem[] {
    return editor.reviews ?? [];
  }

  function counts(): ReviewCounts {
    const items = allReviews();
    let open = 0;
    let applied = 0;
    let resolved = 0;

    for (const item of items) {
      if (item.status === 'open') open += 1;
      else if (item.status === 'applied') applied += 1;
      else if (item.status === 'resolved') resolved += 1;
    }

    return { total: items.length, open, applied, resolved };
  }

  function paragraphIndexMap(): Map<number, number> {
    const map = new Map<number, number>();
    let n = 0;
    editor.blocks.forEach((block, index) => {
      if (block.kind !== 'blank') {
        n += 1;
        map.set(index, n);
      } else {
        map.set(index, Math.max(1, n));
      }
    });

    return map;
  }

  function orderedVisible(mode: ReviewFilter = filter): OrderedReviews {
    const { general, anchored } = partitionReviews(allReviews(), { status: mode });

    return { general, anchored, flat: [...general, ...anchored] };
  }

  function syncDecor(): void {
    decor.setReviewState({ activeId, hoveredId });
  }

  function scrollToAnchor(anchor: ReviewAnchor): void {
    if (anchor.detached) return;
    const blockEl = editor.blockElement(anchor.block);

    if (!blockEl) return;
    let rect: DOMRect | null = null;

    if (anchor.end > anchor.start) {
      try {
        const range = editor.rangeFor(anchor.block, anchor.start, anchor.end);
        const rects = range.getClientRects();

        if (rects.length > 0) rect = rects[0];
      } catch {
        // fall back to block rect
      }
    }

    rect ??= blockEl.getBoundingClientRect();
    const viewHeight = scroller.clientHeight || window.innerHeight;

    if (rect.top >= SCROLL_EDGE && rect.bottom <= viewHeight - SCROLL_EDGE) return;
    const desiredTop = Math.max(0, scroller.scrollTop + rect.top - Math.round(viewHeight * 0.32));
    scroller.scrollTo({ top: desiredTop, behavior: reducedMotion() ? 'auto' : 'smooth' });
  }

  // --- rendering ------------------------------------------------------------------------------

  function buildDiffElement(before: string, after: string): HTMLDivElement {
    const pre = document.createElement('div');
    pre.className = 'review-diff';
    const segments = wordDiff(before, after);

    for (const seg of segments) {
      if (seg.kind === 'same') {
        pre.append(document.createTextNode(seg.text));
      } else if (seg.kind === 'del') {
        const del = document.createElement('del');
        del.className = 'diff-del';
        del.textContent = seg.text;
        pre.append(del);
      } else {
        const ins = document.createElement('ins');
        ins.className = 'diff-ins';
        ins.textContent = seg.text;
        pre.append(ins);
      }
    }

    return pre;
  }

  function buildCard(item: ReviewItem, paraMap: Map<number, number>): HTMLLIElement {
    const li = document.createElement('li');
    const classes = ['review-card'];

    if (item.scope === 'document') classes.push('is-general');

    if (item.kind === 'suggestion') classes.push('is-suggestion');

    if (item.id === activeId) classes.push('is-active');

    if (item.status !== 'open') classes.push('is-resolved');

    if (arrivedIds.has(item.id)) classes.push('is-arriving');
    li.className = classes.join(' ');
    li.dataset.id = item.id;
    li.dataset.kind = item.kind;
    li.dataset.scope = item.scope;
    li.dataset.status = item.status;

    // Meta row (location/quote + author + kind badge)
    const meta = document.createElement('div');
    meta.className = 'review-meta';

    const loc = document.createElement('div');
    loc.className = 'review-loc';

    if (item.scope === 'document') {
      const tag = document.createElement('span');
      tag.className = 'para';
      tag.textContent = 'Document';
      loc.append(tag);
    } else if (item.anchor) {
      const para = document.createElement('span');
      para.className = 'para';
      const displayPara = paraMap.get(item.anchor.block) ?? item.anchor.block + 1;
      para.textContent = `¶${displayPara}`;
      para.title = `Block ${item.anchor.block}`;
      loc.append(para);

      if (item.anchor.quote) {
        loc.append(document.createTextNode(` · “${clipQuote(item.anchor.quote)}”`));
      }
    }

    const badges = document.createElement('div');
    badges.className = 'review-badges';

    if (item.author) {
      const author = document.createElement('span');
      author.className = 'review-author';
      author.textContent = item.author;
      badges.append(author);
    }

    if (item.anchor?.detached) {
      const detached = document.createElement('span');
      detached.className = 'review-detached';
      detached.textContent = 'Detached';
      badges.append(detached);
    }

    if (item.scope !== 'document') {
      const kind = document.createElement('span');
      kind.className = `review-kind ${item.kind === 'suggestion' ? 'is-suggestion' : ''}`.trim();
      kind.textContent = item.kind === 'suggestion' ? 'Suggestion' : 'Comment';
      badges.append(kind);
    }

    meta.append(loc, badges);
    li.append(meta);

    if (item.body) {
      const text = document.createElement('p');
      text.className = 'review-text';
      text.textContent = item.body;
      li.append(text);
    }

    if (item.kind === 'suggestion' && item.anchor) {
      li.append(buildDiffElement(item.anchor.quote, item.suggestion ?? ''));
    }

    const actions = document.createElement('div');
    actions.className = 'review-actions';

    if (item.status === 'open') {
      if (item.kind === 'suggestion') {
        const applyBtn = document.createElement('button');
        applyBtn.type = 'button';
        applyBtn.className = 'review-btn is-primary';
        applyBtn.dataset.action = 'apply';
        applyBtn.textContent = 'Apply';
        const guard = canApplySuggestion(item, editor.blocks);
        applyBtn.disabled = !guard.ok;

        if (!guard.ok) applyBtn.title = guard.error;
        const dismissBtn = document.createElement('button');
        dismissBtn.type = 'button';
        dismissBtn.className = 'review-btn is-quiet';
        dismissBtn.dataset.action = 'resolve';
        dismissBtn.textContent = 'Dismiss';
        actions.append(applyBtn, dismissBtn);
      } else {
        const resolveBtn = document.createElement('button');
        resolveBtn.type = 'button';
        resolveBtn.className = 'review-btn';
        resolveBtn.dataset.action = 'resolve';
        resolveBtn.textContent = 'Resolve';
        actions.append(resolveBtn);
      }
    } else {
      const status = document.createElement('span');
      status.className = `review-status ${item.status === 'applied' ? 'is-applied' : ''}`.trim();
      status.textContent = item.status === 'applied' ? 'Applied' : 'Resolved';
      actions.append(status);
    }

    li.append(actions);

    return li;
  }

  function render(): void {
    const stats = counts();
    const hasClosed = stats.applied + stats.resolved > 0;

    if (!hasClosed && filter === 'all') filter = 'open';

    const badgeText = stats.open > 0 ? String(stats.open) : '';
    badge.textContent = badgeText;
    countPill.textContent = badgeText;
    toggle.classList.toggle('has-open', stats.open > 0);
    toggle.setAttribute('aria-pressed', String(Boolean(ui.get('review'))));

    filterWrap.hidden = !hasClosed;

    for (const btn of filterButtons) {
      const active = btn.dataset.filter === filter;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    }

    clearButton.hidden = stats.total === 0;

    if (activeId && !allReviews().some((r) => r.id === activeId)) {
      activeId = null;
    }

    const { general, anchored, flat } = orderedVisible(filter);
    const paraMap = paragraphIndexMap();

    generalSection.hidden = general.length === 0;
    anchoredSection.hidden = anchored.length === 0;
    emptyEl.hidden = flat.length > 0;
    emptyEl.textContent = stats.total === 0 ? 'No review notes' : 'No open review notes';

    generalList.replaceChildren(...general.map((item) => buildCard(item, paraMap)));
    anchoredList.replaceChildren(...anchored.map((item) => buildCard(item, paraMap)));

    // Arrival animation plays once per newly added item.
    if (arrivedIds.size > 0) arrivedIds.clear();
    syncDecor();
  }

  // --- operations -----------------------------------------------------------------------------

  function open(): void {
    ui.set({ review: true, read: false });
  }

  function close(): void {
    ui.set({ review: false });
  }

  function focusItem(id: string, { scroll = true, pulse = true, revealSidebar = true }: FocusOptions = {}): ReviewAdded | ReviewFailure {
    const item = allReviews().find((entry) => entry.id === id);

    if (!item) return notFound(id);

    if (item.status !== 'open' && filter === 'open') filter = 'all';
    activeId = item.id;

    if (revealSidebar) ui.set({ review: true, read: false });
    render();
    const card = panel.querySelector(`.review-card[data-id="${CSS.escape(item.id)}"]`);
    card?.scrollIntoView({ block: 'nearest' });

    if (item.scope !== 'document' && item.anchor && !item.anchor.detached) {
      if (scroll) scrollToAnchor(item.anchor);

      if (pulse) decor.pulseReview(item.id, 'focus');
    }

    return { ok: true, review: item };
  }

  function buildItemFromParams(params: CliReviewParams, defaultKind: ReviewKind = 'comment'): ReviewAdded | ReviewFailure {
    const rawKind = params.kind ?? (params.general ? 'general' : defaultKind);
    const kind = KINDS.find((known) => known === rawKind);
    const author = isText(params.author) ? params.author.trim() : '';
    const body = isText(params.body) ? params.body.trim() : '';
    const now = Date.now();

    if (kind === 'general') {
      if (!body) return { ok: false, code: 'missing_body', error: 'Comment body cannot be empty.' };

      const item: ReviewItem = {
        id: newReviewId(),
        kind: 'general',
        scope: 'document',
        body,
        status: 'open',
        createdAt: now,
      };

      if (author) item.author = author;

      return { ok: true, review: item };
    }

    if (kind === 'comment') {
      if (!body) return { ok: false, code: 'missing_body', error: 'Comment body cannot be empty.' };
      const resolved = resolveAnchor(editor.blocks, anchorOptionsOf(params));

      if (!resolved.ok) return resolved;

      const item: ReviewItem = {
        id: newReviewId(),
        kind: 'comment',
        scope: resolved.scope,
        body,
        status: 'open',
        anchor: resolved.anchor,
        createdAt: now,
      };

      if (author) item.author = author;

      return { ok: true, review: item };
    }

    if (kind === 'suggestion') {
      const replace = params.replace;

      if (!isText(replace)) {
        return { ok: false, code: 'missing_replace', error: 'Suggestion requires replacement text (`replace`).' };
      }

      const resolved = resolveAnchor(editor.blocks, anchorOptionsOf(params));

      if (!resolved.ok) return resolved;

      if (replace === resolved.anchor.quote) {
        return { ok: false, code: 'no_change', error: 'Replacement text is identical to the quoted text.' };
      }

      const item: ReviewItem = {
        id: newReviewId(),
        kind: 'suggestion',
        scope: resolved.scope,
        body,
        suggestion: replace,
        status: 'open',
        anchor: resolved.anchor,
        createdAt: now,
      };

      if (author) item.author = author;

      return { ok: true, review: item };
    }

    return { ok: false, code: 'invalid_kind', error: `Unsupported review kind: ${String(rawKind)}` };
  }

  function addComment(params: CliReviewParams = {}, { reveal = true, pulse = true }: RevealOptions = {}): ReviewAdded | ReviewFailure {
    const built = buildItemFromParams(params, params.general ? 'general' : 'comment');

    if (!built.ok) return built;
    const item = built.review;
    arrivedIds.add(item.id);
    activeId = item.id;
    editor.setReviews([...allReviews(), item]);

    if (reveal) ui.set({ review: true, read: false });
    render();

    if (pulse && item.anchor) decor.pulseReview(item.id, 'arrive');

    return { ok: true, review: item };
  }

  function addSuggestion(params: CliReviewParams = {}, { reveal = true, pulse = true }: RevealOptions = {}): ReviewAdded | ReviewFailure {
    const built = buildItemFromParams({ ...params, kind: 'suggestion' }, 'suggestion');

    if (!built.ok) return built;
    const item = built.review;
    arrivedIds.add(item.id);
    activeId = item.id;
    editor.setReviews([...allReviews(), item]);

    if (reveal) ui.set({ review: true, read: false });
    render();

    if (pulse && item.anchor) decor.pulseReview(item.id, 'arrive');

    return { ok: true, review: item };
  }

  /** `items` is the CLI's array, each entry already decoded: null marks one that is not an object. */
  function addBatch(items: readonly (CliReviewParams | null)[] | null, { reveal = true, pulse = true }: RevealOptions = {}): ReviewBatchResult {
    if (!items || items.length === 0) {
      return { ok: false, code: 'empty_batch', error: 'Batch expects a non-empty JSON array of review items.' };
    }

    const created: ReviewItem[] = [];
    const baseTime = Date.now();

    for (let i = 0; i < items.length; i += 1) {
      const spec = items[i];

      if (!spec) {
        return { ok: false, code: 'invalid_item', error: `Batch item ${i} must be an object.`, index: i };
      }

      const inferredKind = spec.kind ?? (spec.replace !== undefined ? 'suggestion' : spec.general ? 'general' : 'comment');
      const built = buildItemFromParams({ ...spec, kind: inferredKind });

      if (!built.ok) {
        return { ...built, index: i, error: `Batch item ${i}: ${built.error}` };
      }

      built.review.createdAt = baseTime + i;
      created.push(built.review);
    }

    for (const item of created) arrivedIds.add(item.id);
    activeId = created[0].id;
    editor.setReviews([...allReviews(), ...created]);

    if (reveal) ui.set({ review: true, read: false });
    render();

    if (pulse) {
      for (const item of created) {
        if (item.anchor) decor.pulseReview(item.id, 'arrive');
      }
    }

    return { ok: true, reviews: created, count: created.length };
  }

  function nextOpenAfter(removedId: string): string | null {
    const { flat } = orderedVisible('open');
    const idx = flat.findIndex((item) => item.id === removedId);
    const remaining = flat.filter((item) => item.id !== removedId);

    if (!remaining.length) return null;

    return remaining[Math.min(Math.max(0, idx), remaining.length - 1)].id;
  }

  function applySuggestion(id: string | null = activeId): ReviewStatusChange | ReviewFailure {
    const item = allReviews().find((entry) => entry.id === id);

    if (!item) return notFound(id);
    // One guard for every scope: the text under the anchor must still be exactly what the
    // suggestion was made against, or it is refused rather than overwriting an edit (B2, B7).
    const guard = canApplySuggestion(item, editor.blocks);

    if (!guard.ok) return guard;
    // The guard's block is the anchor's block: it passed, so the item is anchored there.
    const { block: blockIndex, start: startOffset, end: endOffset } = guard;

    const prevAnchor = item.anchor ? { ...item.anchor } : null;
    const replacement = item.suggestion ?? '';
    const prevBlocks = editor.blocks;
    const nextActive = nextOpenAfter(item.id);
    // Set inside the change below; a holder, since TS does not see a closure assign a `let`.
    const landed: LandedCaret = { caret: null };

    editor.change(
      'review-apply',
      (draft) => {
        const cut = deleteRange(draft.blocks, { block: blockIndex, offset: startOffset }, { block: blockIndex, offset: endOffset });
        const placed = insertText(cut.blocks, cut.caret, replacement);
        draft.blocks = placed.blocks;
        landed.caret = placed.caret;
        draft.selection = { start: placed.caret };
        const remapped = remapReviews(draft.reviews, prevBlocks, placed.blocks);
        draft.reviews = remapped.map((entry) => (entry.id === item.id ? transitionReview(entry, { type: 'apply' }) : entry));
      },
      {
        meta: {
          label: 'review-apply',
          reviewApply: { id: item.id, prevStatus: item.status, prevAnchor },
        },
      },
    );

    activeId = nextActive;
    render();
    decor.draw();
    const landedCaret = landed.caret;
    const appliedEnd = landedCaret && landedCaret.block === blockIndex ? landedCaret.offset : startOffset + replacement.length;
    decor.flashAppliedRange({ block: blockIndex, start: startOffset, end: appliedEnd, scope: item.scope });

    return { ok: true, id: item.id, status: 'applied' };
  }

  function resolveItem(id: string | null = activeId): ReviewStatusChange | ReviewFailure {
    const item = allReviews().find((entry) => entry.id === id);

    if (!item) return notFound(id);
    const nextActive = activeId === item.id ? nextOpenAfter(item.id) : activeId;
    editor.setReviews(allReviews().map((entry): ReviewItem => (entry.id === item.id ? { ...entry, status: 'resolved' } : entry)));
    activeId = nextActive;
    render();

    return { ok: true, id: item.id, status: 'resolved' };
  }

  function deleteItem(id: string): ReviewDeleted | ReviewFailure {
    const exists = allReviews().some((entry) => entry.id === id);

    if (!exists) return notFound(id);
    const nextActive = activeId === id ? nextOpenAfter(id) : activeId;
    editor.setReviews(allReviews().filter((entry) => entry.id !== id));
    activeId = nextActive;
    render();

    return { ok: true, id, deleted: true };
  }

  function clear({ resolvedOnly = false }: { resolvedOnly?: boolean } = {}): ReviewCleared {
    const prev = allReviews();
    const next = resolvedOnly ? prev.filter((item) => item.status === 'open') : [];
    const removed = prev.length - next.length;

    if (removed > 0) editor.setReviews(next);

    if (activeId && !next.some((item) => item.id === activeId)) activeId = null;
    render();

    return { ok: true, removed, remaining: next.length };
  }

  function step(delta: number): boolean {
    const openItems = orderedVisible('open').flat;
    const pool = openItems.length ? openItems : orderedVisible('all').flat;

    if (!pool.length) return false;
    const current = pool.findIndex((item) => item.id === activeId);
    const nextIndex = current < 0 ? (delta > 0 ? 0 : pool.length - 1) : (current + delta + pool.length) % pool.length;

    return focusItem(pool[nextIndex].id).ok;
  }

  function canApplyActive(): boolean {
    const item = allReviews().find((entry) => entry.id === activeId);

    return Boolean(item && canApplySuggestion(item, editor.blocks).ok);
  }

  function canResolveActive(): boolean {
    const item = allReviews().find((entry) => entry.id === activeId);

    return Boolean(item && item.status === 'open');
  }

  // --- sidebar DOM events ---------------------------------------------------------------------

  for (const btn of filterButtons) {
    btn.addEventListener('click', () => {
      const next = btn.dataset.filter === 'all' ? 'all' : 'open';

      if (next === filter) return;
      filter = next;
      render();
    });
  }

  clearButton.addEventListener('click', () => {
    clear({ resolvedOnly: false });
  });

  // Keep editor focus intact when pressing buttons inside the sidebar header/actions.
  panel.addEventListener('mousedown', (event) => {
    if (closestTo(event.target, 'button')) event.preventDefault();
  });

  bodyEl.addEventListener('click', (event) => {
    const actionBtn = closestTo(event.target, 'button[data-action]');
    const card = closestTo(event.target, '.review-card');

    if (!card) return;
    const id = card.dataset.id;

    // Every card is built with its data-id (buildCard).
    if (id === undefined) return;

    if (actionBtn) {
      event.stopPropagation();

      if (actionBtn.dataset.action === 'apply') applySuggestion(id);
      else if (actionBtn.dataset.action === 'resolve') resolveItem(id);

      return;
    }

    focusItem(id, { scroll: true, pulse: true, revealSidebar: false });
  });

  bodyEl.addEventListener('mouseover', (event) => {
    const card = closestTo(event.target, '.review-card');
    const id = card?.dataset.id ?? null;

    if (id !== hoveredId) {
      hoveredId = id;
      syncDecor();
    }
  });

  bodyEl.addEventListener('mouseleave', () => {
    if (hoveredId !== null) {
      hoveredId = null;
      syncDecor();
    }
  });

  // --- in-text highlight click-to-sync (non-blocking) ----------------------------------------

  decor.onReviewInteract({
    onClick: (id) => {
      if (ui.get('read')) return;
      focusItem(id, { scroll: false, pulse: true, revealSidebar: true });
    },
    onHover: (id) => {
      if (id !== hoveredId) {
        hoveredId = id;
        syncDecor();
      }
    },
  });

  let pointerDown: PointerPoint | null = null;
  editor.root.addEventListener('mousedown', (event) => {
    if (event.button !== 0) return;
    pointerDown = { x: event.clientX, y: event.clientY };
  });

  editor.root.addEventListener('click', (event) => {
    const down = pointerDown;
    pointerDown = null;

    if (ui.get('read') || event.detail > 1) return;

    if (down && Math.hypot(event.clientX - down.x, event.clientY - down.y) > 4) return;
    const sel = editor.selection();

    if (sel && !sel.collapsed) return;

    const openInline: { id: string; anchor: ReviewAnchor }[] = [];

    for (const item of allReviews()) {
      if (item.status === 'open' && item.scope === 'inline' && item.anchor && !item.anchor.detached) {
        openInline.push({ id: item.id, anchor: item.anchor });
      }
    }

    if (!openInline.length) return;

    const pos = editor.positionFromPoint(event.clientX, event.clientY);

    if (!pos) return;

    const hits = openInline
      .filter((item) => item.anchor.block === pos.block && pos.offset >= item.anchor.start && pos.offset <= item.anchor.end)
      .sort((a, b) => a.anchor.end - a.anchor.start - (b.anchor.end - b.anchor.start));

    if (!hits.length) return;

    // Focus the corresponding card without blocking normal cursor placement.
    focusItem(hits[0].id, { scroll: false, pulse: false, revealSidebar: ui.get('review') });
  });

  // --- mutual exclusion & state listeners -----------------------------------------------------

  ui.on((flags, patch) => {
    if (patch.review === true && flags.overflow) ui.set({ overflow: false });
    else if (patch.overflow === true && flags.review) ui.set({ review: false });
    toggle.setAttribute('aria-pressed', String(Boolean(flags.review)));
  });

  editor.on('change', ({ label }) => {
    if (label === 'load') {
      activeId = null;
      hoveredId = null;
      filter = 'open';
      arrivedIds.clear();
    }

    render();
  });

  // --- commands -------------------------------------------------------------------------------

  commands.register('review', () => {
    if (ui.get('review') && ui.get('read')) ui.set({ read: false });
    else ui.set({ review: !ui.get('review'), read: false });
  });
  toggle.addEventListener('click', () => commands.run('review'));

  commands.register('review.next', () => step(1), {
    enabled: () => allReviews().length > 0,
  });
  commands.register('review.previous', () => step(-1), {
    enabled: () => allReviews().length > 0,
  });
  commands.register('review.apply', () => applySuggestion(activeId), {
    enabled: canApplyActive,
  });
  commands.register('review.resolve', () => resolveItem(activeId), {
    enabled: canResolveActive,
  });

  // --- read & review-only CLI bridge handlers -------------------------------------------------

  function documentStats(): DocumentStats {
    let words = 0;
    let chars = 0;

    for (const block of editor.blocks) {
      words += countWords(textOf(block));
      chars += lengthOf(block);
    }

    return { words, chars };
  }

  native.answer('cli.windowInfo', () => {
    const { words, chars } = documentStats();

    return { words, chars, reviewCount: counts().open };
  });

  native.answer('cli.doc.read', () => {
    const state = editor.getState();
    const { words, chars } = documentStats();

    const blocks = editor.blocks.map((block, index) => {
      const text = textOf(block);
      const entry: DocReadBlock = { index, kind: block.kind, text, length: text.length };

      if (block.kind === 'h') entry.level = block.level;

      return entry;
    });

    return {
      text: plainText(state, { withoutGhost: true, headingMarker: false, markdown: false }),
      markdown: plainText(state, { withoutGhost: true, headingMarker: true, markdown: true }),
      blocks,
      selection: editor.selection(),
      ui: {
        read: Boolean(ui.get('read')),
        alternates: Boolean(ui.get('alternates')),
        panel: Boolean(ui.get('panel')),
        overflow: Boolean(ui.get('overflow')),
        review: Boolean(ui.get('review')),
        lab: Boolean(ui.get('lab')),
        source: Boolean(ui.get('source')),
        vim: Boolean(ui.get('vim')),
      },
      counts: { words, chars },
      reviewCount: counts().open,
    };
  });

  native.answer('cli.review.list', ({ status = 'all' } = {}) => {
    const mode = status === 'open' ? 'open' : 'all';
    const { general, anchored } = partitionReviews(allReviews(), { status: mode });

    return {
      reviews: [...general, ...anchored],
      counts: counts(),
      open: Boolean(ui.get('review')),
      activeId,
    };
  });

  native.answer('cli.review.comment', (params = {}) => addComment(params, { reveal: true, pulse: true }));
  native.answer('cli.review.suggest', (params = {}) => addSuggestion(params, { reveal: true, pulse: true }));
  native.answer('cli.review.batch', ({ items } = {}) =>
    addBatch(isJsonArray(items) ? items.map(specOf) : null, { reveal: true, pulse: true }),
  );
  // A truthy non-string ID cannot match any item; String() keeps its not_found message.
  native.answer('cli.review.focus', ({ id } = {}) => {
    if (!id) return missingId('focus');

    return focusItem(String(id), { scroll: true, pulse: true, revealSidebar: true });
  });
  native.answer('cli.review.resolve', ({ id } = {}) => {
    if (!id) return missingId('resolve');

    return resolveItem(String(id));
  });
  native.answer('cli.review.delete', ({ id } = {}) => {
    if (!id) return missingId('delete');

    return deleteItem(String(id));
  });
  native.answer('cli.review.clear', ({ resolvedOnly = false } = {}) => clear({ resolvedOnly: Boolean(resolvedOnly) }));
  native.answer('cli.review.open', () => {
    open();

    return { ok: true, open: true };
  });
  native.answer('cli.review.close', () => {
    close();

    return { ok: true, open: false };
  });

  render();

  return {
    open,
    close,
    isOpen: () => Boolean(ui.get('review')),
    list: ({ status = 'all' } = {}) => {
      const { general, anchored } = partitionReviews(allReviews(), { status });

      return [...general, ...anchored];
    },
    counts,
    activeId: () => activeId,
    comment: addComment,
    suggest: addSuggestion,
    batch: addBatch,
    focus: focusItem,
    apply: applySuggestion,
    resolve: resolveItem,
    delete: deleteItem,
    clear,
    next: () => step(1),
    previous: () => step(-1),
  };
}
