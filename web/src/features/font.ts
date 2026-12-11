// The font of the text of the piece, chosen in Settings. It is kept with the other
// settings, so it holds from one launch to the next, and every open window follows when it
// is changed. A font that is not on this Mac (it was removed, or the settings came from
// another Mac) leaves the text in the usual font.
//
// The stylesheets take the font from one property on <html>: --write. The editor, the
// versions in the alternatives panel, Overflow and the source view are set in it.

import { USUAL, nameFrom, familyOf, stackOf } from '../font.ts';
import type { Native } from '../native.ts';
import type { Incoming } from '../types/json.ts';

/**
 * Whether the page can set text in `family` (as a stylesheet names it). The same words are
 * measured with two different fonts to fall back on: if the family is there, it is used
 * both times and the two are as wide as each other.
 */
export function resolves(family: string): boolean {
  const probe = document.createElement('span');
  probe.textContent = 'How wide is this, il1 mwMW 0123456789?';
  probe.style.cssText = 'position:absolute;left:0;top:0;visibility:hidden;white-space:pre;pointer-events:none;font-size:48px';
  document.body.append(probe);

  const wide = (behind: string): number => {
    probe.style.fontFamily = `${family}, ${behind}`;

    return probe.getBoundingClientRect().width;
  };

  const same = Math.abs(wide('monospace') - wide('serif')) < 0.01;
  probe.remove();

  return same;
}

export interface FontOptions {
  native: Native;
  /** The font as it was left: any value, read as a font name or the usual one. */
  saved?: Incoming;
  /** Called when the text has been set in another font, for what is measured from the text to be measured again. */
  laidOut?: () => void;
}

/** The font handle. */
export interface FontHandle {
  /** The font Settings names. */
  readonly chosen: string;
  /** The font the text is set in. */
  readonly shown: string;
  /** Calls `listener(name)` when the text is set in another font. Returns a function that stops it. */
  on(listener: (name: string) => void): () => boolean;
}

export function initFont({ native, saved = undefined, laidOut = () => {} }: FontOptions): FontHandle {
  const root = document.documentElement;
  const listeners = new Set<(name: string) => void>();
  let chosen = USUAL; // what Settings says
  let shown = USUAL; // what the text is set in: the same, unless that font is not here

  function show(next: string): void {
    chosen = nameFrom(next);
    const before = shown;
    shown = chosen === USUAL || resolves(familyOf(chosen)) ? chosen : USUAL;
    const stack = stackOf(shown);

    if (stack) root.style.setProperty('--write', stack);
    else root.style.removeProperty('--write');

    if (shown === before) return;
    laidOut();

    for (const listener of listeners) listener(shown);
  }

  // Chosen in Settings.
  native.on('settings.changed', ({ font }) => {
    if (font !== undefined) show(font);
  });
  show(nameFrom(saved));

  return {
    get chosen() {
      return chosen;
    },
    get shown() {
      return shown;
    },
    on(listener) {
      listeners.add(listener);

      return () => listeners.delete(listener);
    },
  };
}
