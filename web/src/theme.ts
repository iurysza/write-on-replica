// A theme: the colors of the app, as one small file of named colors in web/themes. This
// module is the whole of what is known about them that is not a color: which names a file
// must give and which it may, how the ones it leaves out are worked out from the ones it
// gives, how the page is told (the custom properties of styles/base.css), how far a
// translucent window may let what is behind it through, and what is asked of a theme for
// its text and marks to be readable. Nothing here touches the page: tests/unit/theme.test.js
// runs it over every file in web/themes.

import { isJsonArray, isJsonObject, isNumber, isString } from './types/json.ts';
import type { Incoming, JsonValue } from './types/json.ts';

/** The theme the app comes in, and the one it is in unless another is chosen. Its colors are those of styles/base.css. */
export const USUAL = 'write-on';

/** The light theme the app is in when a light one is asked for and none has been chosen. */
export const USUAL_LIGHT = 'write-on-light';

/** A color as three numbers, red, green and blue, 0 to 255 (fractions while mixing). */
export type RGB = readonly [number, number, number];

/** The colors every theme gives. */
export const REQUIRED = ['bg', 'text', 'accent', 'sentence-dot', 'paragraph-dot', 'lab'] as const;

export type RequiredColor = (typeof REQUIRED)[number];

/**
 * The colors a theme may give, and what each is when it does not: the ground with so much
 * of another color mixed in.
 */
export const DERIVED = {
  panel: ['text', 0.03],
  popover: ['text', 0.07],
  'popover-edge': ['text', 0.16],
  edge: ['text', 0.12],
  'dim-icon': ['text', 0.46],
  'dim-text': ['text', 0.62],
  faint: ['text', 0.14],
  'faint-lit': ['text', 0.34],
  tip: ['text', 0.36],
  'lab-label': ['text', 0.62],
  'lab-dash': ['text', 0.38],
  hover: ['accent', 1],
  'paragraph-bar': ['paragraph-dot', 0.6],
  ring: ['text', 0.42],
} as const satisfies Record<string, readonly [RequiredColor, number]>;

export type DerivedColor = keyof typeof DERIVED;

export type ColorName = RequiredColor | DerivedColor;

/** Every color of a theme, by name. */
export type ThemeColors = Record<ColorName, RGB>;

export type ThemeKind = 'light' | 'dark';

/** A theme as the app holds it: every color there is as three numbers. */
export interface Theme {
  id: string;
  name: string;
  kind: ThemeKind;
  source: string;
  license: string;
  colors: ThemeColors;
}

const DERIVED_NAMES: readonly DerivedColor[] = [
  'panel', 'popover', 'popover-edge', 'edge', 'dim-icon', 'dim-text', 'faint', 'faint-lit', 'tip', 'lab-label', 'lab-dash', 'hover', 'paragraph-bar', 'ring',
];

export const NAMES: readonly ColorName[] = [...REQUIRED, ...DERIVED_NAMES];
const NAME_SET: ReadonlySet<string> = new Set(NAMES);
const isColorName = (key: string): key is ColorName => NAME_SET.has(key);

/** How the lines and washes are thinned, as styles/base.css has them. */
export const STRENGTH = { selection: 0.28, wordLine: 0.5, sentenceLine: 0.45, hover: 0.1, labWash: 0.22, blockCaret: 0.32, ghost: 0.11, trim: 0.22, row: 0.09 };

/** `#rrggbb` (or `#rgb`) as three numbers, or null. */
export function rgbOf(hex: Incoming): RGB | null {
  if (!isString(hex)) return null;
  const text = hex.trim().toLowerCase();
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/.exec(text);

  if (short) {
    const [, r = '', g = '', b = ''] = short;

    return [parseInt(r + r, 16), parseInt(g + g, 16), parseInt(b + b, 16)];
  }

  const long = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/.exec(text);

  if (!long) return null;
  const [, r = '', g = '', b = ''] = long;

  return [parseInt(r, 16), parseInt(g, 16), parseInt(b, 16)];
}

const rgbMap = (rgb: RGB, each: (part: number, index: number) => number): RGB => [each(rgb[0], 0), each(rgb[1], 1), each(rgb[2], 2)];

export const hexOf = (rgb: RGB): string => `#${rgb.map((part) => Math.round(Math.min(255, Math.max(0, part))).toString(16).padStart(2, '0')).join('')}`;

/** `under` with `amount` (0 to 1) of `over` on it: what a see-through color comes to. */
export const mix = (under: RGB, over: RGB, amount: number): RGB => rgbMap(under, (part, index) => part + ((over[index] ?? part) - part) * amount);

/** How light a color is, 0 to 1 (WCAG 2's relative luminance). */
export function luminance(rgb: RGB): number {
  const [r, g, b] = rgbMap(rgb, (part) => {
    const share = part / 255;

    return share <= 0.03928 ? share / 12.92 : ((share + 0.055) / 1.055) ** 2.4;
  });

  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** How far apart two colors are, 1 to 21 (WCAG 2's contrast ratio). */
export function contrast(one: RGB, other: RGB): number {
  const first = luminance(one);
  const second = luminance(other);
  const light = Math.max(first, second);
  const dark = Math.min(first, second);

  return (light + 0.05) / (dark + 0.05);
}

/**
 * A theme, from what a file holds: `{ id, name, kind, source, license, colors }` with every
 * color there is as three numbers, or null if the file is not a theme (and `why` is told).
 */
export function themeFrom(raw: Incoming, id = '', why: (reason: string) => void = () => {}): Theme | null {
  if (!isJsonObject(raw)) return why('it is not a set of names and values'), null;
  const held = new Map<string, JsonValue>(Object.entries(raw));
  const text = (value: Incoming): string | null => (isString(value) && value.trim() ? value.trim() : null);
  const name = text(held.get('name'));

  if (!name) return why('it has no name'), null;
  const kind = held.get('kind');

  if (kind !== 'light' && kind !== 'dark') return why('its kind is neither "light" nor "dark"'), null;
  const rawColors = held.get('colors');
  const given: Array<[string, JsonValue]> = isJsonObject(rawColors) || isJsonArray(rawColors) ? Object.entries(rawColors) : [];
  const colors: Partial<Record<ColorName, RGB>> = {};

  for (const [key, value] of given) {
    if (!isColorName(key)) return why(`it names a color the app has none of: ${key}`), null;
    const rgb = rgbOf(value);

    if (!rgb) return why(`${key} is not a color like #1a2b3c`), null;
    colors[key] = rgb;
  }

  for (const key of REQUIRED) if (!colors[key]) return why(`it does not give ${key}`), null;
  const { bg, text: ink, accent, lab } = colors;
  const sentenceDot = colors['sentence-dot'];
  const paragraphDot = colors['paragraph-dot'];

  // Checked just above; restated so the compiler sees each is there.
  if (!bg || !ink || !accent || !lab || !sentenceDot || !paragraphDot) return null;
  const base: Record<RequiredColor, RGB> = { bg, text: ink, accent, 'sentence-dot': sentenceDot, 'paragraph-dot': paragraphDot, lab };

  // A color the file leaves out is the ground with some of a required color mixed in.
  const derive = (key: DerivedColor): RGB => {
    const [from, amount] = DERIVED[key];

    return colors[key] ?? rgbMap(mix(bg, base[from], amount), Math.round);
  };

  const all: ThemeColors = {
    ...base,
    panel: derive('panel'), popover: derive('popover'), 'popover-edge': derive('popover-edge'), edge: derive('edge'),
    'dim-icon': derive('dim-icon'), 'dim-text': derive('dim-text'), faint: derive('faint'), 'faint-lit': derive('faint-lit'),
    tip: derive('tip'), 'lab-label': derive('lab-label'), 'lab-dash': derive('lab-dash'), hover: derive('hover'),
    'paragraph-bar': derive('paragraph-bar'), ring: derive('ring'),
  };

  return { id, name, kind, source: text(held.get('source')) ?? '', license: text(held.get('license')) ?? '', colors: all };
}

const list = (rgb: RGB): string => rgb.join(', ');

/** The custom properties of styles/base.css a theme sets, by name. */
export type ThemeProperties = Record<(typeof PROPERTIES)[number], string>;

/** What the stylesheets are told: the custom properties of styles/base.css, by name. */
export function propertiesOf(theme: Theme): ThemeProperties {
  const { colors, kind } = theme;
  const dark = kind === 'dark';

  return {
    '--bg': hexOf(colors.bg),
    '--text-rgb': list(colors.text),
    '--accent-rgb': list(colors.accent),
    '--panel': hexOf(colors.panel),
    '--popover': hexOf(colors.popover),
    '--popover-edge': hexOf(colors['popover-edge']),
    '--dim-icon': hexOf(colors['dim-icon']),
    '--dim-text': hexOf(colors['dim-text']),
    '--edge': hexOf(colors.edge),
    '--faint': hexOf(colors.faint),
    '--faint-lit': hexOf(colors['faint-lit']),
    '--tip': hexOf(colors.tip),
    '--lab-label': hexOf(colors['lab-label']),
    '--lab-dash': hexOf(colors['lab-dash']),
    '--hover-rgb': list(colors.hover),
    '--sentence-rgb': list(colors['sentence-dot']),
    '--paragraph-bar': hexOf(colors['paragraph-bar']),
    '--paragraph-dot': hexOf(colors['paragraph-dot']),
    '--ring': hexOf(colors.ring),
    '--lab-rgb': list(colors.lab),
    // Review annotations and in-place suggestions: warm amber/gold distinct from accent and Lab.
    '--review-rgb': dark ? '232, 179, 86' : '184, 114, 16',
    '--review-ins-rgb': dark ? '116, 198, 138' : '38, 128, 72',
    // A shadow under a card: deep on a dark ground, where little shows; slight on a light one.
    '--shadow-deep': dark ? 'rgba(0, 0, 0, 0.45)' : 'rgba(0, 0, 0, 0.16)',
    '--shadow': dark ? 'rgba(0, 0, 0, 0.4)' : 'rgba(0, 0, 0, 0.13)',
  };
}

/** The names `propertiesOf` gives, for taking a theme off again. */
export const PROPERTIES = [
  '--bg', '--text-rgb', '--accent-rgb', '--panel', '--popover', '--popover-edge', '--dim-icon', '--dim-text', '--edge', '--faint', '--faint-lit',
  '--tip', '--lab-label', '--lab-dash', '--hover-rgb', '--sentence-rgb', '--paragraph-bar', '--paragraph-dot', '--ring', '--lab-rgb',
  '--review-rgb', '--review-ins-rgb', '--shadow-deep', '--shadow',
] as const;

/** The least the text may stand out from its ground, whatever is behind a translucent window. */
export const READABLE = 4.5;

/** However much a theme could spare, a window keeps this much of its own color. */
export const LEAST_GROUND = 0.5;

/**
 * How solid the ground of a translucent window is, 0 to 1, at a strength of 0 to 100: solid
 * at none, and at the most as thin as leaves the text readable with the worst there could
 * be behind the window (white behind a dark theme, black behind a light one). So a theme
 * whose text is only just readable on its own ground lets little through.
 */
export function groundAt(theme: Theme, strength: number): number {
  const { bg, text } = theme.colors;
  const behind: RGB = theme.kind === 'dark' ? [255, 255, 255] : [0, 0, 0];
  const readable = (alpha: number): boolean => contrast(text, mix(behind, bg, alpha)) >= Math.min(READABLE, contrast(text, bg));
  let thin = LEAST_GROUND;

  if (!readable(thin)) {
    let solid = 1;

    for (let step = 0; step < 24; step += 1) {
      const middle = (thin + solid) / 2;

      if (readable(middle)) solid = middle;
      else thin = middle;
    }

    thin = solid;
  }

  const share = Math.min(100, Math.max(0, Number.isFinite(strength) ? strength : 0)) / 100;

  return Math.round((1 - (1 - thin) * share) * 1000) / 1000;
}

/**
 * What is asked of a theme for it to be read: each thing that is drawn, how far it stands
 * out from what it is drawn on, and the least that may be. Text is held to what WCAG asks
 * of text (4.5), the dots and the Lab's underline to what it asks of a control (3), the
 * thinner lines and the ghosted text, which are meant to be quiet, to being there at all.
 */
/** One thing a theme draws, how far it stands out, and the least that may be. */
export interface Reading {
  what: string;
  ratio: number;
  least: number;
}

export function readings(theme: Theme): Reading[] {
  const c = theme.colors;
  const on = (over: RGB, amount: number, under: RGB = c.bg): RGB => mix(under, over, amount);
  const selection = on(c.accent, STRENGTH.selection);
  const wash = on(c.lab, STRENGTH.labWash);
  const row = (ground: RGB): RGB => on(c.text, STRENGTH.row, ground);

  const table: Array<[string, number, number]> = [
    ['the text on the page', contrast(c.text, c.bg), 4.5],
    ['selected text on the selection', contrast(c.text, selection), 4.5],
    ['the selection on the page', contrast(selection, c.bg), 1.15],
    ['text on the Lab’s wash', contrast(c.text, wash), 4.5],
    ['the Lab’s underline', contrast(c.lab, c.bg), 3],
    ['the Lab’s underline on its wash', contrast(c.lab, wash), 2.2],
    ['the dot of a word', contrast(c.accent, c.bg), 3],
    ['the dot of a sentence', contrast(c['sentence-dot'], c.bg), 3],
    ['the dot of a paragraph', contrast(c['paragraph-dot'], c.bg), 3],
    ['the line under a word', contrast(on(c.accent, STRENGTH.wordLine), c.bg), 1.8],
    ['the line under a sentence', contrast(on(c['sentence-dot'], STRENGTH.sentenceLine), c.bg), 1.8],
    ['the bar beside a paragraph', contrast(c['paragraph-bar'], c.bg), 1.8],
    ['ghosted text', contrast(on(c.text, STRENGTH.ghost), c.bg), 1.12],
    ['text a trim would cut', contrast(on(c.text, STRENGTH.trim), c.bg), 1.3],
    ['the Vim block caret', contrast(on(c.accent, STRENGTH.blockCaret), c.bg), 1.2],
    ['text under the Vim block caret', contrast(c.text, on(c.accent, STRENGTH.blockCaret)), 4.5],
    ['text in the panel', contrast(c.text, c.panel), 4.5],
    ['text in a menu', contrast(c.text, c.popover), 4.5],
    ['text in the chosen row of a menu', contrast(c.text, row(c.popover)), 4.5],
    ['the quiet text of a menu', contrast(c['dim-text'], c.popover), 3],
    ['the quiet text of the panel', contrast(c['dim-text'], c.panel), 3],
    ['the Lab’s label', contrast(c['lab-label'], c.bg), 3],
  ];

  return table.map(([what, ratio, least]) => ({ what, ratio, least }));
}

/** The mode Settings names: which of the two chosen themes the app is in. */
export const MODES = ['light', 'dark', 'system'] as const;

export type ThemeMode = (typeof MODES)[number];

export const modeFrom = (kept: Incoming): ThemeMode => MODES.find((mode) => mode === kept) ?? 'dark';

/** The name of a theme's file, from what was kept: lower-case letters, digits and hyphens. */
export const idFrom = (kept: Incoming, usual: string): string => (isString(kept) && /^[a-z0-9][a-z0-9-]{0,63}$/.test(kept) ? kept : usual);

/** How strong the translucency is, 0 to 100, from what was kept. */
export const strengthFrom = (kept: Incoming): number => (isNumber(kept) && Number.isFinite(kept) ? Math.round(Math.min(100, Math.max(0, kept))) : 50);
