export const LAB_WALK = 'lab-walk';

export interface LabMenuState {
  zone: 'row' | 'level';
  index: number;
  pendingLevel: number;
}

export type LabMenuAction =
  | { action: 'pass' }
  | { action: 'close' }
  | { action: 'row'; delta: 1 | -1 }
  | { action: 'level'; delta: 1 | -1 }
  | { action: 'scope'; scope: 'selection' | 'document' }
  | { action: 'run' }
  | { action: 'block' };

export interface LabMenuKeyOptions {
  labKeys?: readonly string[];
  passKeys?: readonly string[];
  canToggleScope?: boolean;
}

export interface LabWalkKeys {
  readonly [command: string]: string[];
}

interface BadgeSymbols {
  readonly [name: string]: string;
}

export const LAB_WALK_DEFAULTS: LabWalkKeys = {
  'lab.ghost': ['g'],
  'lab.revive': ['r'],
  'lab.next': ['n'],
  'lab.cancel': ['c'],
  'lab.fix': ['f'],
  'lab.keep': ['k'],
};

const MOD_SYMBOLS: BadgeSymbols = {
  Ctrl: '⌃',
  Alt: '⌥',
  Shift: '⇧',
  Cmd: '⌘',
};

// Standard macOS symbol order: Control, Option, Shift, Command.
const MOD_ORDER = ['Ctrl', 'Alt', 'Shift', 'Cmd'];

const KEY_SYMBOLS: BadgeSymbols = {
  Return: '↵',
  Escape: 'Esc',
  Tab: '⇥',
  Space: 'Space',
  Backspace: '⌫',
  Delete: '⌦',
  Up: '↑',
  Down: '↓',
  Left: '←',
  Right: '→',
};

const wrap = (value: number, count: number): number => ((value % count) + count) % count;

export function openLabMenu(pendingLevel = 0): LabMenuState {
  return { zone: 'row', index: 0, pendingLevel };
}

export function moveLabRow(state: LabMenuState, delta: number, rowCount: number): LabMenuState {
  if (rowCount <= 0) return state;

  if (state.zone === 'level') {
    return { ...state, zone: 'row', index: delta < 0 ? rowCount - 1 : 0 };
  }

  return { ...state, zone: 'row', index: wrap(state.index + delta, rowCount) };
}

export function moveLabLevel(state: LabMenuState, delta: number, levelCount: number): LabMenuState {
  if (levelCount <= 0) return state;
  const base = state.zone === 'level' ? state.index : state.pendingLevel;

  return { ...state, zone: 'level', index: wrap(base + delta, levelCount) };
}

export function hoverLabRow(state: LabMenuState, rowIndex: number): LabMenuState {
  return { ...state, zone: 'row', index: rowIndex };
}

/**
 * Classifies a chord pressed while the Lab menu is open.
 * Every key other than native window/app shortcuts (`passKeys`) is either handled or blocked
 * so nothing reaches the editor, Vim mode, or WebKit editing bindings (such as Ctrl+K).
 */
export function classifyLabMenuKey(chord: string | null | undefined, { labKeys = [], passKeys = [], canToggleScope = false }: LabMenuKeyOptions = {}): LabMenuAction {
  if (!chord) return { action: 'pass' };

  if (chord === 'Escape') return { action: 'close' };

  if (chord === 'Down' || chord === 'Ctrl+J') return { action: 'row', delta: 1 };

  if (chord === 'Up' || chord === 'Ctrl+K') return { action: 'row', delta: -1 };

  if (chord === 'Tab') return { action: 'level', delta: 1 };

  if (chord === 'Shift+Tab') return { action: 'level', delta: -1 };

  if (canToggleScope && chord === 'Left') return { action: 'scope', scope: 'selection' };

  if (canToggleScope && chord === 'Right') return { action: 'scope', scope: 'document' };

  if (chord === 'Return') return { action: 'run' };

  if (labKeys.includes(chord)) return { action: 'close' };

  if (passKeys.includes(chord)) return { action: 'pass' };

  return { action: 'block' };
}

export function formatKeyBadge(keys: string | null | undefined): string {
  if (!keys) return '';

  return keys
    .trim()
    .split(/\s+/)
    .map((chord) => {
      const plus = chord === '+' || chord.endsWith('++');
      const parts = (plus ? chord.slice(0, -1).replace(/\+$/, '') : chord).split('+');
      const key = plus ? '+' : (parts.pop() ?? '');
      const mods = new Set(parts);

      const prefix = MOD_ORDER.flatMap((mod) => (mods.has(mod) ? [MOD_SYMBOLS[mod]] : [])).join('');

      const shown = KEY_SYMBOLS[key] ?? key;

      return prefix + shown;
    })
    .join(' ');
}
