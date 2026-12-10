// The width of the writing column. The app comes with 780px (web/styles/base.css); a person
// can narrow or widen it, or let it fill the window inside the gutters.

export const USUAL = 'usual';

export const WIDTHS = [
  { id: 'narrow', label: 'Narrow (600 px)', css: '600px', px: 600 },
  { id: 'compact', label: 'Compact (680 px)', css: '680px', px: 680 },
  { id: 'usual', label: 'Default (780 px)', css: '780px', px: 780 },
  { id: 'wide', label: 'Wide (920 px)', css: '920px', px: 920 },
  { id: 'wider', label: 'Wider (1120 px)', css: '1120px', px: 1120 },
  { id: 'full', label: 'Full', css: '100%', px: null },
];

const BY_ID = new Map(WIDTHS.map((entry) => [entry.id, entry]));

/** A width id the app knows, from what was kept. Anything else is the usual. */
export function widthFrom(value) {
  if (typeof value !== 'string') return USUAL;
  return BY_ID.has(value) ? value : USUAL;
}

/** The CSS value for `--column`, or null when the stylesheet's usual value should stand. */
export function cssWidthOf(value) {
  const id = widthFrom(value);
  return id === USUAL ? null : BY_ID.get(id).css;
}
