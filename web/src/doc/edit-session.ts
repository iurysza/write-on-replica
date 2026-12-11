import type { EditSessionEffect, EditSessionEvent, EditSessionState } from '../types/machines.ts';
import { assertNever } from '../types/assert.ts';
import type { Incoming } from '../types/json.ts';
import { isString } from '../types/json.ts';

export interface EditSessionStep {
  state: EditSessionState;
  effects: EditSessionEffect[];
}

export const initialEditSession = (): EditSessionState => ({ kind: 'idle' });

const IDLE: EditSessionState = { kind: 'idle' };

export function insertsText(inputType: Incoming): boolean {
  if (!isString(inputType) || !inputType.startsWith('insert')) return false;

  if (inputType === 'insertParagraph' || inputType === 'insertLineBreak') return false;

  return !inputType.startsWith('insertFrom') || inputType === 'insertFromComposition';
}

export function transitionEditSession(state: EditSessionState, event: EditSessionEvent): EditSessionStep {
  switch (event.type) {
    case 'beforeInput':
      if (state.kind === 'composing') return { state, effects: [] };

      if (event.inserts && event.canType === false) return { state, effects: [{ type: 'cancel' }] };

      return { state: { kind: 'native', before: event.before, key: event.key }, effects: [] };
    case 'input':
      if (state.kind === 'composing') return { state, effects: [] };

      return { state: IDLE, effects: [{ type: 'sync', before: state.kind === 'native' ? state.before : null, key: state.kind === 'native' ? state.key : null }] };
    case 'compositionStart':
      if (state.kind === 'composing') return { state, effects: [] };

      return {
        state: { kind: 'composing', before: state.kind === 'native' ? state.before : event.before, key: state.kind === 'native' ? state.key : 'type' },
        effects: [],
      };
    case 'compositionEnd': {
      const before = state.kind === 'idle' ? null : state.before;
      const key = state.kind === 'idle' ? null : state.key;

      if (event.canType === false) return { state: IDLE, effects: [{ type: 'revert' }] };

      return { state: IDLE, effects: [{ type: 'sync', before, key }] };
    }

    case 'reset':
      return { state: IDLE, effects: [] };
    default:
      return assertNever(event, 'edit session: unknown event');
  }
}
