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
// `K` is the type of the variant keys; callers use their text.
export type ToneState<K = unknown> = { readonly kind: 'inactive' } | { kind: 'active'; home: K; lastChange: number };

export type Tone = 'high' | 'low';

const INACTIVE: { readonly kind: 'inactive' } = Object.freeze({ kind: 'inactive' } as const);

export class ToneSession<K = unknown> {
  #idleMs: number;
  #state: ToneState<K> = INACTIVE;

  constructor({ idleMs = 1750 }: { idleMs?: number } = {}) {
    this.#idleMs = idleMs;
  }

  /** The session as it stands, for tests and for reading. */
  get state(): ToneState<K> {
    return this.#state;
  }

  /** The variant this session counts as home, or null when no session is running. */
  get home(): K | null {
    return this.#state.kind === 'active' ? this.#state.home : null;
  }

  /** Starts a session whose home is `home`. */
  begin(home: K, now: number = Date.now()): void {
    this.#state = { kind: 'active', home, lastChange: now };
  }

  /** Records that the showing variant went from `from` to `to`. */
  change(from: K, to: K, now: number = Date.now()): Tone {
    const state = this.#state;

    if (state.kind !== 'active' || now - state.lastChange > this.#idleMs) this.begin(from, now);
    const home = this.#state.kind === 'active' ? this.#state.home : from;
    this.#state = { kind: 'active', home, lastChange: now };

    return to === home ? 'low' : 'high';
  }

  /** The home variant's text was edited; it is still home. */
  rename(from: K, to: K): void {
    const state = this.#state;

    if (state.kind === 'active' && state.home === from) this.#state = { ...state, home: to };
  }

  end(): void {
    this.#state = INACTIVE;
  }
}
