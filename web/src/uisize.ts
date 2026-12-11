// The size of the app's UI chrome (cards, menus, sidebars, tooltips, word count, Vim badge).
// Separate from the editor's Text size (web/src/textsize.ts), which scales prose alone.

import { isString } from './types/json.ts';
import type { Incoming } from './types/json.ts';

export type UISizeId = 'small' | 'usual' | 'large';

export interface UISize {
  readonly id: UISizeId;
  readonly label: string;
  readonly scale: number;
}

export const USUAL: UISizeId = 'usual';

export const SIZES: readonly UISize[] = [
  { id: 'small', label: 'Small', scale: 0.88 },
  { id: 'usual', label: 'Default', scale: 1 },
  { id: 'large', label: 'Large', scale: 1.18 },
];

const BY_ID = new Map<string, UISize>(SIZES.map((entry) => [entry.id, entry]));

/** A UI size id the app knows, from what was kept. Anything else is the default. */
export function uiSizeFrom(value: Incoming): UISizeId {
  if (!isString(value)) return USUAL;

  if (value === 'default') return USUAL;

  return BY_ID.get(value)?.id ?? USUAL;
}

/** The root `--ui-scale` factor for `value`, or null when the stylesheet default (1) stands. */
export function cssScaleOf(value: Incoming): string | null {
  const id = uiSizeFrom(value);

  return id === USUAL ? null : String(scaleOf(id));
}

/** Numeric scale factor for `value`. */
export function scaleOf(value: Incoming): number {
  return BY_ID.get(uiSizeFrom(value))?.scale ?? 1;
}
