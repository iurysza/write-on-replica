// Custom editorial selection layer painted inside #underlay so multi-paragraph and
// Vim Visual Line selections render as a unified padded frame with a left margin rail
// (Option A), while partial/inline selections render as snug merged rounded pills.
// Native DOM selection remains active underneath for copy, paste, drag, and commands.

import { lengthOf } from '../doc/blocks.ts';
import type { Block } from '../types/doc.ts';
import type { Editor, EditorSelection } from './editor.ts';

export interface LineRect {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/** A box `Range.getClientRects()` reports, or anything shaped like one. */
type ClientRectLike = Pick<DOMRectReadOnly, 'left' | 'right' | 'top' | 'bottom' | 'width' | 'height'>;

export interface SelectionPainter {
  paint(): void;
  clear(): void;
  setScale(next: number): void;
}

type SelectionLike = Pick<EditorSelection, 'start' | 'end' | 'collapsed'>;

/**
 * Tells whether `selection` should render as the unified editorial frame (Option A) rather
 * than snug per-line inline pills. True for Vim Visual Line (`V`) and full-paragraph spans
 * (e.g. `Cmd+A` or selecting from offset 0 through the end of a later paragraph).
 */
export function isBlockwiseSelection(selection: SelectionLike | null | undefined, blocks: readonly Block[] | null | undefined, { linewise = false }: { linewise?: boolean } = {}): boolean {
  if (!selection || !blocks?.length) return false;

  if (linewise) return true;

  if (selection.collapsed) return false;
  const { start, end } = selection;

  if (start.offset !== 0 || end.block <= start.block) return false;
  const endBlock = blocks[end.block];

  if (!endBlock) return false;

  if (end.offset === 0) return true;

  return end.offset >= lengthOf(endBlock);
}

/**
 * Inclusive `{ firstBlock, lastBlock }` indices covered by a blockwise selection.
 * In Visual Line (`V`) mode, trailing blank lines stay inside the frame so the Vim caret
 * never hangs orphaned below it; for non-linewise selections ending at `{ block: k, offset: 0 }`,
 * the trailing unselected block `k` is excluded.
 */
export function blockwiseSpan(
  selection: Pick<EditorSelection, 'start' | 'end'> | null | undefined,
  blocks: readonly Block[] | null | undefined,
  { linewise = false }: { linewise?: boolean } = {},
): { firstBlock: number; lastBlock: number } | null {
  if (!selection || !blocks?.length) return null;
  const maxIndex = blocks.length - 1;
  const firstBlock = Math.max(0, Math.min(maxIndex, selection.start.block));
  let lastBlock = Math.max(firstBlock, Math.min(maxIndex, selection.end.block));

  if (!linewise && selection.end.offset === 0 && lastBlock > firstBlock) {
    lastBlock -= 1;
  }

  return { firstBlock, lastBlock };
}

/**
 * Merges raw `Range.getClientRects()` boxes that lie on the same visual line into one clean
 * rectangle per line, removing mid-line inline-span seams and tiny trailing-space nubs.
 */
export function mergeLineRects(rects: Iterable<ClientRectLike | null | undefined> | null | undefined): LineRect[] {
  const merged: LineRect[] = [];

  for (const r of rects ?? []) {
    if (!r || !(r.height > 0 && r.width > 0.5)) continue;
    const mid = r.top + r.height / 2;
    const prev = merged[merged.length - 1];

    if (prev && Math.abs(mid - (prev.top + prev.bottom) / 2) <= Math.max(4, r.height * 0.35)) {
      prev.left = Math.min(prev.left, r.left);
      prev.right = Math.max(prev.right, r.right);
      prev.top = Math.min(prev.top, r.top);
      prev.bottom = Math.max(prev.bottom, r.bottom);
    } else {
      merged.push({ left: r.left, right: r.right, top: r.top, bottom: r.bottom });
    }
  }

  return merged;
}

/**
 * Mounts and drives the custom editorial selection overlay inside `layer` (`#underlay`).
 * Keeps persistent frame + rail DOM nodes so Vim keyboard steps (`Vj`, `Vk`, `Vip`) glide
 * smoothly while mouse drags track 1:1 with zero latency.
 */
export function createSelectionPainter({ layer, editor, page }: { layer: HTMLElement; editor: Editor; page: HTMLElement }): SelectionPainter {
  const frame = document.createElement('div');
  frame.className = 'sel-frame';
  const rail = document.createElement('div');
  rail.className = 'sel-rail';
  const pills = document.createElement('div');
  pills.className = 'sel-pills';
  layer.replaceChildren(frame, rail, pills);

  document.body.classList.add('has-custom-selection');

  let scale = 1;
  let dragging = false;
  let pillKey = '';

  const endDrag = () => {
    if (!dragging) return;
    dragging = false;
    layer.classList.remove('is-dragging');
  };

  editor.root.addEventListener('pointerdown', () => {
    dragging = true;
    layer.classList.add('is-dragging');
  });
  window.addEventListener('pointerup', endDrag, { passive: true });
  window.addEventListener('pointercancel', endDrag, { passive: true });
  window.addEventListener('blur', endDrag, { passive: true });

  function hideFrame() {
    frame.classList.remove('is-on');
    rail.classList.remove('is-on');
  }

  function hidePills() {
    if (!pillKey) return;
    pillKey = '';
    pills.replaceChildren();
  }

  function clear() {
    hideFrame();
    hidePills();
  }

  function paint() {
    const sel = editor.selection();
    const visualKind = document.documentElement.dataset.visualKind;
    const linewise = document.documentElement.dataset.keys === 'visual' && visualKind === 'line';

    if (!sel || (sel.collapsed && !linewise)) {
      clear();

      return;
    }

    const pageRect = page.getBoundingClientRect();

    if (isBlockwiseSelection(sel, editor.blocks, { linewise })) {
      hidePills();
      const span = blockwiseSpan(sel, editor.blocks, { linewise });

      if (!span) {
        clear();

        return;
      }

      const firstEl = editor.blockElement(span.firstBlock);
      const lastEl = editor.blockElement(span.lastBlock);

      if (!firstEl || !lastEl) {
        clear();

        return;
      }

      const firstRect = firstEl.getBoundingClientRect();
      const lastRect = lastEl.getBoundingClientRect();
      const padX = Math.round(14 * Math.min(1.25, Math.max(0.85, scale)));
      const padY = Math.round(7 * Math.min(1.25, Math.max(0.85, scale)));
      const top = firstRect.top - pageRect.top - padY;
      const height = Math.max(12, lastRect.bottom - firstRect.top + padY * 2);
      const left = -padX;
      const width = pageRect.width + padX * 2;
      const railInset = Math.min(6, Math.max(2, Math.floor(height * 0.15)));

      frame.style.left = `${left}px`;
      frame.style.top = `${top}px`;
      frame.style.width = `${width}px`;
      frame.style.height = `${height}px`;
      frame.classList.add('is-on');

      rail.style.left = `${left}px`;
      rail.style.top = `${top + railInset}px`;
      rail.style.height = `${Math.max(4, height - railInset * 2)}px`;
      rail.classList.add('is-on');

      return;
    }

    // Inline / charwise selection: snug merged rounded pills per visual line.
    hideFrame();
    const domSel = document.getSelection();

    if (!domSel || domSel.rangeCount === 0) {
      hidePills();

      return;
    }

    const range = domSel.getRangeAt(0);

    if (!editor.root.contains(range.commonAncestorContainer)) {
      hidePills();

      return;
    }

    const lines = mergeLineRects(range.getClientRects());

    if (!lines.length) {
      hidePills();

      return;
    }

    const padX = 3;
    const padY = 1.5;

    const boxes = lines.map((line) => ({
      left: Math.round((line.left - pageRect.left - padX) * 10) / 10,
      top: Math.round((line.top - pageRect.top - padY) * 10) / 10,
      width: Math.round(Math.max(8, line.right - line.left + padX * 2) * 10) / 10,
      height: Math.round(Math.max(10, line.bottom - line.top + padY * 2) * 10) / 10,
    }));

    const nextKey = boxes.map((b) => `${b.left},${b.top},${b.width},${b.height}`).join(';');

    if (nextKey === pillKey) return;
    pillKey = nextKey;

    const nodes = boxes.map((b) => {
      const div = document.createElement('div');
      div.className = 'sel-pill';
      div.style.left = `${b.left}px`;
      div.style.top = `${b.top}px`;
      div.style.width = `${b.width}px`;
      div.style.height = `${b.height}px`;

      return div;
    });

    pills.replaceChildren(...nodes);
  }

  return {
    paint,
    clear,
    setScale(next: number) {
      scale = next;
      paint();
    },
  };
}
