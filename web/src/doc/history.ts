// Undo and redo over whole-document snapshots.
//
// Before making a change the editor records the state as it stands. Changes of the same
// kind made in quick succession (typing) share one step: only the state before the first
// of them is kept.

export const BURST_MS = 700;

// The grouping state: whether the next change may join the step the last one made.
//   { kind: 'ungrouped' }      the next change is a step of its own
//   { kind: 'open', key, at }  a change with `key` before `at + BURST_MS` joins it
export type HistoryGroup = { readonly kind: 'ungrouped' } | { kind: 'open'; key: string; at: number };

/** One step: the state to go back to, and what the editor said about the change. */
export interface HistoryEntry<S, M> {
  state: S;
  meta: M | null;
}

export interface RecordOptions<M> {
  coalesceKey?: string | null;
  now?: number;
  meta?: M | null;
}

const UNGROUPED: HistoryGroup = Object.freeze({ kind: 'ungrouped' });

/** Whether a change with `key` at `now` joins the open group. */
export function shouldCoalesce(group: HistoryGroup, key: string | null, now: number, burstMs: number = BURST_MS): boolean {
  return group.kind === 'open' && key !== null && key === group.key && now - group.at < burstMs;
}

/** `S` is the snapshot type the editor records; `M` what it says about each step. */
export class History<S = unknown, M = unknown> {
  #limit: number;
  #undo: HistoryEntry<S, M>[] = [];
  #redo: HistoryEntry<S, M>[] = [];
  #group: HistoryGroup = UNGROUPED;

  constructor(limit: number = 500) {
    this.#limit = limit;
  }

  get canUndo(): boolean {
    return this.#undo.length > 0;
  }

  get canRedo(): boolean {
    return this.#redo.length > 0;
  }

  /**
   * Call with the current state, an immutable snapshot, just before changing it.
   */
  record(state: S, { coalesceKey = null, now = Date.now(), meta = null }: RecordOptions<M> = {}): void {
    const continues = shouldCoalesce(this.#group, coalesceKey, now);
    this.#group = coalesceKey === null ? UNGROUPED : { kind: 'open', key: coalesceKey, at: now };
    this.#redo.length = 0;

    if (continues) return;
    this.#undo.push({ state, meta });

    if (this.#undo.length > this.#limit) this.#undo.shift();
  }

  /**
   * `current` is the state now, kept so the change can be redone. Returns the state to go
   * back to.
   */
  undo(current: S): HistoryEntry<S, M> | null {
    const entry = this.#undo.pop();

    if (!entry) return null;
    this.#redo.push({ state: current, meta: entry.meta });
    this.#group = UNGROUPED;

    return entry;
  }

  redo(current: S): HistoryEntry<S, M> | null {
    const entry = this.#redo.pop();

    if (!entry) return null;
    this.#undo.push({ state: current, meta: entry.meta });
    this.#group = UNGROUPED;

    return entry;
  }

  /**
   * Forgets the latest step if `match(meta)` says it is the one meant. For a step that was
   * only ever the interface's and came to nothing, so that it never has to be undone.
   * Returns whether a step was dropped.
   */
  dropLast(match: (meta: M | null) => boolean): boolean {
    const last = this.#undo[this.#undo.length - 1];

    if (!last || !match(last.meta)) return false;
    this.#undo.pop();
    this.#group = UNGROUPED;

    return true;
  }

  /**
   * Forgets every step `match(meta)` picks out, whether it is waiting to be undone or
   * redone. Only for steps that changed nothing in the document (see the editor's `mark`):
   * the steps around such a one do not depend on it.
   */
  dropAll(match: (meta: M | null) => boolean): void {
    this.#undo = this.#undo.filter((entry) => !match(entry.meta));
    this.#redo = this.#redo.filter((entry) => !match(entry.meta));
  }

  /** Ends the open group: the next change is a step of its own, however soon it comes. */
  breakGroup(): void {
    this.#group = UNGROUPED;
  }

  /** The grouping state, for tests and diagnostics: { kind: 'ungrouped' } or { kind: 'open', key, at }. */
  get group(): HistoryGroup {
    return { ...this.#group };
  }

  clear(): void {
    this.#undo.length = 0;
    this.#redo.length = 0;
    this.#group = UNGROUPED;
  }
}
