// UI font size (Settings ▸ Appearance ▸ Interface): scales chrome text via `--ui-scale`
// on <html> while leaving editor prose controlled solely by Text size.

import { USUAL, uiSizeFrom, cssScaleOf } from '../uisize.ts';
import type { UISizeId } from '../uisize.ts';
import type { Native } from '../native.ts';
import type { Incoming } from '../types/json.ts';

export interface UISizeOptions {
  native: Native;
  saved?: Incoming;
  laidOut?: () => void;
}

export interface UISizeHandle {
  readonly size: UISizeId;
  set(next: UISizeId): void;
  on(listener: (size: UISizeId) => void): () => boolean;
}

export function initUISize({ native, saved = undefined, laidOut = () => {} }: UISizeOptions): UISizeHandle {
  const root = document.documentElement;
  const listeners = new Set<(size: UISizeId) => void>();
  let size: UISizeId = USUAL;

  function show(next: UISizeId): void {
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

  function set(next: UISizeId): void {
    const wanted = uiSizeFrom(next);

    if (wanted === size) return;
    show(wanted);
    native.call('settings.set', { uiSize: wanted }).catch(() => {});
  }

  native.on('settings.changed', ({ uiSize }) => {
    if (uiSize !== undefined) show(uiSizeFrom(uiSize));
  });
  show(uiSizeFrom(saved));

  return {
    get size() {
      return size;
    },
    set,
    on(listener) {
      listeners.add(listener);

      return () => listeners.delete(listener);
    },
  };
}
