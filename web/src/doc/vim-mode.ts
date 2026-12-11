// The Vim mode as one tagged value, and the only way it changes.
//
//   { kind: 'off' }                                   Vim is turned off: keys type
//   { kind: 'insert' }                                keys type
//   { kind: 'normal', count, pendingOp, opCount }     keys are commands
//   { kind: 'visual', linewise, anchor, cursor, count } a selection is being made
//
// The visual selection (anchor, cursor, linewise) exists only inside the visual state, so a
// stale selection in normal or insert mode cannot be written down. A count or an operator
// waiting for its motion exists only in normal mode (a count also in visual).
//
// `transitionVimMode(state, event)` answers `{ state, effects }`. Effects are what the
// caller must do outside: `{ type: 'keysMode', mode }` puts the key layer in the named mode,
// `{ type: 'breakUndoGroup' }` ends the undo step typing was adding to.
//
// Pure: no DOM, no editor.

import type { Pos } from '../types/doc.ts';
import type { VimModeState, VimModeEvent, VimModeEffect, VimOperator } from '../types/machines.ts';
import { assertNever } from '../types/assert.ts';

export const MAX_COUNT_DIGITS = 4;

// Typed as sets of unknown so they can test untrusted values (a state from outside, an event's op).
const OPERATORS: ReadonlySet<unknown> = new Set<VimOperator>(['d', 'c', 'y']);
const KINDS: ReadonlySet<unknown> = new Set<VimModeState['kind']>(['off', 'insert', 'normal', 'visual']);

export type KeysMode = Extract<VimModeEffect, { type: 'keysMode' }>['mode'];

/** What `transitionVimMode` answers: the next state and what the caller must do outside. */
export interface VimModeTransition {
  state: VimModeState;
  effects: VimModeEffect[];
}

const isOperator = (op: unknown): op is VimOperator => OPERATORS.has(op);

/** The mode of the key layer (features/shortcuts.js) each kind runs in. */
export function keysModeOf(kind: VimModeState['kind']): KeysMode {
  if (kind === 'normal') return 'normal';

  if (kind === 'visual') return 'visual';

  return 'insert';
}

export const initialVimMode = (): VimModeState => ({ kind: 'off' });

const normal = (count = '', pendingOp: VimOperator | null = null, opCount = ''): VimModeState => ({ kind: 'normal', count, pendingOp, opCount });
const visual = (anchor: Pos, cursor: Pos, linewise: boolean, count = ''): VimModeState => ({ kind: 'visual', linewise: Boolean(linewise), anchor: { ...anchor }, cursor: { ...cursor }, count });

const isPos = (p: unknown): p is Pos => {
  if (p === null || typeof p !== 'object') return false;
  const { block, offset } = p as { block?: unknown; offset?: unknown };

  return Number.isInteger(block) && (block as number) >= 0 && Number.isInteger(offset) && (offset as number) >= 0;
};

const isCount = (c: unknown): c is string => c === '' || (typeof c === 'string' && /^[1-9][0-9]*$/.test(c) && c.length <= MAX_COUNT_DIGITS);

/** Throws when `state` is not one the machine can be in. */
export function checkVimModeState(state: unknown): VimModeState {
  // Untrusted input: read `kind` loosely before anything is known about the value.
  const loose = state as { kind?: unknown } | null | undefined;

  if (!state || typeof state !== 'object' || !KINDS.has(loose?.kind)) throw new Error(`vim mode: unknown kind ${loose?.kind}`);
  const keys = Object.keys(state).sort().join(',');
  // `kind` is known good; the fields it carries are checked one by one below.
  const s = state as VimModeState;

  switch (s.kind) {
    case 'off':
    case 'insert':
      if (keys !== 'kind') throw new Error(`vim mode: ${s.kind} carries ${keys}`);

      return s;
    case 'normal':
      if (keys !== 'count,kind,opCount,pendingOp') throw new Error(`vim mode: normal carries ${keys}`);

      if (!isCount(s.count) || !isCount(s.opCount)) throw new Error('vim mode: bad count');

      if (s.pendingOp !== null && !OPERATORS.has(s.pendingOp)) throw new Error(`vim mode: bad operator ${s.pendingOp}`);

      if (s.pendingOp === null && s.opCount !== '') throw new Error('vim mode: operator count without an operator');

      return s;
    case 'visual':
      if (keys !== 'anchor,count,cursor,kind,linewise') throw new Error(`vim mode: visual carries ${keys}`);

      if (typeof s.linewise !== 'boolean') throw new Error('vim mode: linewise must be a boolean');

      if (!isPos(s.anchor) || !isPos(s.cursor)) throw new Error('vim mode: bad visual position');

      if (!isCount(s.count)) throw new Error('vim mode: bad count');

      return s;
    default:
      // Unreachable at run time: KINDS was checked above.
      return assertNever(s, 'vim mode: unknown kind');
  }
}

/** Whether anything typed toward a command is waiting: a count or an operator. */
export function hasPendingInput(state: VimModeState): boolean {
  if (state.kind === 'normal') return state.count !== '' || state.pendingOp !== null || state.opCount !== '';

  if (state.kind === 'visual') return state.count !== '';

  return false;
}

/** The count typed so far, as a number, or null. */
export function countOf(state: VimModeState): number | null {
  // Off and insert carry no count: `in` narrows to the kinds that do.
  return 'count' in state && state.count ? parseInt(state.count, 10) : null;
}

/** The count an operator and its motion add up to (`2d3w` is 6), or null for none. */
export function effectiveCount(state: VimModeState): number | null {
  const a = 'opCount' in state && state.opCount ? parseInt(state.opCount, 10) : null;
  const b = 'count' in state && state.count ? parseInt(state.count, 10) : null;

  if (a === null && b === null) return null;

  return Math.min(9999, Math.max(1, (a ?? 1) * (b ?? 1)));
}

/** What the indicator shows of the keys typed so far. */
export function pendingText(state: VimModeState): string {
  if (state.kind === 'normal') return `${state.opCount}${state.pendingOp ?? ''}${state.count}`;

  if (state.kind === 'visual') return state.count;

  return '';
}

const keysMode = (kind: VimModeState['kind']): VimModeEffect => ({ type: 'keysMode', mode: keysModeOf(kind) });
const BREAK: VimModeEffect = { type: 'breakUndoGroup' };

function move(from: VimModeState, to: VimModeState, extra: VimModeEffect[] = []): VimModeTransition {
  const effects = [...extra];

  // Each insert session is its own undo step: entering or leaving insert ends the one before.
  if ((from.kind === 'insert') !== (to.kind === 'insert') && from.kind !== 'off' && to.kind !== 'off') effects.push(BREAK);

  if (from.kind !== to.kind) effects.push(keysMode(to.kind));

  return { state: to, effects };
}

const stay = (state: VimModeState): VimModeTransition => ({ state, effects: [] });

/** As `move`, but tells the key layer its mode even when the kind is unchanged. */
function force(from: VimModeState, to: VimModeState): VimModeTransition {
  const { state, effects } = move(from, to);

  return { state, effects: [...effects.filter((e) => e.type !== 'keysMode'), keysMode(to.kind)] };
}

/** Moves the machine by one event (see `VimModeEvent` in types/machines.ts). */
export function transitionVimMode(state: VimModeState, event: VimModeEvent): VimModeTransition {
  const on = state.kind !== 'off';

  switch (event.type) {
    case 'enable':
      return on ? stay(state) : move(state, normal());
    case 'disable':
      return on ? move(state, initialVimMode()) : stay(state);
    case 'enterNormal':
      if (!on) return stay(state);

      // Always told to the key layer: something may have moved it behind the machine's back.
      return force(state, normal());
    case 'enterInsert':
      if (!on) return stay(state);

      return force(state, { kind: 'insert' });
    case 'toggleVisual': {
      if (state.kind === 'visual') {
        if (state.linewise === Boolean(event.linewise)) return move(state, normal());

        return stay(visual(state.anchor, state.cursor, event.linewise));
      }

      if (state.kind !== 'normal') return stay(state);

      return move(state, visual(event.pos, event.pos, event.linewise));
    }

    case 'enterVisualRange':
      if (!on) return stay(state);

      return move(state, visual(event.anchor, event.cursor, event.linewise));
    case 'exitVisual':
      return state.kind === 'visual' ? move(state, normal()) : stay(state);
    case 'updateVisualCursor':
      return state.kind === 'visual' ? stay(visual(state.anchor, event.cursor, state.linewise, state.count)) : stay(state);
    case 'digit': {
      if (state.kind !== 'normal' && state.kind !== 'visual') return stay(state);

      if (!/^[0-9]$/.test(event.ch) || (event.ch === '0' && state.count === '')) return stay(state);

      if (state.count.length >= MAX_COUNT_DIGITS) return stay(state);

      return stay({ ...state, count: state.count + event.ch });
    }

    case 'operator':
      if (state.kind !== 'normal' || !isOperator(event.op)) return stay(state);

      return stay(normal('', event.op, state.count));
    case 'consumeMotion':
    case 'clearPending':
      if (state.kind === 'normal') return stay(normal());

      if (state.kind === 'visual') return stay(visual(state.anchor, state.cursor, state.linewise));

      return stay(state);
    default:
      return assertNever(event, 'vim mode: unknown event');
  }
}
