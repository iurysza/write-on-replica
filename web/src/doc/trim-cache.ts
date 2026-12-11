import type { TrimCacheEffect, TrimCacheEvent, TrimCacheState } from '../types/machines.ts';
import { isString } from '../types/json.ts';

export const EMPTY: TrimCacheState<never, never> = Object.freeze({ kind: 'empty' } as const);

interface TrimCacheStep<Entry, Outcome> {
  state: TrimCacheState<Entry, Outcome>;
  effects: TrimCacheEffect<Entry>[];
}

const cancel = <Entry>(entry: Entry): TrimCacheEffect<Entry>[] => [{ type: 'cancel', entry }];

export function transitionTrimCache<Entry, Outcome>(
  state: TrimCacheState<Entry, Outcome>,
  event: TrimCacheEvent<Entry, Outcome>,
): TrimCacheStep<Entry, Outcome> {
  switch (event.type) {
    case 'start':
      return {
        state: { kind: 'reading', key: event.key, entry: event.entry },
        effects: state.kind === 'reading' && state.entry !== event.entry ? cancel(state.entry) : [],
      };
    case 'settled':
      if (state.kind !== 'reading' || state.entry !== event.entry) return { state, effects: [] };

      return { state: { kind: 'kept', key: state.key, outcome: event.outcome }, effects: [] };
    case 'dropped':
      if (state.kind !== 'reading' || state.entry !== event.entry) return { state, effects: [] };

      return { state: EMPTY, effects: [] };
    case 'stop':
      if (state.kind !== 'reading') return { state, effects: [] };

      return { state: EMPTY, effects: cancel(state.entry) };
    case 'retarget':
      if (state.kind === 'empty' || state.key === event.key) return { state, effects: [] };

      return { state: EMPTY, effects: state.kind === 'reading' ? cancel(state.entry) : [] };
    case 'forget':
      return { state: EMPTY, effects: state.kind === 'reading' ? cancel(state.entry) : [] };
    default: {
      // Exhaustive over the typed events; a malformed one at run time changes nothing.
      const _exhaustive: never = event;

      return { state, effects: [] };
    }
  }
}

export function checkTrimCache(state: TrimCacheState | null | undefined): void {
  const kind = state?.kind;

  switch (state?.kind) {
    case 'empty':
      return;
    case 'reading':
      if (!isString(state.key) || !state.entry) throw new Error('trim cache: reading needs a key and an entry');

      return;
    case 'kept':
      if (!isString(state.key) || state.outcome === undefined) throw new Error('trim cache: kept needs a key and an outcome');

      return;
    case undefined:
      throw new Error('trim cache: unknown state undefined');
    default: {
      // Exhaustive over the typed states; a value from outside them still throws.
      const _exhaustive: never = state;
      throw new Error(`trim cache: unknown state ${kind}`);
    }
  }
}
