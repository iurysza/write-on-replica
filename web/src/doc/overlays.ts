// The one modal overlay over the page: the palette, a card, the source view or the Lab's
// menu. At most one is open: opening any of them closes whichever other one is open, and
// the context menu, first. So a card can never sit over the palette (C2) or over the source
// view (C3) with the keyboard in the text behind them.
//
// State: { kind: 'none' } | { kind: 'palette' } | { kind: 'card', name } | { kind: 'source' } | { kind: 'labMenu' }
//
// Events:
//   { type: 'open', overlay }   an overlay is about to open (overlay is one of the states above)
//   { type: 'closed', kind }    an overlay of this kind has closed, by itself or when told to
//
// Effects:
//   { type: 'closeMenu' }            close the context menu
//   { type: 'close', overlay }       close the overlay that was open, before the next one shows
//
// Pure: features/ do the closing. createOverlays() runs the effects through closers the
// features register, and never touches the page itself.

import type { ActiveOverlay, OverlayEffect, OverlayEvent, OverlayState } from '../types/machines.ts';

/** What one overlay event leads to: the next state and the effects to run. */
export interface OverlayStep {
  state: OverlayState;
  effects: OverlayEffect[];
}

export const NONE: OverlayState = Object.freeze({ kind: 'none' } as const);
export const KINDS: readonly ActiveOverlay['kind'][] = Object.freeze(['palette', 'card', 'source', 'labMenu'] as const);

const same = (a: OverlayState, b: ActiveOverlay): boolean => 
  // Kinds already match, so checking `b` too only narrows it for the compiler.
  a.kind === b.kind && (a.kind !== 'card' || b.kind !== 'card' || a.name === b.name);

export function transitionOverlay(
  state: OverlayState | null | undefined,
  event: OverlayEvent | null | undefined,
): OverlayStep {
  const current = state ?? NONE;

  // A missing or unknown event leaves the overlay as it is (the default branch).
  switch (event?.type) {
    case 'open': {
      const next: ActiveOverlay | null | undefined = event.overlay;

      if (!next || !KINDS.includes(next.kind)) return { state: current, effects: [] };
      const effects: OverlayEffect[] = [{ type: 'closeMenu' }];

      // Another kind is open: it closes first. (One card for another just swaps the card.)
      if (current.kind !== 'none' && current.kind !== next.kind) effects.push({ type: 'close', overlay: current });

      return { state: same(current, next) ? current : { ...next }, effects };
    }

    case 'closed':
      return { state: current.kind === event.kind ? NONE : current, effects: [] };
    case undefined:
      return { state: current, effects: [] };
    default: {
      // Exhaustive over the typed events; a malformed one at run time changes nothing.
      const _exhaustive: never = event;

      return { state: current, effects: [] };
    }
  }
}

/**
 * The page's one overlay coordinator. Each overlay registers how it is closed by another
 * opening; each calls `opening(overlay)` before it shows and `closed(kind)` once it is shut.
 */
export function createOverlays() {
  let state = NONE;
  const closers = new Map<ActiveOverlay['kind'], (overlay: ActiveOverlay) => void>();
  let closeMenu = (): void => {};

  function step(event: OverlayEvent) {
    const result = transitionOverlay(state, event);
    state = result.state;

    for (const effect of result.effects) {
      if (effect.type === 'closeMenu') closeMenu();
      else if (effect.type === 'close') closers.get(effect.overlay.kind)?.(effect.overlay);
    }
  }

  return {
    /** How an overlay of `kind` is closed when another one opens over it. */
    register(kind: ActiveOverlay['kind'], close: (overlay: ActiveOverlay) => void) {
      closers.set(kind, close);
    },
    /** How the context menu is closed when an overlay opens. */
    registerMenu(close: () => void) {
      closeMenu = close;
    },
    opening: (overlay: ActiveOverlay) => step({ type: 'open', overlay }),
    closed: (kind: ActiveOverlay['kind']) => step({ type: 'closed', kind }),
    current: (): OverlayState => state,
    isOpen: (kind: OverlayState['kind']) => state.kind === kind,
  };
}

/** The overlay coordinator features register with. */
export type Overlays = ReturnType<typeof createOverlays>;
