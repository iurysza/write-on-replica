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

export const IDLE = Object.freeze({ kind: 'idle' });

const write = (state) => ({ type: 'write', text: state.text, selection: state.selection });

export function transitionHeldKeys(state, event) {
  const holding = state?.kind === 'holding';
  switch (event?.type) {
    case 'hold': {
      const effects = holding ? [{ type: 'cancelTimer' }, write(state)] : [];
      effects.push({ type: 'startTimer' });
      return { state: { kind: 'holding', text: event.ch, selection: event.selection ?? null }, effects };
    }
    case 'extend': {
      if (!holding) return transitionHeldKeys(IDLE, { type: 'hold', ch: event.ch, selection: event.selection });
      return { state: { kind: 'holding', text: state.text + event.ch, selection: state.selection }, effects: [{ type: 'cancelTimer' }, { type: 'startTimer' }] };
    }
    case 'flush': {
      const effects = holding ? [{ type: 'cancelTimer' }] : [];
      if (event.resetPending) effects.push({ type: 'resetPending' });
      if (holding) effects.push(write(state));
      return { state: IDLE, effects };
    }
    case 'clear': {
      const effects = holding ? [{ type: 'cancelTimer' }] : [];
      if (event.resetPending) effects.push({ type: 'resetPending' });
      return { state: IDLE, effects };
    }
    case 'timeout': {
      if (!holding) return { state: IDLE, effects: [] };
      return { state: IDLE, effects: [{ type: 'resetPending' }, write(state)] };
    }
    default:
      return { state: state ?? IDLE, effects: [] };
  }
}
