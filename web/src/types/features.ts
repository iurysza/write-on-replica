// What the TypeScript features need of the features that are still JavaScript (Stage 3B
// converts them): the keyboard (features/shortcuts.js) and alternatives (features/alternatives.js).
// Structural, so the JS factories satisfy them as they stand. Type-only.

import type { Keymap } from '../keys/keymap.ts';
import type { Target } from '../doc/target.ts';
import type { Scope } from './doc.ts';

/** Told when the keyboard's mode or keys change; a reload of the person's keys says `{ reason: 'load' }`. */
export type KeysListener = (change?: { reason: 'load' }) => void;

/** One row of the Keyboard Shortcuts card. */
export interface ListedShortcut {
  command: string;
  keys: string;
  label: string;
}

/** The keyboard handle `initShortcuts` returns (the parts features use). */
export interface Keys {
  readonly keymap: Keymap;
  /** Runs a command as a key or the menu bar asks for it. */
  perform(command: string, ...args: unknown[]): void;
  /** The key to show for a command, or '' for none. */
  label(command: string): string;
  listed(): ListedShortcut[];
  /** Whether a key with no command is written in the mode the keyboard is in. */
  readonly typing: boolean;
  on(listener: KeysListener): () => boolean;
}

/** The alternatives handle `createAlternatives` returns (the parts features use). */
export interface Alternatives {
  target(scope?: Scope | null): Target | null;
  /** Something was written in the text by a command, not by the browser. */
  typed(): void;
}
