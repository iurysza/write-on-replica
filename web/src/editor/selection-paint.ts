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

/** A box `Range.getClientRects()` reports, or anything typed with those coordinates. */
export type ClientRectBox = Pick<DOMRectReadOnly, 'left' | 'right' | 'top' | 'bottom' | 'width' | 'height'>;

export type InlineSelectionKind = 'single' | 'multiline';

export interface PillCorners {
  topLeft: number;
  topRight: number;
  bottomRight: number;
  bottomLeft: number;
}

export interface InlinePillBox {
  left: number;
  top: number;
  width: number;
  height: number;
  corners: PillCorners;
}

export interface InlinePillLayout {
  kind: InlineSelectionKind;
  boxes: InlinePillBox[];
}

/** A text node (real DOM `Text` or test stub) with character data. */
export interface MeasurableTextNode {
  readonly data: string;
}

/** Range endpoints and intersection check used to clamp text nodes into sub-ranges. */
export interface TextSelectionRange<TNode extends MeasurableTextNode = Text> {
  readonly startContainer: Node | TNode;
  readonly startOffset: number;
  readonly endContainer: Node | TNode;
  readonly endOffset: number;
  intersectsNode(node: TNode): boolean;
}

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
 * Walks `textNodes` intersecting `range`, clamps each node to `[startOffset, endOffset]`,
 * measures each clamped text sub-range via `measure`, and filters out zero-area boxes.
 * Measuring text-node sub-ranges prevents WebKit from leaking full-width `<p>` container
 * boxes and blank `<p><br></p>` bars into multi-paragraph selections.
 */
export function collectTextRangeRects<TNode extends MeasurableTextNode>(
  textNodes: Iterable<TNode>,
  range: TextSelectionRange<NoInfer<TNode>>,
  measure: (node: TNode, startOffset: number, endOffset: number) => Iterable<ClientRectBox | null | undefined>,
): ClientRectBox[] {
  const collected: ClientRectBox[] = [];

  for (const node of textNodes) {
    const len = node.data.length;

    if (len === 0 || !range.intersectsNode(node)) continue;
    const rawStart = node === range.startContainer ? range.startOffset : 0;
    const rawEnd = node === range.endContainer ? range.endOffset : len;
    const startOffset = Math.max(0, Math.min(len, rawStart));
    const endOffset = Math.max(0, Math.min(len, rawEnd));

    if (endOffset <= startOffset) continue;

    for (const rect of measure(node, startOffset, endOffset)) {
      if (rect && rect.height > 0 && rect.width > 0.5) {
        collected.push(rect);
      }
    }
  }

  return collected;
}

/**
 * Merges raw `Range.getClientRects()` boxes that lie on the same visual line into one clean
 * rectangle per line, removing mid-line inline-span seams and tiny trailing-space nubs.
 */
export function mergeLineRects(rects: Iterable<ClientRectBox | null | undefined> | null | undefined): LineRect[] {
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
 * Classifies merged visual line rects as either a single-line snug pill or a multi-line
 * continuous highlight, computing page-relative coordinates and outer corner radii.
 * Consecutive overlapping lines share an exact integer-pixel seam so adjacent wrapped lines
 * read as one continuous wash with zero double-opacity overlap and zero internal slits.
 */
export function layoutInlinePills(
  lines: readonly LineRect[],
  origin: { left: number; top: number },
): InlinePillLayout {
  if (lines.length === 0) {
    return { kind: 'single', boxes: [] };
  }

  if (lines.length === 1) {
    const line = lines[0];

    if (!line) return { kind: 'single', boxes: [] };
    const padX = 3;
    const padY = 1.5;

    return {
      kind: 'single',
      boxes: [
        {
          left: Math.round((line.left - origin.left - padX) * 10) / 10,
          top: Math.round((line.top - origin.top - padY) * 10) / 10,
          width: Math.round(Math.max(8, line.right - line.left + padX * 2) * 10) / 10,
          height: Math.round(Math.max(10, line.bottom - line.top + padY * 2) * 10) / 10,
          corners: { topLeft: 5, topRight: 5, bottomRight: 5, bottomLeft: 5 },
        },
      ],
    };
  }

  const padX = 3;
  const radius = 4;

  // Compute integer-pixel horizontal and outer vertical bounds first so flush neighbors can
  // share an exact integer CSS pixel boundary with zero subpixel anti-aliasing seams.
  const rects = lines.map((line) => {
    const left = Math.round(line.left - origin.left - padX);
    const width = Math.max(8, Math.round(line.right - line.left + padX * 2));
    const lineHeight = line.bottom - line.top;
    const outerPadY = Math.min(4, Math.max(2, Math.round(lineHeight * 0.14)));

    return {
      left,
      right: left + width,
      top: Math.round(line.top - origin.top - outerPadY),
      bottom: Math.round(line.bottom - origin.top + outerPadY),
      rawTop: line.top - origin.top,
      rawBottom: line.bottom - origin.top,
      rawHeight: lineHeight,
    };
  });

  const touchBelow: boolean[] = rects.map(() => false);

  for (let i = 0; i < rects.length - 1; i += 1) {
    const curr = rects[i];
    const next = rects[i + 1];

    if (!curr || !next) continue;
    const gap = next.rawTop - curr.rawBottom;
    const overlapX = Math.min(curr.right, next.right) - Math.max(curr.left, next.left);

    // Consecutive visual lines (wrapped or adjacent paragraphs) sit well under one glyph
    // height apart; blank <p><br></p> separators leave a gap wider than a full line.
    if (gap <= Math.max(curr.rawHeight, next.rawHeight) * 0.9 && overlapX >= 2) {
      touchBelow[i] = true;
      const seam = Math.round((curr.rawBottom + next.rawTop) / 2);
      curr.bottom = seam;
      next.top = seam;
    }
  }

  const cornerRadius = (overhang: number): number => (overhang >= 3 ? Math.min(radius, Math.floor(overhang)) : 0);

  const boxes: InlinePillBox[] = rects.map((box, i) => {
    const prev = i > 0 && touchBelow[i - 1] ? rects[i - 1] : null;
    const next = touchBelow[i] ? rects[i + 1] : null;
    const topLeft = prev ? cornerRadius(prev.left - box.left) : radius;
    const topRight = prev ? cornerRadius(box.right - prev.right) : radius;
    const bottomRight = next ? cornerRadius(box.right - next.right) : radius;
    const bottomLeft = next ? cornerRadius(next.left - box.left) : radius;

    return {
      left: box.left,
      top: box.top,
      width: box.right - box.left,
      height: Math.max(10, box.bottom - box.top),
      corners: { topLeft, topRight, bottomRight, bottomLeft },
    };
  });

  return { kind: 'multiline', boxes };
}

function textNodesInBlocks(editor: Editor, firstBlock: number, lastBlock: number): Text[] {
  const nodes: Text[] = [];
  const maxIndex = editor.blocks.length - 1;

  if (maxIndex < 0) return nodes;
  const from = Math.max(0, Math.min(maxIndex, firstBlock));
  const to = Math.max(from, Math.min(maxIndex, lastBlock));

  for (let i = from; i <= to; i += 1) {
    const blockEl = editor.blockElement(i);

    if (!blockEl) continue;
    const walker = document.createTreeWalker(blockEl, NodeFilter.SHOW_TEXT);

    for (let current = walker.nextNode(); current; current = walker.nextNode()) {
      if (current instanceof Text) nodes.push(current);
    }
  }

  return nodes;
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

  // Single reusable Range for measuring clamped text-node sub-ranges without leaking live Ranges.
  const subRange = document.createRange();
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

    // Inline / charwise selection: measure clamped text-node sub-ranges only so WebKit
    // never injects full-width <p> container boxes or blank <p><br></p> bars.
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

    const textNodes = textNodesInBlocks(editor, sel.start.block, sel.end.block);

    const rects = collectTextRangeRects(textNodes, range, (node, startOffset, endOffset) => {
      subRange.setStart(node, startOffset);
      subRange.setEnd(node, endOffset);

      return subRange.getClientRects();
    });

    subRange.collapse(true);

    const lines = mergeLineRects(rects);
    const layout = layoutInlinePills(lines, pageRect);

    if (!layout.boxes.length) {
      hidePills();

      return;
    }

    const nextKey = `${layout.kind}|${layout.boxes
      .map((b) => `${b.left},${b.top},${b.width},${b.height},${b.corners.topLeft},${b.corners.topRight},${b.corners.bottomRight},${b.corners.bottomLeft}`)
      .join(';')}`;

    if (nextKey === pillKey) return;
    pillKey = nextKey;

    const isMultiline = layout.kind === 'multiline';

    const nodes = layout.boxes.map((b) => {
      const div = document.createElement('div');
      div.className = isMultiline ? 'sel-pill is-multiline' : 'sel-pill';
      div.style.left = `${b.left}px`;
      div.style.top = `${b.top}px`;
      div.style.width = `${b.width}px`;
      div.style.height = `${b.height}px`;

      if (isMultiline) {
        div.style.borderRadius = `${b.corners.topLeft}px ${b.corners.topRight}px ${b.corners.bottomRight}px ${b.corners.bottomLeft}px`;
      }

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
