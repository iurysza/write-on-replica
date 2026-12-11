export const BURST_MS = 700;

export type HistoryGroup = { readonly kind: 'ungrouped' } | { kind: 'open'; key: string; at: number };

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

  breakGroup(): void {
    this.#group = UNGROUPED;
  }

  get group(): HistoryGroup {
    return { ...this.#group };
  }

  clear(): void {
    this.#undo.length = 0;
    this.#redo.length = 0;
    this.#group = UNGROUPED;
  }
}
