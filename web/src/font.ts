import { isString } from './types/json.ts';
import type { Incoming } from './types/json.ts';

export const USUAL = 'IBM Plex Mono';

/** What the page asks for when nothing else is chosen, and behind whatever is (styles/base.css says the same as --mono). */
const USUAL_STACK = '"IBM Plex Mono", ui-monospace, Menlo, monospace';
const LONGEST = 100;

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

export const FONTS: readonly FontChoice[] = [
  { name: USUAL, kind: 'mono' },
  { name: 'SF Mono', kind: 'mono', generic: 'ui-monospace' },
  { name: 'New York', kind: 'serif', generic: 'ui-serif' },
  { name: 'Charter', kind: 'serif' },
  { name: 'Iowan Old Style', kind: 'serif' },
  { name: 'SF Pro', kind: 'sans', generic: 'system-ui' },
  { name: 'Avenir Next', kind: 'sans' },
];

export function nameFrom(value: Incoming): string {
  if (!isString(value)) return USUAL;
  const name = value.trim();

  if (!name || name.length > LONGEST || hasControl(name)) return USUAL;

  return name;
}

export function familyOf(name: Incoming): string {
  const wanted = nameFrom(name);
  const listed = FONTS.find((font) => font.name === wanted);

  return listed?.generic ?? `"${wanted.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

export function stackOf(name: Incoming): string | null {
  const wanted = nameFrom(name);

  return wanted === USUAL ? null : `${familyOf(wanted)}, ${USUAL_STACK}`;
}
