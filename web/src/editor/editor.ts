// The editing surface.
//
// The document lives here as blocks and groups (see doc/format.ts and doc/model.ts); the
// DOM under `root` is a rendering of it. Two kinds of edit keep them together:
//
//  - Typing and deleting inside one paragraph is left to the browser, then read back.
//  - Everything that changes structure or must respect marks (Return, joining lines,
//    deleting across lines, pasting, typing at the edge of a group or ghost run, and all
//    commands) is done on the blocks and rendered.
//
// Every change, of either kind, goes through one history and ends by normalizing the
// document, so groups never end up duplicated, orphaned or out of step with their text.

import { htmlToBlocks, blocksToHtml } from '../doc/format.ts';
import { cloneGroups } from '../doc/model.ts';
import { tidyReviews, cloneReviews, remapReviews } from '../doc/review.ts';
import { History } from '../doc/history.ts';
import { initialEditSession, insertsText, transitionEditSession } from '../doc/edit-session.ts';
import * as doc from '../doc/blocks.ts';
import { blockKey, createBlockElement, updateBlockElement, readBlock, isTidy } from './dom.ts';
import { readSelection, writeSelection, rangeFor, positionFromPoint, positionOf } from './selection.ts';
import type { EditorSelection } from './selection.ts';
import type { BlockEdit } from '../doc/blocks.ts';
import type { Block, DocState, Groups, Pos, ReviewAnchor, ReviewItem, ReviewStatus, Run } from '../types/doc.ts';
import type { EditSessionState } from '../types/machines.ts';
import type { Incoming, JsonValue } from '../types/json.ts';
import { isJsonArray, isJsonObject, isString, parseJson } from '../types/json.ts';

export type { EditorSelection } from './selection.ts';

/** Where a change leaves the selection: `end` defaults to `start`. */
export interface DraftSelection {
  start: Pos;
  end?: Pos;
}

/** What `change` hands its function to modify: a copy of the document. */
export interface EditorDraft {
  blocks: Block[];
  groups: Groups;
  overflow: string;
  reviews: ReviewItem[];
  selection: DraftSelection | null;
}

/** The document as one history step holds it. */
export interface EditorSnapshot {
  blocks: Block[];
  groups: Groups;
  overflow: string;
  selection: EditorSelection | null;
}

/** What applying a review suggestion was, so undo and redo can put its status back. */
export interface ReviewApplyMeta {
  id: string;
  prevStatus?: ReviewStatus;
  prevAnchor?: ReviewAnchor | null;
}

/**
 * What a history step says about itself. Every step has a label; the rest is said by the
 * feature that made it (the panel's rows, alternatives, the review's applied suggestion).
 */
export interface HistoryMeta {
  label?: string;
  /** A step that is only the interface's (the panel's open row), not a change to the document. */
  mark?: boolean;
  vid?: string;
  index?: number;
  text?: string;
  removed?: string;
  explode?: boolean;
  reviewApply?: ReviewApplyMeta;
}

export type HistoryDirection = 'undo' | 'redo';

export interface ChangeOptions {
  coalesceKey?: string | null;
  meta?: HistoryMeta | null;
  /** False for a change that is not the writer's edit, and so not a step to undo. */
  record?: boolean;
}

export interface ChangeEvent {
  label: string;
  record?: boolean;
}

export interface TravelEvent {
  direction: HistoryDirection;
  meta: HistoryMeta | null;
}

export interface HistoryEvent extends TravelEvent {
  /** Set `taken` to say an interface-only step is yours (see `mark`). */
  claim: { taken: boolean };
}

/** What each editor event tells its listeners. */
export interface EditorEvents {
  change: ChangeEvent;
  selection: EditorSelection | null;
  history: HistoryEvent;
  travel: TravelEvent;
}

export type EditorEventName = keyof EditorEvents;

export type EditorListener<K extends EditorEventName> = (detail: EditorEvents[K]) => void;

/** The editing surface every feature works through. */
export interface Editor {
  readonly root: HTMLElement;
  readonly blocks: Block[];
  readonly groups: Groups;
  readonly overflow: string;
  readonly reviews: ReviewItem[];
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  /** The document as it is saved. */
  getState(): DocState;
  /** Loads a document, discarding the current one and its history. */
  setState(state: Partial<DocState>, options?: { caret?: Pos }): void;
  setReviews(next: ReviewItem[], options?: { label?: string }): boolean;
  /** Makes one change to the document; whether anything changed. */
  change(label: string, fn: (draft: EditorDraft) => void, options?: ChangeOptions): boolean;
  /** Replaces a range (possibly empty) with text, as typing or pasting does. */
  replace(range: { start: Pos; end: Pos }, text: string, coalesceKey: string | null): boolean;
  undo(): boolean;
  redo(): boolean;
  /** Makes a step to undo out of something that is not a change to the document. */
  mark(meta: HistoryMeta): void;
  /** Ends the undo step typing was adding to: the next edit is a step of its own. */
  breakUndoGroup(): void;
  /** Says whether keys write (false in Vim normal or visual). */
  setCanType(fn: (() => boolean) | null | undefined): void;
  /** The native edit in flight. */
  editSession(): EditSessionState['kind'];
  /** Forgets the latest step if `match(meta)` says it is the one meant. */
  forget(match: (meta: HistoryMeta | null) => boolean): boolean;
  /** Forgets every mark that `match(meta)` picks out. */
  unmark(match: (meta: HistoryMeta) => boolean): void;
  selection(): EditorSelection | null;
  select(start: Pos, end?: Pos): void;
  focus(): void;
  blockElement(index: number): HTMLElement | null;
  elementFor(vid: string): HTMLElement | null;
  rangeFor(block: number, start: number, end: number): Range;
  positionFromPoint(x: number, y: number): Pos | null;
  on<K extends EditorEventName>(name: K, listener: EditorListener<K>): () => boolean;
}

const BACKWARD = new Set(['deleteContentBackward', 'deleteWordBackward', 'deleteSoftLineBackward', 'deleteHardLineBackward']);
const FORWARD = new Set(['deleteContentForward', 'deleteWordForward', 'deleteSoftLineForward', 'deleteHardLineForward']);
const REFUSED = /^(format|insertOrderedList|insertUnorderedList|insertHorizontalRule|insertLink)/;

const samePosition = (a: Pos, b: Pos): boolean => a.block === b.block && a.offset === b.offset;
const precedes = (a: Pos, b: Pos): boolean => a.block < b.block || (a.block === b.block && a.offset < b.offset);
const sameKeys = (a: readonly (string | null)[], b: readonly (string | null)[]): boolean => a.length === b.length && a.every((key, i) => key === b[i]);

// What a copy puts on the clipboard beside the text, for a paste in Write On: the runs.
const RUNS_TYPE = 'application/x-write-on';

/** One run as a copy from Write On writes it: one line of text, bold or italic only when true. */
function decodeRun(value: JsonValue): Run | null {
  if (!isJsonObject(value)) return null;
  const said = value.text;

  if (!isString(said) || said === '' || /[\r\n]/.test(said)) return null;
  const run: Run = { text: said };

  for (const [key, mark] of Object.entries(value)) {
    if (key === 'text') continue;

    if ((key !== 'bold' && key !== 'italic') || mark !== true) return null;
    run[key] = true;
  }

  return run;
}

/** At least one line of runs, or null if any part is not what a copy from Write On writes. */
function decodeLines(value: Incoming): Run[][] | null {
  if (!isJsonArray(value) || value.length === 0) return null;
  const lines: Run[][] = [];

  for (const line of value) {
    if (!isJsonArray(line)) return null;
    const runs: Run[] = [];

    for (const item of line) {
      const run = decodeRun(item);

      if (!run) return null;
      runs.push(run);
    }

    lines.push(runs);
  }

  return lines;
}

/** The lines of runs in a copy from Write On, or null if they are not what it writes. */
function readRuns(json: string, text: string): Run[][] | null {
  try {
    const parsed = parseJson(json);
    const lines = decodeLines(isJsonObject(parsed) ? parsed.lines : undefined);

    // The text beside them must be the same, or they belong to an older copy.
    if (lines && lines.map((line) => line.map((run) => run.text).join('')).join('\n') === text) return lines;
  } catch {
    // not ours
  }

  return null;
}

/** Whether a value an edit-session effect carries is the snapshot this editor gave it. */
const isSnapshot = (value: unknown): value is EditorSnapshot =>
  value instanceof Object && 'blocks' in value && Array.isArray(value.blocks) && 'groups' in value && 'selection' in value;

type ListenerSets = { [K in EditorEventName]: Set<EditorListener<K>> };

export function createEditor(root: HTMLElement): Editor {
  let blocks: Block[] = [{ kind: 'blank', runs: [] }];
  let groups: Groups = {};
  let overflow = '';
  let reviews: ReviewItem[] = [];
  let keys: (string | null)[] = []; // blockKey of what each <p> currently shows
  let editSession: EditSessionState = initialEditSession(); // doc/edit-session.ts: a native edit or IME in flight
  let canType: () => boolean = () => true; // false while keys are commands (Vim normal or visual)
  let dragged: { start: Pos; end: Pos } | null = null; // the selection being dragged from inside the editor
  const history = new History<EditorSnapshot, HistoryMeta>();
  const listeners: ListenerSets = { change: new Set(), selection: new Set(), history: new Set(), travel: new Set() };

  const emit = <K extends EditorEventName>(name: K, detail: EditorEvents[K]): void => {
    const set: Set<EditorListener<K>> = listeners[name];

    for (const listener of set) listener(detail);
  };

  /** The <p> at `index`, as the page shows it. */
  const blockAt = (index: number): HTMLElement | null => {
    const el = root.children[index];

    return el instanceof HTMLElement ? el : null;
  };

  // --- rendering ----------------------------------------------------------------------------

  /** Makes the DOM show `next`, touching only the paragraphs that differ. */
  function render(next: Block[]): void {
    const nextKeys = next.map(blockKey);

    if (root.children.length !== keys.length) {
      root.replaceChildren(...next.map(createBlockElement));
      keys = nextKeys;

      return;
    }

    const most = Math.min(keys.length, nextKeys.length);
    let head = 0;

    while (head < most && keys[head] === nextKeys[head]) head += 1;
    let tail = 0;

    while (tail < most - head && keys[keys.length - 1 - tail] === nextKeys[nextKeys.length - 1 - tail]) tail += 1;

    const removing = keys.length - head - tail;
    const adding = nextKeys.length - head - tail;
    const shared = Math.min(removing, adding);

    for (let i = 0; i < shared; i++) {
      const el = blockAt(head + i);
      const block = next[head + i];

      if (el && block) updateBlockElement(el, block);
    }

    for (let i = shared; i < removing; i++) root.children[head + shared]?.remove();
    const anchor = root.children[head + shared] ?? null;

    for (let i = shared; i < adding; i++) {
      const block = next[head + i];

      if (block) root.insertBefore(createBlockElement(block), anchor);
    }

    keys = nextKeys;
  }

  const snapshot = (): EditorSnapshot => ({ blocks, groups, overflow, selection: readSelection(root) });

  function select(start: Pos, end: Pos = start): void {
    writeSelection(root, start, end);
  }

  // --- changes made on the blocks -------------------------------------------------------------

  /**
   * Makes one change to the document. `fn` receives a draft { blocks, groups, overflow,
   * selection } to modify with the functions in doc/blocks.js; set `draft.selection` to
   * { start, end? } to place the selection afterward.
   * @param record false for a change that is not the writer's edit and so not a step to
   *   undo (the panel marking the word it is looking at); listeners are told as much
   * @returns whether anything changed
   */
  function change(label: string, fn: (draft: EditorDraft) => void, { coalesceKey = null, meta = null, record = true }: ChangeOptions = {}): boolean {
    const before = snapshot();
    const draft: EditorDraft = { blocks, groups: cloneGroups(groups), overflow, reviews, selection: null };
    fn(draft);
    const tidy = doc.normalizeBlocks(draft.blocks, draft.groups);
    const blocksChanged = !sameKeys(tidy.blocks.map(blockKey), keys);

    const nextReviews =
      draft.reviews !== reviews
        ? tidyReviews(draft.reviews)
        : blocksChanged && reviews.length > 0
          ? remapReviews(reviews, before.blocks, tidy.blocks)
          : reviews;

    const reviewsChanged = nextReviews !== reviews && JSON.stringify(nextReviews) !== JSON.stringify(reviews);

    const same =
      draft.overflow === overflow &&
      !blocksChanged &&
      JSON.stringify(tidy.groups) === JSON.stringify(groups) &&
      !reviewsChanged;

    if (!same) {
      if (record) history.record(before, { coalesceKey, meta: meta ?? { label } });
      blocks = tidy.blocks;
      groups = tidy.groups;
      overflow = draft.overflow;
      reviews = nextReviews;

      if (blocksChanged) render(blocks);
    }

    if (draft.selection) select(draft.selection.start, draft.selection.end ?? draft.selection.start);

    if (!same) emit('change', { label, record });

    return !same;
  }

  /** Replaces a range (possibly empty) with text, as typing or pasting does. */
  function replace(range: { start: Pos; end: Pos }, text: string, coalesceKey: string | null): boolean {
    return change(
      'type',
      (draft) => {
        let at = range.start;

        if (!samePosition(range.start, range.end)) {
          const cut = doc.deleteRange(draft.blocks, range.start, range.end);
          draft.blocks = cut.blocks;
          at = cut.caret;
        }

        const typed = doc.insertText(draft.blocks, at, text);
        draft.blocks = typed.blocks;
        draft.selection = { start: typed.caret };
      },
      { coalesceKey },
    );
  }

  /**
   * Typing Markdown: a "*" just typed that closes "**words**" or "*words*" makes the words
   * bold or italic. It is a step of its own, so one undo leaves the asterisks as typed.
   */
  function typedMarkdown(): void {
    const selection = readSelection(root);

    if (!selection?.collapsed) return;
    const { block, offset } = selection.start;
    const typedIn = blocks[block];

    if (!typedIn || doc.textOf(typedIn)[offset - 1] !== '*') return;
    const made = doc.typedEmphasis(blocks, selection.start);

    if (!made) return;
    change('emphasis', (draft) => {
      draft.blocks = made.blocks;
      draft.selection = { start: made.caret };
    });
  }

  function remove(range: { start: Pos; end: Pos }, label = 'delete'): boolean {
    return change(
      label,
      (draft) => {
        const cut = doc.deleteRange(draft.blocks, range.start, range.end);
        draft.blocks = cut.blocks;
        draft.selection = { start: cut.caret };
      },
      { coalesceKey: label === 'delete' ? 'delete' : null },
    );
  }

  function step(label: string, result: BlockEdit | null): boolean {
    if (!result) return false;

    return change(label, (draft) => {
      draft.blocks = result.blocks;
      draft.selection = { start: result.caret };
    });
  }

  // --- changes the browser makes --------------------------------------------------------------

  /** Reads back the paragraph the browser just edited and brings the document in line. */
  function syncFromDom({ before: was = null, key = null }: { before?: unknown; key?: string | null } = {}): void {
    const before = isSnapshot(was) ? was : snapshot();

    const structureIntact = root.children.length === blocks.length && root.querySelector(':scope > :not(p)') === null;
    const selection = readSelection(root);
    let next: Block[];

    if (structureIntact) {
      next = [...blocks];
      const touched = new Set([before.selection?.start.block, before.selection?.end.block, selection?.start.block, selection?.end.block]);

      for (const index of touched) {
        if (index === undefined || !Number.isInteger(index) || index < 0 || index >= next.length) continue;
        const p = blockAt(index);

        if (!p) continue;

        if (p.childNodes.length > 1) p.normalize();
        const read = readBlock(p);
        next[index] = read;
        keys[index] = isTidy(p) ? blockKey(read) : null; // null: render this one again
      }
    } else {
      // Something restructured the page (it should not happen). Read everything.
      next = [];

      for (const node of root.childNodes) {
        if (node instanceof HTMLElement) next.push(readBlock(node));
        else if (node instanceof CharacterData && node.data.trim()) next.push({ kind: 'p', runs: [{ text: node.data }] });
      }

      keys = [];
    }

    const tidy = doc.normalizeBlocks(next, groups);

    // A paragraph that just became a heading lost its marker; move the caret back by as much.
    if (selection) {
      for (const end of selection.collapsed ? [selection.start] : [selection.start, selection.end]) {
        const was = next[end.block];
        const now = tidy.blocks[end.block];

        if (was && now && was.kind !== 'h' && now.kind === 'h') end.offset = Math.max(0, end.offset - (doc.lengthOf(was) - doc.lengthOf(now)));
      }
    }

    const nextKeys = tidy.blocks.map(blockKey);
    const rerender = !sameKeys(nextKeys, keys); // the DOM does not yet show the tidied document
    const changed = !sameKeys(nextKeys, before.blocks.map(blockKey)) || JSON.stringify(tidy.groups) !== JSON.stringify(before.groups);

    blocks = tidy.blocks;
    groups = tidy.groups;

    if (changed && reviews.length > 0) reviews = remapReviews(reviews, before.blocks, tidy.blocks);

    if (rerender) {
      render(blocks);

      if (selection) select(selection.start, selection.end);
    }

    if (changed) {
      history.record(before, { coalesceKey: key, meta: { label: key ?? 'edit' } });
      emit('change', { label: key ?? 'edit' });

      if (key === 'type') typedMarkdown();
    }
  }

  function targetRange(event: InputEvent): { start: Pos; end: Pos } | null {
    const [range] = event.getTargetRanges?.() ?? [];

    if (!range) return null;
    const start = positionOf(root, range.startContainer, range.startOffset);
    const end = positionOf(root, range.endContainer, range.endOffset);

    return start && end ? { start, end } : null;
  }

  function onBeforeInput(event: InputEvent): void {
    // WebKit sends typing to wherever the selection is, and the selection can still be in
    // the text when the keyboard has been given to something else (the source view, over
    // the page). Nothing is typed into the page unless the page has the keyboard.
    if (document.activeElement !== root) {
      event.preventDefault();

      return;
    }

    const type = event.inputType;

    if (editSession.kind === 'composing' || event.isComposing) {
      // An input method owns the text until it commits, unless keys are commands here.
      if (!canType() && insertsText(type)) event.preventDefault();

      return;
    }

    // Keys are commands (Vim normal or visual): nothing the keyboard sends writes, whatever
    // way it arrives (a dead key, a character palette, dictation).
    if (!canType() && insertsText(type)) {
      runSession({ type: 'beforeInput', before: null, key: null, inserts: true, canType: false }, event);

      return;
    }

    if (type === 'historyUndo' || type === 'historyRedo') {
      event.preventDefault();

      if (type === 'historyUndo') undo();
      else redo();

      return;
    }

    if (REFUSED.test(type)) {
      event.preventDefault();

      return;
    }

    const selection = readSelection(root);

    if (!selection) return;

    if (type === 'insertParagraph' || type === 'insertLineBreak') {
      event.preventDefault();
      change('return', (draft) => {
        let at = selection.start;

        if (!selection.collapsed) {
          const cut = doc.deleteRange(draft.blocks, selection.start, selection.end);
          draft.blocks = cut.blocks;
          at = cut.caret;
        }

        const split = doc.splitBlock(draft.blocks, at);
        draft.blocks = split.blocks;
        draft.selection = { start: split.caret };
      });

      return;
    }

    if (type.startsWith('insert')) {
      const text = event.data ?? event.dataTransfer?.getData('text/plain') ?? null;
      const pasted = type === 'insertFromPaste' || type === 'insertFromDrop' || type === 'insertFromYank' || type === 'insertFromPasteAsQuotation';

      if (text === null) {
        if (pasted) event.preventDefault();
        else runSession({ type: 'beforeInput', before: snapshot(), key: 'type', inserts: true, canType: true });

        return;
      }

      const range = targetRange(event) ?? selection;

      const simple =
        !pasted &&
        samePosition(range.start, range.end) &&
        !/[\r\n]/.test(text) &&
        !doc.atMarkedEdge(blocks[range.start.block] ?? { kind: 'blank', runs: [] }, range.start.offset);

      if (simple) {
        runSession({ type: 'beforeInput', before: snapshot(), key: 'type', inserts: true, canType: true });

        return;
      }

      event.preventDefault();

      if (text && replace(range, text, pasted ? null : 'type') && !pasted) typedMarkdown();

      return;
    }

    if (type.startsWith('delete')) {
      if (selection.collapsed && BACKWARD.has(type) && selection.start.offset === 0) {
        event.preventDefault();
        step('join', doc.mergeBackward(blocks, selection.start.block));

        return;
      }

      const startBlock = blocks[selection.start.block];

      if (selection.collapsed && FORWARD.has(type) && startBlock && selection.start.offset === doc.lengthOf(startBlock)) {
        event.preventDefault();
        step('join', doc.mergeForward(blocks, selection.start.block));

        return;
      }

      const range = targetRange(event) ?? selection;

      if (range.start.block !== range.end.block) {
        event.preventDefault();
        remove(range);

        return;
      }

      runSession({ type: 'beforeInput', before: snapshot(), key: 'delete', inserts: false, canType: true });
    }
  }

  // --- clipboard and drag ------------------------------------------------------------------

  function onCopy(event: ClipboardEvent): void {
    const selection = readSelection(root);

    if (!selection || selection.collapsed) return;
    event.preventDefault();
    const clipboard = event.clipboardData;

    if (!clipboard) return;
    clipboard.setData('text/plain', doc.extractText(blocks, selection.start, selection.end));
    clipboard.setData(RUNS_TYPE, JSON.stringify({ lines: doc.extractRuns(blocks, selection.start, selection.end) }));

    if (event.type === 'cut') remove(selection, 'cut');
  }

  function onPaste(event: ClipboardEvent): void {
    event.preventDefault();
    const selection = readSelection(root);
    const text = event.clipboardData?.getData('text/plain') ?? '';

    if (!selection || !text) return;
    // From Write On, bold and italic come too. From anywhere else, only the text.
    const lines = readRuns(event.clipboardData?.getData(RUNS_TYPE) ?? '', text.replace(/\r\n?/g, '\n'));

    if (!lines) {
      replace(selection, text, null);

      return;
    }

    change('type', (draft) => {
      let at = selection.start;

      if (!selection.collapsed) {
        const cut = doc.deleteRange(draft.blocks, selection.start, selection.end);
        draft.blocks = cut.blocks;
        at = cut.caret;
      }

      const placed = doc.insertRuns(draft.blocks, at, lines);
      draft.blocks = placed.blocks;
      draft.selection = { start: placed.caret };
    });
  }

  function onDrop(event: DragEvent): void {
    event.preventDefault();
    const text = event.dataTransfer?.getData('text/plain') ?? '';
    const at = positionFromPoint(root, event.clientX, event.clientY);
    const source = dragged;
    dragged = null;

    if (!text || !at) return;
    const inside = (range: { start: Pos; end: Pos }, pos: Pos): boolean => !precedes(pos, range.start) && !precedes(range.end, pos);

    if (source && (inside(source, at) || samePosition(at, source.end))) return; // dropped on itself
    change('drop', (draft) => {
      let target = at;
      // Text moved within the page keeps its bold and italic, as a cut and paste does.
      const runs = source ? doc.extractRuns(draft.blocks, source.start, source.end) : null;

      if (source) {
        // Moving text within the page: take it out first, and shift the target if it sat after it.
        const cut = doc.deleteRange(draft.blocks, source.start, source.end);
        draft.blocks = cut.blocks;

        if (precedes(source.end, at) || samePosition(source.end, at)) {
          const sameLine = at.block === source.end.block;
          target = {
            block: at.block - (source.end.block - source.start.block),
            offset: sameLine ? at.offset - source.end.offset + source.start.offset : at.offset,
          };
        }
      }

      const placed = runs ? doc.insertRuns(draft.blocks, target, runs) : doc.insertText(draft.blocks, target, text);
      draft.blocks = placed.blocks;
      draft.selection = { start: placed.caret };
    });
    root.focus();
  }

  // --- history ------------------------------------------------------------------------------

  function restore(state: EditorSnapshot, { direction, meta }: { direction?: HistoryDirection; meta?: HistoryMeta | null } = {}): void {
    const prevBlocks = blocks;
    blocks = state.blocks;
    groups = state.groups;
    overflow = state.overflow;

    if (reviews.length > 0) {
      let nextReviews = remapReviews(reviews, prevBlocks, blocks);

      if (meta?.reviewApply) {
        const { id, prevStatus, prevAnchor } = meta.reviewApply;
        nextReviews = nextReviews.map((item): ReviewItem => {
          if (item.id !== id) return item;

          if (direction === 'undo') {
            const undone: ReviewItem = { ...item, status: prevStatus ?? 'open' };

            if (prevAnchor) undone.anchor = { ...prevAnchor };

            return undone;
          }

          if (direction === 'redo') {
            return { ...item, status: 'applied' };
          }

          return item;
        });
      }

      reviews = nextReviews;
    }

    render(blocks);

    if (state.selection) select(state.selection.start, state.selection.end);
  }

  /**
   * Makes a step to undo out of something that is not a change to the document: the
   * panel opening an empty row in its list. `meta` says what; whoever it belongs to hears
   * of it in `history` and says so by setting `claim.taken`.
   */
  function mark(meta: HistoryMeta): void {
    history.record(snapshot(), { meta: { ...meta, mark: true } });
  }

  function travel(direction: HistoryDirection): boolean {
    let moved = false;

    for (;;) {
      const entry = direction === 'undo' ? history.undo(snapshot()) : history.redo(snapshot());

      if (!entry) return moved;
      moved = true;
      emit('travel', { direction, meta: entry.meta }); // the page still shows what is about to change
      restore(entry.state, { direction, meta: entry.meta });
      // A step that was only the interface's has to be taken by what made it. If that is
      // no longer there, the step means nothing now, and this press goes on to the next.
      const claim = { taken: !entry.meta?.mark };
      emit('history', { direction, meta: entry.meta, claim });
      emit('change', { label: direction });

      if (claim.taken) return true;
    }
  }

  const undo = () => travel('undo');
  const redo = () => travel('redo');

  // --- wiring -------------------------------------------------------------------------------

  /** Moves the edit session (doc/edit-session.ts) and does what it says. */
  function runSession(event: Parameters<typeof transitionEditSession>[1], domEvent: Event | null = null): void {
    const result = transitionEditSession(editSession, event);
    editSession = result.state;

    for (const effect of result.effects) {
      if (effect.type === 'cancel') domEvent?.preventDefault();
      else if (effect.type === 'sync') syncFromDom({ before: effect.before, key: effect.key });
      else if (effect.type === 'revert') {
        // What the input method wrote is not the document's: show the document again.
        const selection = readSelection(root);
        keys = [];
        render(blocks);

        if (selection) select(selection.start, selection.end);
      }
    }
  }

  root.addEventListener('beforeinput', onBeforeInput);
  root.addEventListener('input', () => runSession({ type: 'input' }));
  root.addEventListener('compositionstart', () => runSession({ type: 'compositionStart', before: snapshot(), canType: canType() }));
  root.addEventListener('compositionend', () => runSession({ type: 'compositionEnd', canType: canType() }));
  root.addEventListener('copy', onCopy);
  root.addEventListener('cut', onCopy);
  root.addEventListener('paste', onPaste);
  root.addEventListener('dragstart', () => {
    const selection = readSelection(root);
    dragged = selection && !selection.collapsed ? { start: selection.start, end: selection.end } : null;
  });
  root.addEventListener('dragend', () => {
    dragged = null;
  });
  root.addEventListener('dragover', (event) => event.preventDefault());
  root.addEventListener('drop', onDrop);
  document.addEventListener('selectionchange', () => emit('selection', readSelection(root)));

  render(blocks);

  return {
    root,
    get blocks() {
      return blocks;
    },
    get groups() {
      return groups;
    },
    get overflow() {
      return overflow;
    },
    get reviews() {
      return reviews;
    },
    get canUndo() {
      return history.canUndo;
    },
    get canRedo() {
      return history.canRedo;
    },

    /** The document as it is saved. */
    getState: (): DocState => {
      const state: DocState = { html: blocksToHtml(blocks), groups: cloneGroups(groups), overflow };

      if (reviews.length > 0) state.reviews = cloneReviews(reviews);

      return state;
    },

    /** Loads a document, discarding the current one and its history. */
    setState(state: Partial<DocState>, { caret }: { caret?: Pos } = {}): void {
      const tidy = doc.normalizeBlocks(htmlToBlocks(state.html ?? ''), state.groups ?? {});
      blocks = tidy.blocks;
      groups = tidy.groups;
      overflow = state.overflow ?? '';
      reviews = tidyReviews(state.reviews);
      history.clear();
      editSession = transitionEditSession(editSession, { type: 'reset' }).state;
      render(blocks);

      if (caret) select(caret);
      emit('change', { label: 'load' });
    },

    setReviews(next: ReviewItem[], { label = 'review' }: { label?: string } = {}): boolean {
      return change(
        label,
        (draft) => {
          draft.reviews = next;
        },
        { record: false },
      );
    },

    change,
    replace,
    undo,
    redo,
    mark,
    /** Ends the undo step typing was adding to: the next edit is a step of its own. */
    breakUndoGroup: () => history.breakGroup(),
    /**
     * Says whether keys write: `fn()` false (Vim normal or visual) refuses text from input
     * methods and dead keys, which never reach the key layer as keys.
     */
    setCanType(fn: (() => boolean) | null | undefined): void {
      canType = fn instanceof Function ? fn : () => true;
    },
    /** The native edit in flight: 'idle', 'native' or 'composing'. */
    editSession: () => editSession.kind,
    /** Forgets the latest step if `match(meta)` says it is the one meant (see History.dropLast). */
    forget: (match: (meta: HistoryMeta | null) => boolean) => history.dropLast(match),
    /** Forgets every mark that `match(meta)` picks out (see History.dropAll). */
    unmark: (match: (meta: HistoryMeta) => boolean) => history.dropAll((meta) => Boolean(meta?.mark) && meta !== null && match(meta)),

    selection: () => readSelection(root),
    select,
    focus: () => root.focus({ preventScroll: true }),

    blockElement: (index: number) => blockAt(index),
    elementFor: (vid: string) => {
      const el = root.querySelector(`[data-vid="${CSS.escape(vid)}"]`);

      return el instanceof HTMLElement ? el : null;
    },
    rangeFor: (block: number, start: number, end: number) => rangeFor(root, block, start, end),
    positionFromPoint: (x: number, y: number) => positionFromPoint(root, x, y),

    on<K extends EditorEventName>(name: K, listener: EditorListener<K>): () => boolean {
      const set: Set<EditorListener<K>> = listeners[name];
      set.add(listener);

      return () => set.delete(listener);
    },
  };
}
