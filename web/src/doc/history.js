// Undo and redo over whole-document snapshots.
//
// Before making a change the editor records the state as it stands. Changes of the same
// kind made in quick succession (typing) share one step: only the state before the first
// of them is kept.

export const BURST_MS = 700;

// The grouping state: whether the next change may join the step the last one made.
//   { kind: 'ungrouped' }      the next change is a step of its own
//   { kind: 'open', key, at }  a change with `key` before `at + BURST_MS` joins it
/** @typedef {{ readonly kind: 'ungrouped' } | { kind: 'open', key: string, at: number }} HistoryGroup */

/** @type {HistoryGroup} */
const UNGROUPED = Object.freeze({ kind: 'ungrouped' });

/** Whether a change with `key` at `now` joins the open group. */
export function shouldCoalesce(group, key, now, burstMs = BURST_MS) {
  return group.kind === 'open' && key !== null && key === group.key && now - group.at < burstMs;
}

export class History {
  #limit;
  #undo = [];
  #redo = [];
  /** @type {HistoryGroup} */
  #group = UNGROUPED;

  constructor(limit = 500) {
    this.#limit = limit;
  }

  get canUndo() {
    return this.#undo.length > 0;
  }

  get canRedo() {
    return this.#redo.length > 0;
  }

  /**
   * Call with the current state just before changing it.
   * @param {any} state an immutable snapshot
   * @param {{ coalesceKey?: string | null, now?: number, meta?: any }} [options]
   */
  record(state, { coalesceKey = null, now = Date.now(), meta = null } = {}) {
    const continues = shouldCoalesce(this.#group, coalesceKey, now);
    this.#group = coalesceKey === null ? UNGROUPED : { kind: 'open', key: coalesceKey, at: now };
    this.#redo.length = 0;
    if (continues) return;
    this.#undo.push({ state, meta });
    if (this.#undo.length > this.#limit) this.#undo.shift();
  }

  /**
   * @param current the state now, kept so the change can be redone
   * @returns {{state, meta} | null} the state to go back to
   */
  undo(current) {
    const entry = this.#undo.pop();
    if (!entry) return null;
    this.#redo.push({ state: current, meta: entry.meta });
    this.#group = UNGROUPED;
    return entry;
  }

  redo(current) {
    const entry = this.#redo.pop();
    if (!entry) return null;
    this.#undo.push({ state: current, meta: entry.meta });
    this.#group = UNGROUPED;
    return entry;
  }

  /**
   * Forgets the latest step if `match(meta)` says it is the one meant. For a step that was
   * only ever the interface's and came to nothing, so that it never has to be undone.
   * @returns {boolean} whether a step was dropped
   */
  dropLast(match) {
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
  dropAll(match) {
    this.#undo = this.#undo.filter((entry) => !match(entry.meta));
    this.#redo = this.#redo.filter((entry) => !match(entry.meta));
  }

  /** Ends the open group: the next change is a step of its own, however soon it comes. */
  breakGroup() {
    this.#group = UNGROUPED;
  }

  /** The grouping state, for tests and diagnostics: { kind: 'ungrouped' } or { kind: 'open', key, at }. */
  get group() {
    return { ...this.#group };
  }

  clear() {
    this.#undo.length = 0;
    this.#redo.length = 0;
    this.#group = UNGROUPED;
  }
}
