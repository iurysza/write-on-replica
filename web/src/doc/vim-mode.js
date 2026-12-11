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

export const MAX_COUNT_DIGITS = 4;
const OPERATORS = new Set(['d', 'c', 'y']);
const KINDS = new Set(['off', 'insert', 'normal', 'visual']);

/** The mode of the key layer (features/shortcuts.js) each kind runs in. */
export function keysModeOf(kind) {
  if (kind === 'normal') return 'normal';
  if (kind === 'visual') return 'visual';
  return 'insert';
}

/**
 * @typedef {import('../types/machines.d.ts').VimModeState} VimModeState
 * @typedef {import('../types/machines.d.ts').VimModeEffect} VimModeEffect
 */

/** @returns {VimModeState} */
export const initialVimMode = () => ({ kind: 'off' });

const normal = (count = '', pendingOp = null, opCount = '') => ({ kind: 'normal', count, pendingOp, opCount });
const visual = (anchor, cursor, linewise, count = '') => ({ kind: 'visual', linewise: Boolean(linewise), anchor: { ...anchor }, cursor: { ...cursor }, count });

const isPos = (p) => p !== null && typeof p === 'object' && Number.isInteger(p.block) && p.block >= 0 && Number.isInteger(p.offset) && p.offset >= 0;
const isCount = (c) => c === '' || (typeof c === 'string' && /^[1-9][0-9]*$/.test(c) && c.length <= MAX_COUNT_DIGITS);

/** Throws when `state` is not one the machine can be in. */
export function checkVimModeState(state) {
  if (!state || typeof state !== 'object' || !KINDS.has(state.kind)) throw new Error(`vim mode: unknown kind ${state?.kind}`);
  const keys = Object.keys(state).sort().join(',');
  switch (state.kind) {
    case 'off':
    case 'insert':
      if (keys !== 'kind') throw new Error(`vim mode: ${state.kind} carries ${keys}`);
      return state;
    case 'normal':
      if (keys !== 'count,kind,opCount,pendingOp') throw new Error(`vim mode: normal carries ${keys}`);
      if (!isCount(state.count) || !isCount(state.opCount)) throw new Error('vim mode: bad count');
      if (state.pendingOp !== null && !OPERATORS.has(state.pendingOp)) throw new Error(`vim mode: bad operator ${state.pendingOp}`);
      if (state.pendingOp === null && state.opCount !== '') throw new Error('vim mode: operator count without an operator');
      return state;
    case 'visual':
      if (keys !== 'anchor,count,cursor,kind,linewise') throw new Error(`vim mode: visual carries ${keys}`);
      if (typeof state.linewise !== 'boolean') throw new Error('vim mode: linewise must be a boolean');
      if (!isPos(state.anchor) || !isPos(state.cursor)) throw new Error('vim mode: bad visual position');
      if (!isCount(state.count)) throw new Error('vim mode: bad count');
      return state;
  }
  return state;
}

/** Whether anything typed toward a command is waiting: a count or an operator. */
export function hasPendingInput(state) {
  if (state.kind === 'normal') return state.count !== '' || state.pendingOp !== null || state.opCount !== '';
  if (state.kind === 'visual') return state.count !== '';
  return false;
}

/** The count typed so far, as a number, or null. */
export function countOf(state) {
  return state.count ? parseInt(state.count, 10) : null;
}

/** The count an operator and its motion add up to (`2d3w` is 6), or null for none. */
export function effectiveCount(state) {
  const a = state.opCount ? parseInt(state.opCount, 10) : null;
  const b = state.count ? parseInt(state.count, 10) : null;
  if (a === null && b === null) return null;
  return Math.min(9999, Math.max(1, (a ?? 1) * (b ?? 1)));
}

/** What the indicator shows of the keys typed so far. */
export function pendingText(state) {
  if (state.kind === 'normal') return `${state.opCount}${state.pendingOp ?? ''}${state.count}`;
  if (state.kind === 'visual') return state.count;
  return '';
}

const keysMode = (kind) => ({ type: 'keysMode', mode: keysModeOf(kind) });
const BREAK = { type: 'breakUndoGroup' };

function move(from, to, extra = []) {
  const effects = [...extra];
  // Each insert session is its own undo step: entering or leaving insert ends the one before.
  if ((from.kind === 'insert') !== (to.kind === 'insert') && from.kind !== 'off' && to.kind !== 'off') effects.push(BREAK);
  if (from.kind !== to.kind) effects.push(keysMode(to.kind));
  return { state: to, effects };
}

const stay = (state) => ({ state, effects: [] });

/** As `move`, but tells the key layer its mode even when the kind is unchanged. */
function force(from, to) {
  const { state, effects } = move(from, to);
  return { state, effects: [...effects.filter((e) => e.type !== 'keysMode'), keysMode(to.kind)] };
}

/**
 * @param event one of
 *   { type: 'enable' } | { type: 'disable' }
 *   { type: 'enterNormal' } | { type: 'enterInsert' }
 *   { type: 'toggleVisual', linewise, pos } | { type: 'enterVisualRange', anchor, cursor, linewise }
 *   { type: 'exitVisual' } | { type: 'updateVisualCursor', cursor }
 *   { type: 'digit', ch } | { type: 'operator', op } | { type: 'consumeMotion' } | { type: 'clearPending' }
 */
export function transitionVimMode(state, event) {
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
      if (state.kind !== 'normal' || !OPERATORS.has(event.op)) return stay(state);
      return stay(normal('', event.op, state.count));
    case 'consumeMotion':
    case 'clearPending':
      if (state.kind === 'normal') return stay(normal());
      if (state.kind === 'visual') return stay(visual(state.anchor, state.cursor, state.linewise));
      return stay(state);
    default:
      throw new Error(`vim mode: unknown event ${event.type}`);
  }
}
