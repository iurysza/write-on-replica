// The font of the text of the piece. The app comes with IBM Plex Mono (design spec 4); a
// person can choose another in Settings: one of a short list, or any font on the Mac.
// Only the writing changes: the labels, menus and buttons of the page keep their own.

import { isString } from './types/json.ts';
import type { Incoming } from './types/json.ts';

export const USUAL = 'IBM Plex Mono';

/** What the page asks for when nothing else is chosen, and behind whatever is (styles/base.css says the same as --mono). */
const USUAL_STACK = '"IBM Plex Mono", ui-monospace, Menlo, monospace';
const LONGEST = 100;

/** Whether `text` holds a control character (U+0000 to U+001F, or U+007F). */
const hasControl = (text: string): boolean => [...text].some((char) => {
  const code = char.codePointAt(0) ?? 0;

  return code <= 0x1f || code === 0x7f;
});

export type FontKind = 'mono' | 'serif' | 'sans';

export interface FontChoice {
  readonly name: string;
  readonly kind: FontKind;
  /** The general CSS name a font macOS ships under no family name is asked for by. */
  readonly generic?: string;
}

/**
 * The short list Settings offers before "Other…" (AppSettings.fonts has the same names).
 * Three of them come with macOS under no family name a page can ask for: those are asked
 * for by the general name in `generic`.
 */
export const FONTS: readonly FontChoice[] = [
  { name: USUAL, kind: 'mono' },
  { name: 'SF Mono', kind: 'mono', generic: 'ui-monospace' },
  { name: 'New York', kind: 'serif', generic: 'ui-serif' },
  { name: 'Charter', kind: 'serif' },
  { name: 'Iowan Old Style', kind: 'serif' },
  { name: 'SF Pro', kind: 'sans', generic: 'system-ui' },
  { name: 'Avenir Next', kind: 'sans' },
];

/**
 * The name of a font, from what was kept: text of a sensible length with nothing in it but
 * what a name has. Anything else is the usual font. (AppSettings.fontName(from:) does the same.)
 */
export function nameFrom(value: Incoming): string {
  if (!isString(value)) return USUAL;
  const name = value.trim();

  if (!name || name.length > LONGEST || hasControl(name)) return USUAL;

  return name;
}

/** How a stylesheet asks for the font called `name`: a general name, or the name in quotes. */
export function familyOf(name: Incoming): string {
  const wanted = nameFrom(name);
  const listed = FONTS.find((font) => font.name === wanted);

  return listed?.generic ?? `"${wanted.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

/**
 * The value of font-family for the font called `name`, with the usual font behind it, so
 * that a letter the font lacks, or a font that has gone, leaves text that can be read.
 * Null for the usual font: there is nothing to say then.
 */
export function stackOf(name: Incoming): string | null {
  const wanted = nameFrom(name);

  return wanted === USUAL ? null : `${familyOf(wanted)}, ${USUAL_STACK}`;
}
