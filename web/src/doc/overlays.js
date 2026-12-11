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

/**
 * @typedef {import('../types/machines.d.ts').OverlayState} OverlayState
 * @typedef {import('../types/machines.d.ts').ActiveOverlay} ActiveOverlay
 * @typedef {import('../types/machines.d.ts').OverlayEvent} OverlayEvent
 * @typedef {import('../types/machines.d.ts').OverlayEffect} OverlayEffect
 */

/** @type {OverlayState} */
export const NONE = Object.freeze({ kind: 'none' });
export const KINDS = Object.freeze(['palette', 'card', 'source', 'labMenu']);

const same = (a, b) => a.kind === b.kind && (a.kind !== 'card' || a.name === b.name);

/**
 * @param {OverlayState | null | undefined} state
 * @param {OverlayEvent | null | undefined} event
 * @returns {{ state: OverlayState, effects: OverlayEffect[] }}
 */
export function transitionOverlay(state, event) {
  const current = state ?? NONE;
  switch (event?.type) {
    case 'open': {
      const next = event.overlay;
      if (!next || !KINDS.includes(next.kind)) return { state: current, effects: [] };
      /** @type {OverlayEffect[]} */
      const effects = [{ type: 'closeMenu' }];
      // Another kind is open: it closes first. (One card for another just swaps the card.)
      if (current.kind !== 'none' && current.kind !== next.kind) effects.push({ type: 'close', overlay: current });
      return { state: same(current, next) ? current : { ...next }, effects };
    }
    case 'closed':
      return { state: current.kind === event.kind ? NONE : current, effects: [] };
    default:
      return { state: current, effects: [] };
  }
}

/**
 * The page's one overlay coordinator. Each overlay registers how it is closed by another
 * opening; each calls `opening(overlay)` before it shows and `closed(kind)` once it is shut.
 */
export function createOverlays() {
  let state = NONE;
  const closers = new Map();
  let closeMenu = () => {};

  function step(event) {
    const result = transitionOverlay(state, event);
    state = result.state;
    for (const effect of result.effects) {
      if (effect.type === 'closeMenu') closeMenu();
      else if (effect.type === 'close') closers.get(effect.overlay.kind)?.(effect.overlay);
    }
  }

  return {
    /** How an overlay of `kind` is closed when another one opens over it. */
    register(kind, close) {
      closers.set(kind, close);
    },
    /** How the context menu is closed when an overlay opens. */
    registerMenu(close) {
      closeMenu = close;
    },
    opening: (overlay) => step({ type: 'open', overlay }),
    closed: (kind) => step({ type: 'closed', kind }),
    current: () => state,
    isOpen: (kind) => state.kind === kind,
  };
}
