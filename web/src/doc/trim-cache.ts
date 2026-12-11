// The Lab's trim cache (M11): what the model said about trimming the piece as it stands.
// It is asked once, whichever level is chosen first, and kept until the piece changes.
//
//   { kind: 'empty' }                 nothing asked, or what was asked was let go
//   { kind: 'reading', key, entry }   asked about the text `key`; the answer is on its way
//   { kind: 'kept', key, outcome }    the answer about `key` is in and kept
//
// `entry` is the caller's own record of the request; the machine only compares it by
// identity and hands it back in effects. Effects:
//   { type: 'cancel', entry }   call the request off
//
// Events:
//   { type: 'start', key, entry }      a request about `key` has been made
//   { type: 'settled', entry, outcome } the request answered with something worth keeping
//   { type: 'dropped', entry }         the request ended with nothing worth keeping
//   { type: 'stop' }                   call off an answer on its way; one that came is kept
//   { type: 'retarget', key }          the text is now `key`: an answer about other text goes
//   { type: 'forget' }                 let go of everything
//
// `stop` leaves `reading` at once (B9): a cancelled request is never left in the cache
// waiting for a microtask to clear it, so a trim asked for in the same task asks afresh.

import type { TrimCacheEffect, TrimCacheEvent, TrimCacheState } from '../types/machines.ts';
import { isString } from '../types/json.ts';

/** The empty cache; it fits a cache of any entry and outcome. */
export const EMPTY: TrimCacheState<never, never> = Object.freeze({ kind: 'empty' } as const);

/** One step of the machine: the state it moves to and what the caller must do. */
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

/** Throws if `state` is not one the machine can be in. */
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
      // No state at all (null or undefined): same message as before, `${state?.kind}` was undefined.
      throw new Error('trim cache: unknown state undefined');
    default: {
      // Exhaustive over the typed states; a value from outside them still throws.
      const _exhaustive: never = state;
      throw new Error(`trim cache: unknown state ${kind}`);
    }
  }
}
