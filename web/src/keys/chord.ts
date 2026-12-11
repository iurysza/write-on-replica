// Keys as they are written down. A chord is one press: "Ctrl+Shift+R", "Cmd+B", "Escape",
// or a character on its own ("g", "G", "$") for a mode in which typing is not writing.
// Several presses in a row are written with spaces between them: "g g".
//
// Every chord has one spelling, which parseChord gives and chordOf reads off a key event,
// so the two can be compared as text.

import { isString } from '../types/json.ts';
import type { Incoming } from '../types/json.ts';

/** Spellings by what is written or pressed: a modifier, a named key, a shifted character. */
interface Spellings {
  readonly [written: string]: string;
}

const MODIFIERS: Spellings = {
  ctrl: 'Ctrl', control: 'Ctrl', '⌃': 'Ctrl',
  cmd: 'Cmd', command: 'Cmd', meta: 'Cmd', '⌘': 'Cmd',
  alt: 'Alt', option: 'Alt', opt: 'Alt', '⌥': 'Alt',
  shift: 'Shift', '⇧': 'Shift',
};

const ORDER = ['Ctrl', 'Cmd', 'Alt', 'Shift'];

/** Keys with names, by what a person may write (lower case) and by what a key event calls them. */
const NAMES: Spellings = {
  return: 'Return', enter: 'Return', escape: 'Escape', esc: 'Escape', tab: 'Tab', space: 'Space',
  backspace: 'Backspace', delete: 'Delete', del: 'Delete',
  up: 'Up', down: 'Down', left: 'Left', right: 'Right',
  arrowup: 'Up', arrowdown: 'Down', arrowleft: 'Left', arrowright: 'Right',
  home: 'Home', end: 'End', pageup: 'PageUp', pagedown: 'PageDown',
  ...Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`f${i + 1}`, `F${i + 1}`])),
};

const EVENT_NAMES: Spellings = { ...NAMES, ' ': 'Space' };

/** What Shift makes of a key, on a US keyboard: "Ctrl+?" is Ctrl+Shift+/. */
const SHIFTED: Spellings = {
  '!': '1', '@': '2', '#': '3', $: '4', '%': '5', '^': '6', '&': '7', '*': '8', '(': '9', ')': '0',
  _: '-', '+': '=', '{': '[', '}': ']', '|': '\\', ':': ';', '"': "'", '<': ',', '>': '.', '?': '/', '~': '`',
};

/** The key at a place on the keyboard, for when the event's own character cannot be used. */
const CODES: Spellings = {
  Slash: '/', Backslash: '\\', Comma: ',', Period: '.', Semicolon: ';', Quote: "'",
  BracketLeft: '[', BracketRight: ']', Minus: '-', Equal: '=', Backquote: '`',
};

const isLetter = (key: string): boolean => key.toLowerCase() !== key.toUpperCase();
const spell = (held: Set<string>, key: string): string => [...ORDER.filter((name) => held.has(name)), key].join('+');
const heavy = (held: Set<string>): boolean => held.has('Ctrl') || held.has('Cmd') || held.has('Alt');

/**
 * One chord in its one spelling. Throws an Error that says what is wrong with it.
 * With Ctrl, Cmd or Alt the key is the key itself, and Shift is said: "Ctrl+Shift+R".
 * Without them it is the character typed, and Shift is in the character: "G", "?".
 */
export function parseChord(text: Incoming): string {
  if (!isString(text) || !text.trim()) throw new Error('a key is text, like "Ctrl+B"');
  const written = text.trim();
  // The plus key is the one key that is also the sign between keys.
  const plus = written === '+' || written.endsWith('++');

  if (written === '++') throw new Error(`"${written}" is not a key`);
  const parts = (plus ? written.slice(0, -1).replace(/\+$/, '') : written).split('+').filter((part, i, all) => part || all.length > 1);
  let key = plus ? '+' : parts.pop();

  if (!key || parts.some((part) => !part.trim())) throw new Error(`"${written}" is not a key`);
  const held = new Set<string>();

  for (const part of parts) {
    const name = MODIFIERS[part.trim().toLowerCase()];

    if (!name) throw new Error(`"${part.trim()}" in "${written}" is not Ctrl, Cmd, Alt or Shift`);
    held.add(name);
  }

  key = key.trim();

  if ([...key].length !== 1) {
    const name = NAMES[key.toLowerCase()];

    if (!name) throw new Error(`"${key}" in "${written}" is not a key`);

    return spell(held, name);
  }

  if (heavy(held)) {
    const unshifted = SHIFTED[key];

    if (unshifted) held.add('Shift');

    return spell(held, (unshifted ?? key).toUpperCase());
  }

  if (held.has('Shift')) {
    if (!isLetter(key)) throw new Error(`"${written}": write the character that Shift gives instead`);
    held.delete('Shift');
    key = key.toUpperCase();
  }

  return key;
}

/** One chord, or several in a row with spaces between, each in its one spelling. */
export function parseKeys(text: Incoming): string {
  if (!isString(text) || !text.trim()) throw new Error('a key is text, like "Ctrl+B"');

  return text.trim().split(/\s+/).map(parseChord).join(' ');
}

/** Whether Ctrl, Cmd or Alt is part of the chord. One without them is typing. */
export function hasModifier(chord: string): boolean {
  return /^(Ctrl|Cmd|Alt)\+./.test(chord);
}

/**
 * The chord a keydown event is, or null for one that is no chord (a modifier by itself, a
 * dead key). A letter is the one the keyboard layout gives. With Control held a key can
 * arrive as a control character, and with Option as another letter altogether; then the
 * place of the key on the keyboard decides.
 */
/** The parts of a KeyboardEvent chordOf reads (tests pass plain objects). */
export interface KeyEventLike {
  key?: string;
  code?: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
}

export function chordOf(event: KeyEventLike): string | null {
  const key = event.key ?? '';
  const held = new Set<string>();

  if (event.ctrlKey) held.add('Ctrl');

  if (event.metaKey) held.add('Cmd');

  if (event.altKey) held.add('Alt');
  const name = EVENT_NAMES[key.toLowerCase()];

  if (name) {
    if (event.shiftKey) held.add('Shift');

    return spell(held, name);
  }

  const single = [...key].length === 1 && key >= ' ' && key !== '\u007f';

  if (!heavy(held)) return single ? key : null;

  if (event.shiftKey) held.add('Shift');
  const code = event.code ?? '';
  const placed = /^Key[A-Z]$/.test(code) ? code[3] : /^Digit\d$/.test(code) ? code[5] : CODES[code];
  const plain = single && key.charCodeAt(0) < 127 && !event.altKey;

  if (plain && isLetter(key)) return spell(held, key.toUpperCase());

  if (plain && !event.shiftKey) return spell(held, key);

  if (placed) return spell(held, placed);

  return single ? spell(held, (SHIFTED[key] ?? key).toUpperCase()) : null;
}
