// Printable keys held back while a typing mode waits to see whether they start a longer
// key of the person's (e.g. `j k` in insert). Pure: the page's side (the timer, writing the
// text, telling who shows the pending key) is done by features/shortcuts.js from the effects.
//
// State: { kind: 'idle' } | { kind: 'holding', text, selection }
//
// Events:
//   { type: 'hold', ch, selection }    a printable press starts a longer key
//   { type: 'extend', ch }             a printable press goes on with it
//   { type: 'flush', resetPending? }   write what is held (the key did not complete, focus moved, keys reloaded)
//   { type: 'clear', resetPending? }   forget what is held (the command runs, a new document loaded)
//   { type: 'timeout' }                the wait ran out: write what is held and forget the prefix
//
// Effects, in the order to run them:
//   { type: 'cancelTimer' } · { type: 'startTimer' } · { type: 'resetPending' } · { type: 'write', text, selection }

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
