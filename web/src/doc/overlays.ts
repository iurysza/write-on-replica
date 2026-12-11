import type { ActiveOverlay, OverlayEffect, OverlayEvent, OverlayState } from '../types/machines.ts';

export interface OverlayStep {
  state: OverlayState;
  effects: OverlayEffect[];
}

export const NONE: OverlayState = Object.freeze({ kind: 'none' } as const);
export const KINDS: readonly ActiveOverlay['kind'][] = Object.freeze(['palette', 'card', 'source', 'labMenu', 'shareMenu'] as const);

const same = (a: OverlayState, b: ActiveOverlay): boolean => 
  // Kinds already match, so checking `b` too only narrows it for the compiler.
  a.kind === b.kind && (a.kind !== 'card' || b.kind !== 'card' || a.name === b.name);

export function transitionOverlay(
  state: OverlayState | null | undefined,
  event: OverlayEvent | null | undefined,
): OverlayStep {
  const current = state ?? NONE;

  switch (event?.type) {
    case 'open': {
      const next: ActiveOverlay | null | undefined = event.overlay;

      if (!next || !KINDS.includes(next.kind)) return { state: current, effects: [] };
      const effects: OverlayEffect[] = [{ type: 'closeMenu' }];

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
    register(kind: ActiveOverlay['kind'], close: (overlay: ActiveOverlay) => void) {
      closers.set(kind, close);
    },
    registerMenu(close: () => void) {
      closeMenu = close;
    },
    opening: (overlay: ActiveOverlay) => step({ type: 'open', overlay }),
    closed: (kind: ActiveOverlay['kind']) => step({ type: 'closed', kind }),
    current: (): OverlayState => state,
    isOpen: (kind: OverlayState['kind']) => state.kind === kind,
  };
}

export type Overlays = ReturnType<typeof createOverlays>;
