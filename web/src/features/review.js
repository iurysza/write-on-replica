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
  blockTextOf,
} from '../doc/review.js';
import { deleteRange, insertText, lengthOf, textOf } from '../doc/blocks.js';
import { plainText } from '../doc/format.js';
import { countWords } from '../doc/text.js';

const SCROLL_EDGE = 124;

function clipQuote(text, max = 34) {
  const flat = String(text ?? '').replace(/\s+/g, ' ').trim();
  return flat.length <= max ? flat : `${flat.slice(0, max - 1)}…`;
}

function reducedMotion() {
  return Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
}

export function createReview({ editor, ui, decor, commands, native }) {
  const panel = document.getElementById('review');
  const toggle = document.getElementById('toggle-review');
  const badge = toggle.querySelector('.badge');
  const countPill = panel.querySelector('.review-count');
  const filterWrap = panel.querySelector('.review-filter');
  const filterButtons = [...panel.querySelectorAll('.review-filter-btn')];
  const clearButton = panel.querySelector('.review-clear');
  const bodyEl = panel.querySelector('.review-body');
  const emptyEl = panel.querySelector('.review-empty');
  const generalSection = panel.querySelector('.review-section[data-section="general"]');
  const generalList = generalSection.querySelector('.review-list');
  const anchoredSection = panel.querySelector('.review-section[data-section="anchored"]');
  const anchoredList = anchoredSection.querySelector('.review-list');
  const scroller = document.getElementById('scroll');

  let activeId = null;
  let hoveredId = null;
  let filter = 'open'; // 'open' | 'all'
  const arrivedIds = new Set();

  // --- helpers --------------------------------------------------------------------------------

  function allReviews() {
    return editor.reviews ?? [];
  }

  function counts() {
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

  function paragraphIndexMap() {
    const map = new Map();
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

  function orderedVisible(mode = filter) {
    const { general, anchored } = partitionReviews(allReviews(), { status: mode });
    return { general, anchored, flat: [...general, ...anchored] };
  }

  function syncDecor() {
    decor.setReviewState({ activeId, hoveredId });
  }

  function scrollToAnchor(anchor) {
    if (!anchor || anchor.detached) return;
    const blockEl = editor.blockElement(anchor.block);
    if (!blockEl) return;
    let rect = null;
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

  function buildDiffElement(before, after) {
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

  function buildCard(item, paraMap) {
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
        applyBtn.disabled = Boolean(item.anchor?.detached);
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

  function render() {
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
    emptyEl.textContent = stats.total === 0 ? 'No review notes yet' : 'No open review notes';

    generalList.replaceChildren(...general.map((item) => buildCard(item, paraMap)));
    anchoredList.replaceChildren(...anchored.map((item) => buildCard(item, paraMap)));

    // Arrival animation plays once per newly added item.
    if (arrivedIds.size > 0) arrivedIds.clear();
    syncDecor();
  }

  // --- operations -----------------------------------------------------------------------------

  function open() {
    ui.set({ review: true, read: false });
  }

  function close() {
    ui.set({ review: false });
  }

  function focusItem(id, { scroll = true, pulse = true, revealSidebar = true } = {}) {
    const item = allReviews().find((entry) => entry.id === id);
    if (!item) return { ok: false, code: 'not_found', error: `Review item "${id}" was not found.` };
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

  function buildItemFromParams(params, defaultKind = 'comment') {
    const kind = params.kind ?? (params.general ? 'general' : defaultKind);
    const author = typeof params.author === 'string' ? params.author.trim() : '';
    const body = typeof params.body === 'string' ? params.body.trim() : '';
    const now = Date.now();

    if (kind === 'general') {
      if (!body) return { ok: false, code: 'missing_body', error: 'Comment body cannot be empty.' };
      const item = {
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
      const resolved = resolveAnchor(editor.blocks, {
        block: params.block ?? null,
        quote: params.quote ?? null,
        occurrence: params.occurrence ?? null,
      });
      if (!resolved.ok) return resolved;
      const item = {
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
      if (typeof params.replace !== 'string') {
        return { ok: false, code: 'missing_replace', error: 'Suggestion requires replacement text (`replace`).' };
      }
      const resolved = resolveAnchor(editor.blocks, {
        block: params.block ?? null,
        quote: params.quote ?? null,
        occurrence: params.occurrence ?? null,
      });
      if (!resolved.ok) return resolved;
      if (params.replace === resolved.anchor.quote) {
        return { ok: false, code: 'no_change', error: 'Replacement text is identical to the quoted text.' };
      }
      const item = {
        id: newReviewId(),
        kind: 'suggestion',
        scope: resolved.scope,
        body,
        suggestion: params.replace,
        status: 'open',
        anchor: resolved.anchor,
        createdAt: now,
      };
      if (author) item.author = author;
      return { ok: true, review: item };
    }

    return { ok: false, code: 'invalid_kind', error: `Unsupported review kind: ${String(kind)}` };
  }

  function addComment(params = {}, { reveal = true, pulse = true } = {}) {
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

  function addSuggestion(params = {}, { reveal = true, pulse = true } = {}) {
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

  function addBatch(items, { reveal = true, pulse = true } = {}) {
    if (!Array.isArray(items) || items.length === 0) {
      return { ok: false, code: 'empty_batch', error: 'Batch expects a non-empty JSON array of review items.' };
    }
    const created = [];
    const baseTime = Date.now();
    for (let i = 0; i < items.length; i += 1) {
      const spec = items[i];
      if (!spec || typeof spec !== 'object' || Array.isArray(spec)) {
        return { ok: false, code: 'invalid_item', error: `Batch item ${i} must be an object.`, index: i };
      }
      const inferredKind = spec.kind ?? (spec.replace !== undefined ? 'suggestion' : spec.general ? 'general' : 'comment');
      const built = buildItemFromParams({ ...spec, kind: inferredKind }, inferredKind);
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

  function nextOpenAfter(removedId) {
    const { flat } = orderedVisible('open');
    const idx = flat.findIndex((item) => item.id === removedId);
    const remaining = flat.filter((item) => item.id !== removedId);
    if (!remaining.length) return null;
    return remaining[Math.min(Math.max(0, idx), remaining.length - 1)].id;
  }

  function applySuggestion(id = activeId) {
    const item = allReviews().find((entry) => entry.id === id);
    if (!item) return { ok: false, code: 'not_found', error: `Review item "${id}" was not found.` };
    if (item.kind !== 'suggestion') {
      return { ok: false, code: 'not_suggestion', error: `Review item "${id}" is not a suggestion.` };
    }
    if (item.status !== 'open') {
      return { ok: false, code: 'not_open', error: `Suggestion "${id}" is already ${item.status}.` };
    }
    if (!item.anchor || item.anchor.detached) {
      return { ok: false, code: 'detached', error: `Suggestion "${id}" is detached from the document text.` };
    }
    const block = editor.blocks[item.anchor.block];
    if (!block) {
      return { ok: false, code: 'detached', error: `Suggestion "${id}" anchor block no longer exists.` };
    }
    const startOffset = item.scope === 'paragraph' ? 0 : item.anchor.start;
    const endOffset = item.scope === 'paragraph' ? lengthOf(block) : item.anchor.end;
    if (item.scope === 'inline') {
      const currentSlice = blockTextOf(block).slice(startOffset, endOffset);
      if (currentSlice !== item.anchor.quote) {
        return { ok: false, code: 'detached', error: `Anchored text for "${id}" no longer matches.` };
      }
    }

    const prevAnchor = { ...item.anchor };
    const replacement = item.suggestion ?? '';
    const blockIndex = item.anchor.block;
    const prevBlocks = editor.blocks;
    const nextActive = nextOpenAfter(item.id);
    let landedCaret = null;

    editor.change(
      'review-apply',
      (draft) => {
        const cut = deleteRange(draft.blocks, { block: blockIndex, offset: startOffset }, { block: blockIndex, offset: endOffset });
        const placed = insertText(cut.blocks, cut.caret, replacement);
        draft.blocks = placed.blocks;
        landedCaret = placed.caret;
        draft.selection = { start: placed.caret };
        const remapped = remapReviews(draft.reviews, prevBlocks, placed.blocks);
        draft.reviews = remapped.map((entry) => (entry.id === item.id ? { ...entry, status: 'applied' } : entry));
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
    const appliedEnd = landedCaret && landedCaret.block === blockIndex ? landedCaret.offset : startOffset + replacement.length;
    decor.flashAppliedRange({ block: blockIndex, start: startOffset, end: appliedEnd, scope: item.scope });
    return { ok: true, id: item.id, status: 'applied' };
  }

  function resolveItem(id = activeId) {
    const item = allReviews().find((entry) => entry.id === id);
    if (!item) return { ok: false, code: 'not_found', error: `Review item "${id}" was not found.` };
    const nextActive = activeId === item.id ? nextOpenAfter(item.id) : activeId;
    editor.setReviews(allReviews().map((entry) => (entry.id === item.id ? { ...entry, status: 'resolved' } : entry)));
    activeId = nextActive;
    render();
    return { ok: true, id: item.id, status: 'resolved' };
  }

  function deleteItem(id) {
    const exists = allReviews().some((entry) => entry.id === id);
    if (!exists) return { ok: false, code: 'not_found', error: `Review item "${id}" was not found.` };
    const nextActive = activeId === id ? nextOpenAfter(id) : activeId;
    editor.setReviews(allReviews().filter((entry) => entry.id !== id));
    activeId = nextActive;
    render();
    return { ok: true, id, deleted: true };
  }

  function clear({ resolvedOnly = false } = {}) {
    const prev = allReviews();
    const next = resolvedOnly ? prev.filter((item) => item.status === 'open') : [];
    const removed = prev.length - next.length;
    if (removed > 0) editor.setReviews(next);
    if (activeId && !next.some((item) => item.id === activeId)) activeId = null;
    render();
    return { ok: true, removed, remaining: next.length };
  }

  function step(delta) {
    const openItems = orderedVisible('open').flat;
    const pool = openItems.length ? openItems : orderedVisible('all').flat;
    if (!pool.length) return false;
    const current = pool.findIndex((item) => item.id === activeId);
    const nextIndex = current < 0 ? (delta > 0 ? 0 : pool.length - 1) : (current + delta + pool.length) % pool.length;
    return focusItem(pool[nextIndex].id).ok;
  }

  function canApplyActive() {
    const item = allReviews().find((entry) => entry.id === activeId);
    return Boolean(item && item.kind === 'suggestion' && item.status === 'open' && item.anchor && !item.anchor.detached);
  }

  function canResolveActive() {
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
    if (event.target.closest('button')) event.preventDefault();
  });

  bodyEl.addEventListener('click', (event) => {
    const actionBtn = event.target.closest('button[data-action]');
    const card = event.target.closest('.review-card');
    if (!card) return;
    const id = card.dataset.id;
    if (actionBtn) {
      event.stopPropagation();
      if (actionBtn.dataset.action === 'apply') applySuggestion(id);
      else if (actionBtn.dataset.action === 'resolve') resolveItem(id);
      return;
    }
    focusItem(id, { scroll: true, pulse: true, revealSidebar: false });
  });

  bodyEl.addEventListener('mouseover', (event) => {
    const card = event.target.closest('.review-card');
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

  let pointerDown = null;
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

    const openInline = allReviews().filter(
      (item) => item.status === 'open' && item.scope === 'inline' && item.anchor && !item.anchor.detached,
    );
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

  function documentStats() {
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
      const entry = { index, kind: block.kind, text, length: text.length };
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
  native.answer('cli.review.batch', (params = {}) => addBatch(params.items, { reveal: true, pulse: true }));
  native.answer('cli.review.focus', ({ id } = {}) => {
    if (!id) return { ok: false, code: 'missing_id', error: 'Provide a review ID to focus.' };
    return focusItem(id, { scroll: true, pulse: true, revealSidebar: true });
  });
  native.answer('cli.review.resolve', ({ id } = {}) => {
    if (!id) return { ok: false, code: 'missing_id', error: 'Provide a review ID to resolve.' };
    return resolveItem(id);
  });
  native.answer('cli.review.delete', ({ id } = {}) => {
    if (!id) return { ok: false, code: 'missing_id', error: 'Provide a review ID to delete.' };
    return deleteItem(id);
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
