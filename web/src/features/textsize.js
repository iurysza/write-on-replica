// The size of the text of the piece: larger, smaller, and back to the usual. The size is
// kept with the other settings, so it holds from one launch to the next, and every open
// window follows when it is changed in one of them or in Settings.
//
// The stylesheets take the size from three properties on <html>: --size, --line (the
// distance between lines) and --scale (how much larger than usual, for what is measured
// from the text). The marks are drawn from the same scale (editor/decor.js).

import { USUAL, sizeFrom, larger, smaller, scaleOf, lineOf } from '../textsize.js';

export function initTextSize({ commands, native, decor, saved = undefined }) {
  const root = document.documentElement;
  const listeners = new Set();
  let size = USUAL;

  function show(next) {
    size = sizeFrom(next);
    if (size === USUAL) {
      for (const name of ['--size', '--line', '--scale']) root.style.removeProperty(name);
    } else {
      root.style.setProperty('--size', `${size}px`);
      root.style.setProperty('--line', `${lineOf(size)}px`);
      root.style.setProperty('--scale', String(scaleOf(size)));
    }
    decor?.setScale(scaleOf(size));
    for (const listener of listeners) listener(size);
  }

  /** Shows the size and keeps it. The shell tells the other windows and Settings. */
  function set(next) {
    const wanted = sizeFrom(next);
    if (wanted === size) return;
    show(wanted);
    native.call('settings.set', { textSize: wanted }).catch(() => {});
  }

  commands.register('view.fontLarger', () => set(larger(size)), { enabled: () => larger(size) !== size });
  commands.register('view.fontSmaller', () => set(smaller(size)), { enabled: () => smaller(size) !== size });
  commands.register('view.fontReset', () => set(USUAL), { enabled: () => size !== USUAL });
  // Changed in another window, or in Settings.
  native.on('settings.changed', ({ textSize }) => {
    if (textSize !== undefined) show(textSize);
  });
  show(saved);

  return {
    get size() {
      return size;
    },
    set,
    /** Calls `listener(size)` when the size changes. Returns a function that stops it. */
    on(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
