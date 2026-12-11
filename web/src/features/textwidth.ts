// The width of the writing column, chosen in Settings. It is kept with the other settings,
// so it holds from one launch to the next, and every open window follows when it is changed.
//
// The stylesheets take the width from one property on <html>: --column. Narrower windows
// still clamp the page inside the gutters (web/styles/editor.css).

import { USUAL, widthFrom, cssWidthOf } from '../textwidth.ts';
import type { WidthId } from '../textwidth.ts';
import type { Native } from '../native.ts';
import type { Incoming } from '../types/json.ts';

export interface TextWidthOptions {
  native: Native;
  /** The width as it was left: any value, read as a width or the usual one. */
  saved?: Incoming;
  /** Called when the column width changes, for marks, caret and source view to measure again at once. */
  laidOut?: () => void;
}

/** The text width handle. */
export interface TextWidthHandle {
  readonly width: WidthId;
  /** Shows the width and keeps it. */
  set(next: WidthId): void;
  /** Calls `listener(width)` when the width changes. Returns a function that stops it. */
  on(listener: (width: WidthId) => void): () => boolean;
}

export function initTextWidth({ native, saved = undefined, laidOut = () => {} }: TextWidthOptions): TextWidthHandle {
  const root = document.documentElement;
  const listeners = new Set<(width: WidthId) => void>();
  let width: WidthId = USUAL;

  function show(next: WidthId): void {
    const wanted = widthFrom(next);
    const before = width;
    width = wanted;
    const css = cssWidthOf(width);

    if (css) root.style.setProperty('--column', css);
    else root.style.removeProperty('--column');

    if (width === before) return;
    laidOut();

    for (const listener of listeners) listener(width);
  }

  /** Shows the width and keeps it. The shell tells the other windows and Settings. */
  function set(next: WidthId): void {
    const wanted = widthFrom(next);

    if (wanted === width) return;
    show(wanted);
    native.call('settings.set', { textWidth: wanted }).catch(() => {});
  }

  // Changed in another window, or in Settings.
  native.on('settings.changed', ({ textWidth }) => {
    if (textWidth !== undefined) show(widthFrom(textWidth));
  });
  show(widthFrom(saved));

  return {
    get width() {
      return width;
    },
    set,
    on(listener) {
      listeners.add(listener);

      return () => listeners.delete(listener);
    },
  };
}
