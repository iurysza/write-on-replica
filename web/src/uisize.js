// The size of the app's UI chrome (cards, menus, sidebars, tooltips, word count, Vim badge).
// Separate from the editor's Text size (web/src/textsize.js), which scales prose alone.

export const USUAL = 'usual';

export const SIZES = [
  { id: 'small', label: 'Small', scale: 0.88 },
  { id: 'usual', label: 'Default', scale: 1 },
  { id: 'large', label: 'Large', scale: 1.18 },
];

const BY_ID = new Map(SIZES.map((entry) => [entry.id, entry]));

/** A UI size id the app knows, from what was kept. Anything else is the default. */
export function uiSizeFrom(value) {
  if (typeof value !== 'string') return USUAL;
  if (value === 'default') return USUAL;
  return BY_ID.has(value) ? value : USUAL;
}

/** The root `--ui-scale` factor for `value`, or null when the stylesheet default (1) stands. */
export function cssScaleOf(value) {
  const id = uiSizeFrom(value);
  return id === USUAL ? null : String(BY_ID.get(id).scale);
}

/** Numeric scale factor for `value`. */
export function scaleOf(value) {
  return BY_ID.get(uiSizeFrom(value)).scale;
}
