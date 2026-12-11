import type { HeldKeysEffect, HeldKeysEvent, HeldKeysState } from '../types/machines.ts';

type Holding = Extract<HeldKeysState, { kind: 'holding' }>;

export interface HeldKeysResult {
  state: HeldKeysState;
  effects: HeldKeysEffect[];
}

export const IDLE: HeldKeysState = Object.freeze({ kind: 'idle' } as const);

const write = (state: Holding): HeldKeysEffect => ({ type: 'write', text: state.text, selection: state.selection });

// `state` and `event` may be undefined or malformed at run time (the page's side): an unknown
// event leaves the state as it is, which is why the default does not throw.
export function transitionHeldKeys(state: HeldKeysState | undefined, event: HeldKeysEvent | undefined): HeldKeysResult {
  const held = state?.kind === 'holding' ? state : null;
  const holding = held !== null;

  if (!event) return { state: state ?? IDLE, effects: [] };

  switch (event.type) {
    case 'hold': {
      const effects: HeldKeysEffect[] = held ? [{ type: 'cancelTimer' }, write(held)] : [];
      effects.push({ type: 'startTimer' });

      return { state: { kind: 'holding', text: event.ch, selection: event.selection ?? null }, effects };
    }

    case 'extend': {
      if (!held) return transitionHeldKeys(IDLE, { type: 'hold', ch: event.ch, selection: event.selection });

      return { state: { kind: 'holding', text: held.text + event.ch, selection: held.selection }, effects: [{ type: 'cancelTimer' }, { type: 'startTimer' }] };
    }

    case 'flush': {
      const effects: HeldKeysEffect[] = holding ? [{ type: 'cancelTimer' }] : [];

      if (event.resetPending) effects.push({ type: 'resetPending' });

      if (held) effects.push(write(held));

      return { state: IDLE, effects };
    }

    case 'clear': {
      const effects: HeldKeysEffect[] = holding ? [{ type: 'cancelTimer' }] : [];

      if (event.resetPending) effects.push({ type: 'resetPending' });

      return { state: IDLE, effects };
    }

    case 'timeout': {
      if (!held) return { state: IDLE, effects: [] };

      return { state: IDLE, effects: [{ type: 'resetPending' }, write(held)] };
    }

    default: {
      const _exhaustive: never = event;
      void _exhaustive;

      return { state: state ?? IDLE, effects: [] };
    }
  }
}
