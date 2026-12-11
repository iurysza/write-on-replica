import { textOf, setGhost, extractText } from './blocks.ts';
import { wordAt } from './text.ts';
import type { Block, Pos, Range } from '../types/doc.ts';

export interface GhostPlan {
  revive: boolean;
  ranges: Range[];
}

interface Stretch {
  start: number;
  end: number;
}

function stretches(block: Block): Stretch[] {
  const found: Stretch[] = [];
  let at = 0;
  let open: Stretch | null = null;

  for (const piece of block.runs) {
    const end = at + piece.text.length;

    if (!piece.ghost) open = null;
    else if (open) open.end = end;
    else found.push((open = { start: at, end }));
    at = end;
  }

  return found;
}

export function ghostPlan(blocks: Block[], selection: (Range & { collapsed?: boolean }) | null): GhostPlan | null {
  if (!selection) return null;
  let start: Pos = selection.start;
  let end: Pos = selection.end;

  if (start.block === end.block && start.offset === end.offset) {
    const word = wordAt(textOf(blocks[start.block]), start.offset);

    if (word) {
      end = { block: start.block, offset: word.end };
      start = { block: start.block, offset: word.start };
    }
  }

  const caret = start.block === end.block && start.offset === end.offset;

  const touched: Range[] = [];

  for (let i = start.block; i <= end.block; i++) {
    const from = i === start.block ? start.offset : 0;
    const to = i === end.block ? end.offset : Infinity;

    for (const stretch of stretches(blocks[i])) {
      const touches = caret ? stretch.start < from && from < stretch.end : stretch.start < to && stretch.end > from;

      if (touches) touched.push({ start: { block: i, offset: stretch.start }, end: { block: i, offset: stretch.end } });
    }
  }

  if (touched.length) return { revive: true, ranges: touched };

  if (caret || !/\S/.test(extractText(blocks, start, end))) return null;

  return { revive: false, ranges: [{ start: { ...start }, end: { ...end } }] };
}

export function applyGhost(blocks: Block[], plan: GhostPlan): Block[] {
  return plan.ranges.reduce((made, range) => setGhost(made, range.start, range.end, !plan.revive), blocks);
}
