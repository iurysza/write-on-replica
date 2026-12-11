// UI font size (Settings ▸ Appearance ▸ Interface): scales chrome text via `--ui-scale`
// on <html> while leaving editor prose controlled solely by Text size.

import { USUAL, uiSizeFrom, cssScaleOf } from '../uisize.ts';

/**
 * @param saved the UI size as it was left.
 * @param laidOut called when the UI size changes so open views (such as Source) re-measure.
 */
export function initUISize({ native, saved = undefined, laidOut = () => {} }) {
  const root = document.documentElement;
  const listeners = new Set();
  let size = USUAL;

  function show(next) {
    const wanted = uiSizeFrom(next);
    const before = size;
    size = wanted;
    const css = cssScaleOf(size);
    if (css) root.style.setProperty('--ui-scale', css);
    else root.style.removeProperty('--ui-scale');
    if (size === before) return;
    laidOut();
    for (const listener of listeners) listener(size);
  }

  /** Shows the UI size and persists it; the shell notifies other windows and Settings. */
  function set(next) {
    const wanted = uiSizeFrom(next);
    if (wanted === size) return;
    show(wanted);
    native.call('settings.set', { uiSize: wanted }).catch(() => {});
  }

  native.on('settings.changed', ({ uiSize }) => {
    if (uiSize !== undefined) show(uiSize);
  });
  show(saved);

  return {
    get size() {
      return size;
    },
    set,
    /** Calls `listener(size)` when the UI size changes. Returns a function that stops it. */
    on(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
