// Which tick plays when the showing variant changes.
//
// A tick is low when the writer lands back on the variant they were on when they began
// playing, and high otherwise. "Began playing" is a session:
//
//   - hovering: a session begins at the first change and ends after a pause (idleMs) or
//     when the pointer leaves, so each burst of arrow presses has its own home;
//   - the panel: a session begins when the panel targets the group and lasts until it
//     closes or moves on (idleMs: Infinity).
//
// Variants are named by any key that can be compared with ===; callers use their text.

// The session is a small tagged state:
//   { kind: 'inactive' }                    no session is running
//   { kind: 'active', home, lastChange }    a session whose home is `home`
/** @typedef {{ readonly kind: 'inactive' } | { kind: 'active', home: any, lastChange: number }} ToneState */

/** @type {ToneState} */
const INACTIVE = Object.freeze({ kind: 'inactive' });

export class ToneSession {
  #idleMs;
  /** @type {ToneState} */
  #state = INACTIVE;

  constructor({ idleMs = 1750 } = {}) {
    this.#idleMs = idleMs;
  }

  /** The session as it stands, for tests and for reading. */
  get state() {
    return this.#state;
  }

  /** The variant this session counts as home, or null when no session is running. */
  get home() {
    return this.#state.kind === 'active' ? this.#state.home : null;
  }

  /** Starts a session whose home is `home`. */
  begin(home, now = Date.now()) {
    this.#state = { kind: 'active', home, lastChange: now };
  }

  /**
   * Records that the showing variant went from `from` to `to`.
   * @returns {'high' | 'low'}
   */
  change(from, to, now = Date.now()) {
    const state = this.#state;
    if (state.kind !== 'active' || now - state.lastChange > this.#idleMs) this.begin(from, now);
    const home = this.#state.kind === 'active' ? this.#state.home : from;
    this.#state = { kind: 'active', home, lastChange: now };
    return to === home ? 'low' : 'high';
  }

  /** The home variant's text was edited; it is still home. */
  rename(from, to) {
    const state = this.#state;
    if (state.kind === 'active' && state.home === from) this.#state = { ...state, home: to };
  }

  end() {
    this.#state = INACTIVE;
  }
}
