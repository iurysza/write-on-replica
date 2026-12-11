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

  get state(): ToneState<K> {
    return this.#state;
  }

  get home(): K | null {
    return this.#state.kind === 'active' ? this.#state.home : null;
  }

  begin(home: K, now: number = Date.now()): void {
    this.#state = { kind: 'active', home, lastChange: now };
  }

  change(from: K, to: K, now: number = Date.now()): Tone {
    const state = this.#state;

    if (state.kind !== 'active' || now - state.lastChange > this.#idleMs) this.begin(from, now);
    const home = this.#state.kind === 'active' ? this.#state.home : from;
    this.#state = { kind: 'active', home, lastChange: now };

    return to === home ? 'low' : 'high';
  }

  rename(from: K, to: K): void {
    const state = this.#state;

    if (state.kind === 'active' && state.home === from) this.#state = { ...state, home: to };
  }

  end(): void {
    this.#state = INACTIVE;
  }
}
