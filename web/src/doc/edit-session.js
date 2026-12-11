// A native edit in flight, as one tagged value (M24).
//
//   { kind: 'idle' }                     nothing is being typed by the browser
//   { kind: 'native', before, key }      the browser is making an edit; `before` is the
//                                        snapshot to record when it is read back
//   { kind: 'composing', before, key }   an input method owns the text until it commits
//
// `transitionEditSession(state, event)` answers `{ state, effects }`. Effects:
//   { type: 'sync', before, key }   read the DOM back into the document, recording `before`
//   { type: 'revert' }              throw away what the DOM shows: render the document again
//   { type: 'cancel' }              stop the browser's edit (preventDefault)
//
// Events:
//   { type: 'beforeInput', before, key, canType, inserts }  a native edit is about to happen;
//                         `inserts` says it puts text in, which `canType: false` refuses
//   { type: 'input' }                                      the browser made its edit
//   { type: 'compositionStart', before, canType }
//   { type: 'compositionEnd', canType }
//   { type: 'reset' }                                      a new document was loaded
//
// Pure: no DOM.

/**
 * @typedef {import('../types/machines.d.ts').EditSessionState} EditSessionState
 * @typedef {import('../types/machines.d.ts').EditSessionEvent} EditSessionEvent
 * @typedef {import('../types/machines.d.ts').EditSessionEffect} EditSessionEffect
 */

/** @returns {EditSessionState} */
export const initialEditSession = () => ({ kind: 'idle' });

/** @type {EditSessionState} */
const IDLE = { kind: 'idle' };

/**
 * Whether an `inputType` is typing: text from the keyboard, a dead key or an input method.
 * Pastes and drops are commands of their own, and Return and deleting are not text.
 */
export function insertsText(inputType) {
  if (typeof inputType !== 'string' || !inputType.startsWith('insert')) return false;
  if (inputType === 'insertParagraph' || inputType === 'insertLineBreak') return false;
  return !inputType.startsWith('insertFrom') || inputType === 'insertFromComposition';
}

/**
 * @param {EditSessionState} state
 * @param {EditSessionEvent} event
 * @returns {{ state: EditSessionState, effects: EditSessionEffect[] }}
 */
export function transitionEditSession(state, event) {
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
    default: {
      /** @type {never} */
      const unknown = event;
      throw new Error(`edit session: unknown event ${/** @type {any} */ (unknown)?.type}`);
    }
  }
}
