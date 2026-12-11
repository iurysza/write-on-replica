// The alternatives panel as an explicit machine (M9).
//
//   { kind: 'closed' }
//   { kind: 'browsing', vid, heldId, spot, draft, before }
//   { kind: 'asking',   vid, heldId, spot, arrived, before }
//
// vid     the target group
// heldId  the group held for the panel (the target, until it is let go), or null
// spot    where in the text the target was asked for; the tabs retarget around it
// draft   there is an empty row at the end that is not a variant yet
// before  the text that was showing before the active variant
// arrived suggestions from the AI that have come but are not variants until the batch is in
//
// While asking, the asking row is the last row: it is the empty row, so `asking && !draft`
// cannot be written down. Anything that takes the asking row away (an undo, a redo, an
// outside cancel) leaves `asking` and calls the AI off first, so a late answer or failure
// finds the panel browsing and is ignored (B1).
//
// Effects:
//   { type: 'cancelAI' }            call off the request under way
//   { type: 'ask', vid }            ask the AI for suggestions for `vid`
//   { type: 'commit' }              put the batch in the document
//   { type: 'failed', reason }      show the asking row shaking with `??` and the reason

import type { PanelEffect, PanelEvent, PanelState } from '../types/machines.ts';
import { isBoolean, isString } from '../types/json.ts';

type Browsing = Extract<PanelState, { kind: 'browsing' }>;

type Open = Exclude<PanelState, { kind: 'closed' }>;

type PanelStep = { state: PanelState; effects: PanelEffect[] };

export const CLOSED: PanelState = Object.freeze({ kind: 'closed' } as const);

const none = (state: PanelState): PanelStep => ({ state, effects: [] });

function browsing(from: Open, patch: Partial<Browsing> = {}): Browsing {
  return { kind: 'browsing', vid: from.vid, heldId: from.heldId, spot: from.spot, draft: false, before: from.before, ...patch };
}

export function transitionPanel(state: PanelState, event: PanelEvent): PanelStep {
  const asking = state.kind === 'asking';
  const offAI: PanelEffect[] = asking ? [{ type: 'cancelAI' }] : [];

  switch (event.type) {
    case 'take':
      return {
        state: { kind: 'browsing', vid: event.vid, heldId: event.heldId ?? event.vid, spot: event.spot ?? (state.kind === 'closed' ? null : state.spot), draft: Boolean(event.draft), before: null },
        effects: offAI,
      };
    case 'close':
      return { state: CLOSED, effects: offAI };
    case 'spot':
      return state.kind === 'closed' ? none(state) : none({ ...state, spot: event.spot });
    case 'letGo':
      return state.kind === 'closed' ? none(state) : none({ ...state, heldId: null });
    case 'before':
      return state.kind === 'closed' ? none(state) : none({ ...state, before: event.before });
    case 'draft':
      // The asking row is the empty row: while asking, it cannot be added or taken away.
      return state.kind === 'browsing' ? none({ ...state, draft: Boolean(event.draft) }) : none(state);
    case 'ask':
      if (state.kind !== 'browsing') return none(state);

      return { state: { kind: 'asking', vid: state.vid, heldId: state.heldId, spot: state.spot, arrived: [], before: state.before }, effects: [{ type: 'ask', vid: state.vid }] };
    case 'arrive':
      return state.kind === 'asking' ? none({ ...state, arrived: [...state.arrived, event.text] }) : none(state);
    case 'finish':
      return state.kind === 'asking' ? { state: browsing(state, { draft: false }), effects: [{ type: 'commit' }] } : none(state);
    case 'fail':
      // Only the asking row can fail. Once the panel has left asking, a late failure
      // belongs to nothing on screen and changes nothing (B1).
      return state.kind === 'asking' ? { state: browsing(state, { draft: true }), effects: [{ type: 'failed', reason: event.reason }] } : none(state);
    case 'cancel':
      // Called off from outside (another target, the context changed): the row waits empty.
      return state.kind === 'asking' ? { state: browsing(state, { draft: true }), effects: offAI } : none(state);
    case 'travel':
      // An undo or redo while asking: the asking row's footing is gone. The AI is called
      // off before the rows are brought in line with the document (B1). `draft` says
      // whether the empty row is still there after the step (a row step taken back has
      // taken it away).
      if (state.kind === 'asking') return { state: browsing(state, { draft: event.draft ?? true }), effects: offAI };

      if (state.kind === 'browsing' && event.draft !== undefined) return none({ ...state, draft: event.draft });

      return none(state);
    default: {
      // Exhaustive over the typed events; a malformed one at run time changes nothing.
      const _exhaustive: never = event;

      return none(state);
    }
  }
}

/** Throws if `state` is not one the panel can be in. */
export function checkPanelState(state: PanelState | null | undefined): void {
  const kind = state?.kind;

  switch (state?.kind) {
    case 'closed':
      return;
    case 'browsing':
      if (!isString(state.vid)) throw new Error('panel: browsing needs a target');

      if (!isBoolean(state.draft)) throw new Error('panel: browsing needs draft');

      return;
    case 'asking':
      if (!isString(state.vid)) throw new Error('panel: asking needs a target');

      if (!Array.isArray(state.arrived)) throw new Error('panel: asking needs arrived');

      if ('draft' in state) throw new Error('panel: asking has no draft flag; its row is the empty row');

      return;
    case undefined:
      // No state at all (null or undefined): same message as before, `${state?.kind}` was undefined.
      throw new Error('panel: unknown state undefined');
    default: {
      // Exhaustive over the typed states; a value from outside them still throws.
      const _exhaustive: never = state;
      throw new Error(`panel: unknown state ${kind}`);
    }
  }
}

/** Whether the empty row is showing (the asking row is one). */
export const hasDraftRow = (state: PanelState): boolean => state.kind === 'asking' || (state.kind === 'browsing' && state.draft);
