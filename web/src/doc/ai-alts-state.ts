// AI alternatives as an explicit machine (M8).
//
//   { kind: 'idle' }
//   { kind: 'streaming', id, vid, returning, context, waiting, shown, ended }
//   { kind: 'sealed' }                                  the window is closing: no more asks
//
// id        the request's own number, so a late event from an older request is told apart
// vid       the group asked about
// returning the command came from the text in a mode where typing is not writing
// context   the target's paragraph with the target itself left out (see contextFor): while
//           it streams, an edit around the target makes the suggestions stale (B4)
// waiting   suggestions accepted but not shown yet
// shown     suggestions shown in the panel, in order
// ended     null while the answer is still coming, then { kind: 'ok' } or { kind: 'error', message }
//
// Effects:
//   { type: 'cancel' }                     call the stream off
//   { type: 'show', text }                 show one suggestion in the panel
//   { type: 'commit', vid, texts, returning } put the batch in the document
//   { type: 'fail', message }              tell the panel it did not work
//   { type: 'callOff' }                    tell the panel its asking is over (context changed)

import { textOf, locateGroup } from './blocks.ts';
import type { Block } from '../types/doc.ts';
import type { AIAltsEffect, AIAltsEvent, AIAltsState } from '../types/machines.ts';
import { isString } from '../types/json.ts';

type Streaming = Extract<AIAltsState, { kind: 'streaming' }>;

type AIAltsStep = { state: AIAltsState; effects: AIAltsEffect[] };

export const IDLE: AIAltsState = Object.freeze({ kind: 'idle' } as const);
export const SEALED: AIAltsState = Object.freeze({ kind: 'sealed' } as const);
export const NOTHING_NEW = 'The AI had nothing new to offer.';

// Stands in for the target in its context; not a character typed text holds.
const HOLE = '\u0000';

/**
 * The text around group `vid`: its block's text with the group's own span replaced by a
 * placeholder. Cycling the group, or the panel changing what it shows, leaves this as it
 * is; an edit to the sentence or paragraph around it does not. Null if the group is gone.
 */
export function contextFor(blocks: Block[], vid: string): string | null {
  const where = locateGroup(blocks, vid);

  if (!where) return null;
  const text = textOf(blocks[where.block]);
  // Showing another variant may turn an "a" just before the group into "an" (showVariant's
  // agreeArticle): that is the target's doing, not an edit around it.
  const lead = text.slice(0, where.start).replace(/(^|[^\p{L}\p{N}])(?:a|an)(\s+)$/iu, '$1a$2');

  return `${where.block}${HOLE}${lead}${HOLE}${text.slice(where.end)}`;
}

const streaming = (state: Streaming, patch: Partial<Streaming>): Streaming => ({ ...state, ...patch });
const isFor = (state: AIAltsState, id: number): state is Streaming => state.kind === 'streaming' && state.id === id;

export function transitionAIAlts(state: AIAltsState, event: AIAltsEvent): AIAltsStep {
  switch (event.type) {
    case 'start': {
      if (state.kind === 'sealed') return { state, effects: [] };
      const effects: AIAltsEffect[] = state.kind === 'streaming' ? [{ type: 'cancel' }] : [];

      return {
        state: { kind: 'streaming', id: event.id, vid: event.vid, returning: Boolean(event.returning), context: event.context, waiting: [], shown: [], ended: null },
        effects,
      };
    }

    case 'accept': {
      // Lines that came and passed the filter. Once all that was asked for is here, the
      // stream is called off: some models go on until they run out of room.
      if (!isFor(state, event.id) || state.ended) return { state, effects: [] };
      const waiting = [...state.waiting, ...event.texts];

      if (state.shown.length + waiting.length >= event.count) {
        return { state: streaming(state, { waiting, ended: { kind: 'ok' } }), effects: [{ type: 'cancel' }] };
      }

      return { state: streaming(state, { waiting }), effects: [] };
    }

    case 'done':
      if (!isFor(state, event.id) || state.ended) return { state, effects: [] };

      return { state: streaming(state, { ended: { kind: 'ok' } }), effects: [] };
    case 'error': {
      if (!isFor(state, event.id) || state.ended) return { state, effects: [] };
      // The line that was still coming is not whole, and is left out; what came whole stands.
      const some = state.shown.length + state.waiting.length > 0;

      return { state: streaming(state, { ended: some ? { kind: 'ok' } : { kind: 'error', message: event.message } }), effects: [] };
    }

    case 'step': {
      // One suggestion at a time; when the answer is over and all are shown, the outcome.
      if (!isFor(state, event.id)) return { state, effects: [] };

      if (state.waiting.length) {
        const [text, ...rest] = state.waiting;

        return { state: streaming(state, { waiting: rest, shown: [...state.shown, text] }), effects: [{ type: 'show', text }] };
      }

      if (!state.ended) return { state, effects: [] };

      if (state.ended.kind === 'error') return { state: IDLE, effects: [{ type: 'fail', message: state.ended.message }] };

      if (state.shown.length === 0) return { state: IDLE, effects: [{ type: 'fail', message: NOTHING_NEW }] };

      return { state: IDLE, effects: [{ type: 'commit', vid: state.vid, texts: state.shown, returning: state.returning }] };
    }

    case 'edited':
      // The document changed while streaming. `context` is what is around the target now,
      // null if the target is gone: anything but what it was asked in calls it off (B4).
      if (state.kind !== 'streaming' || event.context === state.context) return { state, effects: [] };

      return { state: IDLE, effects: [{ type: 'cancel' }, { type: 'callOff' }] };
    case 'stop':
      if (state.kind !== 'streaming') return { state, effects: [] };

      return { state: IDLE, effects: [{ type: 'cancel' }] };
    case 'seal':
      return { state: SEALED, effects: state.kind === 'streaming' ? [{ type: 'cancel' }] : [] };
    default: {
      // Exhaustive over the typed events; a malformed one at run time changes nothing.
      const _exhaustive: never = event;

      return { state, effects: [] };
    }
  }
}

/** Throws if `state` is not one the machine can be in. */
export function checkAIAltsState(state: AIAltsState | null | undefined): void {
  const kind = state?.kind;

  switch (state?.kind) {
    case 'idle':
    case 'sealed':
      return;
    case 'streaming':
      if (!isString(state.vid) || !Array.isArray(state.waiting) || !Array.isArray(state.shown)) throw new Error('ai alts: streaming needs vid, waiting and shown');

      if (state.ended !== null && state.ended.kind !== 'ok' && state.ended.kind !== 'error') throw new Error('ai alts: bad ended');

      return;
    case undefined:
      // No state at all (null or undefined): same message as before, `${state?.kind}` was undefined.
      throw new Error('ai alts: unknown state undefined');
    default: {
      // Exhaustive over the typed states; a value from outside them still throws.
      const _exhaustive: never = state;
      throw new Error(`ai alts: unknown state ${kind}`);
    }
  }
}
