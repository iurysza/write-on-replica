// The browser's selection in the document's own terms: a position is { block, offset },
// where block is the index of a <p> in the editor and offset counts characters of its text.

import type { Pos } from '../types/doc.ts';

/** The browser's selection as ordered positions. */
export interface EditorSelection {
  start: Pos;
  end: Pos;
  collapsed: boolean;
  backward: boolean;
}

/** A point in the DOM: a node and an offset into it. */
export interface DomPoint {
  node: Node;
  offset: number;
}

function blockOf(root: HTMLElement, node: Node): Node | null {
  let el: Node | null = node.nodeType === Node.ELEMENT_NODE ? node : node.parentNode;

  while (el && el.parentNode !== root) el = el.parentNode;

  return el ?? null;
}

// One range does all the measuring here. The browser keeps every live Range in step with
// each change to the text until the range is collected, so making one per question would
// leave thousands behind and make every keystroke pay for them.
let measure: Range | null = null;

// Where each <p> was last found among its siblings. Most questions are about the paragraph
// just asked about, and looking there first saves counting through a long piece.
const lastIndex = new WeakMap<Node, number>();

function indexOfBlock(root: HTMLElement, p: Node): number {
  const hint = lastIndex.get(p);

  if (hint !== undefined && root.children[hint] === p) return hint;
  const index = Array.prototype.indexOf.call(root.children, p);
  lastIndex.set(p, index);

  return index;
}

/** The position of a DOM point, or null if it is outside the editor. */
export function positionOf(root: HTMLElement, node: Node, offset: number): Pos | null {
  if (node === root) {
    if (root.children.length === 0) return { block: 0, offset: 0 };

    if (offset >= root.children.length) {
      const last = root.children.length - 1;

      return { block: last, offset: root.children[last]?.textContent?.length ?? 0 };
    }

    return { block: offset, offset: 0 };
  }

  if (!root.contains(node)) return null;
  const p = blockOf(root, node);

  if (!p) return null;
  // Just after its contents are replaced, WebKit can still report a point by an offset
  // the node no longer has.
  const length = node instanceof Text ? node.data.length : node.childNodes.length;
  measure ??= document.createRange();
  measure.setStart(p, 0);
  measure.setEnd(node, Math.min(offset, length));

  return { block: indexOfBlock(root, p), offset: measure.toString().length };
}

/** The DOM point for a position. At the join of two text nodes it is the end of the first. */
export function pointFor(root: HTMLElement, pos: Pos): DomPoint {
  const p = root.children[Math.max(0, Math.min(pos.block, root.children.length - 1))];

  if (!p) return { node: root, offset: 0 };
  const walker = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
  let remaining = Math.max(0, pos.offset);
  let last: Text | null = null;

  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!(node instanceof Text)) continue;

    if (remaining <= node.data.length) return { node, offset: remaining };
    remaining -= node.data.length;
    last = node;
  }

  return last ? { node: last, offset: last.data.length } : { node: p, offset: 0 };
}

const before = (a: Pos, b: Pos): boolean => a.block < b.block || (a.block === b.block && a.offset <= b.offset);

/** The selection as ordered positions, or null when it is not in the editor. */
export function readSelection(root: HTMLElement): EditorSelection | null {
  const selection = document.getSelection();

  if (!selection || selection.rangeCount === 0 || !selection.anchorNode) return null;
  const anchor = positionOf(root, selection.anchorNode, selection.anchorOffset);
  const focus = selection.focusNode ? positionOf(root, selection.focusNode, selection.focusOffset) : null;

  if (!anchor || !focus) return null;
  const forward = before(anchor, focus);
  const start = forward ? anchor : focus;
  const end = forward ? focus : anchor;

  return { start, end, collapsed: start.block === end.block && start.offset === end.offset, backward: !forward };
}

export function writeSelection(root: HTMLElement, start: Pos, end: Pos = start): void {
  const a = pointFor(root, start);
  const b = pointFor(root, end);
  const selection = document.getSelection();
  selection?.setBaseAndExtent(a.node, a.offset, b.node, b.offset);
}

export function rangeFor(root: HTMLElement, block: number, start: number, end: number): Range {
  const a = pointFor(root, { block, offset: start });
  const b = pointFor(root, { block, offset: end });
  const range = document.createRange();
  range.setStart(a.node, a.offset);
  range.setEnd(b.node, b.offset);

  return range;
}

/** The position under a point in the page, or null if the point is not over text. */
export function positionFromPoint(root: HTMLElement, x: number, y: number): Pos | null {
  const range = document.caretRangeFromPoint?.(x, y);

  if (!range) return null;

  return positionOf(root, range.startContainer, range.startOffset);
}
