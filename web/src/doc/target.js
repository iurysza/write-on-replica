// What an alternatives command acts on (design spec 5.1 and 6.5).
//
// With nothing selected it is the word at the caret; with a selection, the selection,
// read as a word, a sentence or a paragraph. Groups do not nest, so wherever a group
// already stands the answer is that group: a caret in it or at its edge, a selection
// inside it. A selection that only cuts into a group grows to take all of it; making a
// group of that would dissolve the smaller one.
//
// A target is { vid, scope, block, start, end, text }; `vid` is null until it is a group.

import { textOf, locateGroup, expandToGroups } from './blocks.js';
import { wordAt, sentenceAt, scopeOfSelection } from './text.js';
import { SCOPES } from './model.js';

/** The inline group whose text contains `offset` or ends or begins there. */
function inlineGroupAt(block, groups, offset) {
  let at = 0;
  for (const piece of block.runs) {
    const end = at + piece.text.length;
    if (piece.vid && groups[piece.vid] && at <= offset && offset <= end) return piece.vid;
    at = end;
  }
  return null;
}

/** The inline group that occupies exactly `start`..`end`. */
function inlineGroupOver(block, groups, start, end) {
  let at = 0;
  let found = null;
  for (const piece of block.runs) {
    const pieceEnd = at + piece.text.length;
    if (pieceEnd > start && at < end) {
      if (!piece.vid || !groups[piece.vid] || (found && found !== piece.vid)) return null;
      found = piece.vid;
    }
    at = pieceEnd;
  }
  if (!found) return null;
  const span = expandToGroups(block, start, end);
  return span.start === start && span.end === end ? found : null;
}

/**
 * @param selection { start, end, collapsed } as the editor reports it, or null
 * @param scope     ask for the 'word', 'sentence' or 'paragraph' around the start of the
 *                  selection instead of reading the scope from the selection
 * @returns the target, or null where there is nothing to act on: no selection, a blank
 *   line, only spaces, or a selection that runs across paragraphs
 */
export function resolveTarget(blocks, groups, selection, scope = null) {
  if (!selection || selection.start.block !== selection.end.block) return null;
  const index = selection.start.block;
  const block = blocks[index];
  if (!block || block.runs.length === 0) return null;
  const text = textOf(block);

  const existing = (vid) => {
    const where = locateGroup(blocks, vid);
    return { vid, scope: groups[vid].scope, block: index, start: where.start, end: where.end, text: text.slice(where.start, where.end) };
  };
  const fresh = (kind, start, end) => ({ vid: null, scope: kind, block: index, start, end, text: text.slice(start, end) });
  const paragraphGroup = block.vid && groups[block.vid] ? block.vid : null;

  if (scope === 'paragraph') return paragraphGroup ? existing(paragraphGroup) : fresh('paragraph', 0, text.length);
  if (paragraphGroup) return existing(paragraphGroup);

  let from = selection.start.offset;
  let to = selection.end.offset;

  if (scope) {
    const around = scope === 'sentence' ? sentenceAt(text, from) : wordAt(text, from);
    if (!around) return null;
    const grown = expandToGroups(block, around.start, around.end);
    const vid = inlineGroupOver(block, groups, grown.start, grown.end);
    // A group there already is the target unless something larger was asked for.
    if (vid && SCOPES.indexOf(groups[vid].scope) >= SCOPES.indexOf(scope)) return existing(vid);
    return fresh(scope, grown.start, grown.end);
  }

  if (from === to) {
    const vid = inlineGroupAt(block, groups, from);
    if (vid) return existing(vid);
    const word = wordAt(text, from);
    return word ? fresh('word', word.start, word.end) : null;
  }

  const selected = text.slice(from, to);
  from += selected.length - selected.trimStart().length;
  to = from + selected.trim().length;
  if (to <= from) return null;
  const grown = expandToGroups(block, from, to);
  const vid = inlineGroupOver(block, groups, grown.start, grown.end);
  if (vid) return existing(vid);
  const kind = scopeOfSelection(text, grown.start, grown.end);
  return kind === 'paragraph' ? fresh('paragraph', 0, text.length) : fresh(kind, grown.start, grown.end);
}

const isMultiVariant = (groups, vid) => Boolean(vid && groups[vid] && groups[vid].variants.length > 1);

/**
 * The group a caret is on, or null.
 * @param position { block, offset }
 * @param onCharacter the caret is a block that stands on the character after `offset`
 *   (Vim's normal mode), so it is on a group only when that character is in it. Otherwise
 *   it is a line between two characters, and is on a group from its one edge to the other.
 */
export function groupAtCaret(blocks, groups, position, { onCharacter = false } = {}) {
  const block = position ? blocks[position.block] : null;
  if (!block) return null;
  if (block.vid && groups[block.vid]) return block.vid;
  if (!onCharacter) return inlineGroupAt(block, groups, position.offset);
  let at = 0;
  for (const piece of block.runs) {
    const end = at + piece.text.length;
    if (piece.vid && groups[piece.vid] && at <= position.offset && position.offset < end) return piece.vid;
    at = end;
  }
  return null;
}

/**
 * The multi-variant group a visual selection acts on, or null.
 *
 * An exact single-block match (`inlineGroupOver` or whole paragraph group) always returns
 * that group. Otherwise collects all distinct multi-variant groups (`variants.length > 1`)
 * intersecting `span` (paragraph `block.vid` on covered blocks and inline `run.vid`
 * overlapping the span): returns the group when exactly one intersects, and null when none
 * or two or more overlap (requiring exact full-text selection to disambiguate).
 *
 * @param span   { start: { block, offset }, end: { block, offset } } | null
 * @param cursor { block, offset } | null
 */
export function groupForSelection(blocks, groups, span, cursor = null) {
  if (!span || !span.start || !span.end || !blocks.length) return null;
  let { start, end } = span;
  if (start.block > end.block || (start.block === end.block && start.offset > end.offset)) {
    [start, end] = [end, start];
  }
  const fromBlock = Math.max(0, start.block);
  const toBlock = Math.min(blocks.length - 1, end.block);
  if (fromBlock > toBlock) return null;

  if (start.block === end.block && start.offset === end.offset) {
    const vid = groupAtCaret(blocks, groups, cursor ?? start, { onCharacter: true });
    return isMultiVariant(groups, vid) ? vid : null;
  }

  if (start.block === end.block && start.block >= 0 && start.block < blocks.length) {
    const block = blocks[start.block];
    const exactInline = inlineGroupOver(block, groups, start.offset, end.offset);
    if (isMultiVariant(groups, exactInline)) return exactInline;
    if (isMultiVariant(groups, block.vid) && start.offset === 0 && end.offset === textOf(block).length) {
      return block.vid;
    }
  }

  const intersecting = new Set();
  for (let b = fromBlock; b <= toBlock; b += 1) {
    const block = blocks[b];
    const blockLen = textOf(block).length;
    const blockStart = b === start.block ? Math.max(0, start.offset) : 0;
    const blockEnd = b === end.block ? Math.min(blockLen, end.offset) : blockLen;
    if (isMultiVariant(groups, block.vid) && (blockLen === 0 || blockEnd > blockStart)) {
      intersecting.add(block.vid);
      if (intersecting.size > 1) return null;
    }
    if (blockEnd <= blockStart) continue;
    let at = 0;
    for (const piece of block.runs) {
      const pieceEnd = at + piece.text.length;
      if (pieceEnd > blockStart && at < blockEnd && isMultiVariant(groups, piece.vid)) {
        intersecting.add(piece.vid);
        if (intersecting.size > 1) return null;
      }
      at = pieceEnd;
    }
  }

  return intersecting.size === 1 ? [...intersecting][0] : null;
}
