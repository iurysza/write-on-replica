// The page's view of its document (pure, no DOM): whether it is loading a document,
// ready for the person, or closing, and what the shell was last told about it.
//
//   'loading'  a document is being put into the editor; its changes are not the writer's
//   'ready'    the person is writing; changes count and are told to the shell
//   'closing'  the shell took the last text for a closing window: absorbing. Nothing that
//              happens after it (late AI arrivals, timers) is counted or told.
//
// `transitionFileView(state, event) -> { state, effects }`. Effects:
//   { type: 'markChanged' }   tell the autosave machine the writer changed something
//   { type: 'tell', payload } send `doc.state` to the shell
//   { type: 'arm-settle' }    (re)start the settle timer
//   { type: 'disarm-settle' } stop it
//   { type: 'seal' }          stop AI and anything else that could still change the text

export const RECOVERED_UNEXPECTED = 'Recovered after Write On quit unexpectedly. Kept here until you save it to a file.';
export const RECOVERED_KEPT = 'Unsaved changes could not be written to the original file. Kept here until you save it to a file.';

/** What the Save icon says about a recovered draft: a crash only when the shell says so. */
export function recoveredNote(start) {
  return start?.unexpected === false ? RECOVERED_KEPT : RECOVERED_UNEXPECTED;
}

/**
 * @typedef {import('../types/machines.d.ts').FileViewState} FileViewState
 * @typedef {import('../types/machines.d.ts').FileViewEffect} FileViewEffect
 */

/** @returns {FileViewState} */
export function initialFileView() {
  return { kind: 'loading', dirty: false, settling: false, told: null };
}

/** The `doc.state` payload: everything the shell shows, with the revision it is true of. */
export function docStatePayload({ dirty, revision, name, flags, can }) {
  return { dirty, revision, name, flags, can };
}

function tell(s, payload, force, effects) {
  const key = JSON.stringify(payload);
  if (!force && key === s.told) return s;
  effects.push({ type: 'tell', payload });
  return { ...s, told: key };
}

/**
 * Events:
 *   { type: 'load' }                                  a document starts going into the editor
 *   { type: 'shown', dirty, payload }                 it is in; `payload` is the doc.state to tell
 *   { type: 'change', counts, payload }               the editor changed; `counts` if it is the writer's
 *                                                     (payload.revision is from before the edit)
 *   { type: 'settled', dirty, payload }               the settle timer fired with the text compared
 *   { type: 'autosaved', dirty, force, payload }      the autosave machine reported
 *   { type: 'ui', payload }                           a view flag changed
 *   { type: 'seal' }                                  the shell asked for the closing flush
 */
/**
 * @param {FileViewState} state
 * @param {any} event
 * @returns {{ state: FileViewState, effects: FileViewEffect[] }}
 */
export function transitionFileView(state, event) {
  /** @type {FileViewEffect[]} */
  const effects = [];
  let s = state;
  if (s.kind === 'closing' && event.type !== 'seal') return { state: s, effects };
  switch (event.type) {
    case 'load':
      if (s.settling) effects.push({ type: 'disarm-settle' });
      s = { ...s, kind: 'loading', settling: false };
      break;
    case 'shown':
      s = { ...s, kind: 'ready', dirty: Boolean(event.dirty) };
      s = tell(s, { ...event.payload, dirty: s.dirty }, false, effects);
      break;
    case 'change': {
      if (s.kind === 'loading') break;
      let told = event.payload;
      if (event.counts) {
        s = { ...s, dirty: true };
        // markChanged bumps the autosave revision by one before the shell is told.
        effects.push({ type: 'markChanged' });
        told = { ...told, revision: told.revision + 1 };
      }
      s = tell(s, { ...told, dirty: s.dirty }, false, effects);
      effects.push({ type: 'arm-settle' });
      s = { ...s, settling: true };
      break;
    }
    case 'settled':
      s = { ...s, settling: false, dirty: Boolean(event.dirty) };
      s = tell(s, { ...event.payload, dirty: s.dirty }, false, effects);
      break;
    case 'autosaved':
      s = { ...s, dirty: Boolean(event.dirty) };
      s = tell(s, { ...event.payload, dirty: s.dirty }, Boolean(event.force), effects);
      break;
    case 'ui':
      if (s.kind === 'loading') break;
      s = tell(s, { ...event.payload, dirty: s.dirty }, false, effects);
      break;
    case 'seal':
      if (s.kind === 'closing') break;
      if (s.settling) effects.push({ type: 'disarm-settle' });
      effects.push({ type: 'seal' });
      s = { ...s, kind: 'closing', settling: false };
      break;
    default:
      throw new Error(`unknown file view event: ${event.type}`);
  }
  return { state: s, effects };
}
