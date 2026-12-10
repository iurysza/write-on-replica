import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  initialVimMode,
  checkVimModeState,
  transitionVimMode,
  keysModeOf,
  hasPendingInput,
  countOf,
  effectiveCount,
  pendingText,
} from '../../web/src/doc/vim-mode.js';
import { initialEditSession, transitionEditSession, insertsText } from '../../web/src/doc/edit-session.js';

const P = (block, offset) => ({ block, offset });
const NORMAL = { kind: 'normal', count: '', pendingOp: null, opCount: '' };
const run = (state, ...events) => {
  const effects = [];
  for (const event of events) {
    const result = transitionVimMode(state, event);
    checkVimModeState(result.state);
    effects.push(...result.effects);
    state = result.state;
  }
  return { state, effects };
};

// --- Vim mode -------------------------------------------------------------------------------------

test('Vim starts off and enable puts it in normal mode', () => {
  assert.deepEqual(initialVimMode(), { kind: 'off' });
  const { state, effects } = run(initialVimMode(), { type: 'enable' });
  assert.deepEqual(state, NORMAL);
  assert.deepEqual(effects, [{ type: 'keysMode', mode: 'normal' }]);
  assert.deepEqual(run(state, { type: 'enable' }).effects, [], 'enabling again changes nothing');
});

test('disable drops a visual selection and anything pending', () => {
  const visual = run(initialVimMode(), { type: 'enable' }, { type: 'toggleVisual', linewise: false, pos: P(1, 2) }, { type: 'digit', ch: '3' }).state;
  const { state, effects } = run(visual, { type: 'disable' });
  assert.deepEqual(state, { kind: 'off' });
  assert.deepEqual(effects, [{ type: 'keysMode', mode: 'insert' }]);
  assert.deepEqual(run(state, { type: 'enterNormal' }).state, { kind: 'off' }, 'off ignores mode keys');
  assert.deepEqual(run(state, { type: 'enterInsert' }).state, { kind: 'off' });
});

test('entering and leaving insert ends the undo group and tells the key layer', () => {
  const on = run(initialVimMode(), { type: 'enable' }).state;
  const insert = run(on, { type: 'enterInsert' });
  assert.deepEqual(insert.state, { kind: 'insert' });
  assert.deepEqual(insert.effects, [{ type: 'breakUndoGroup' }, { type: 'keysMode', mode: 'insert' }]);
  const back = run(insert.state, { type: 'enterNormal' });
  assert.deepEqual(back.state, NORMAL);
  assert.deepEqual(back.effects, [{ type: 'breakUndoGroup' }, { type: 'keysMode', mode: 'normal' }]);
  // Normal to normal still resyncs the key layer, but no insert session ended.
  assert.deepEqual(run(on, { type: 'enterNormal' }).effects, [{ type: 'keysMode', mode: 'normal' }]);
});

test('enterInsert and enterNormal clear a count and a waiting operator', () => {
  const pending = run(initialVimMode(), { type: 'enable' }, { type: 'digit', ch: '2' }, { type: 'operator', op: 'd' }).state;
  assert.equal(hasPendingInput(pending), true);
  assert.deepEqual(run(pending, { type: 'enterNormal' }).state, NORMAL);
  assert.deepEqual(run(pending, { type: 'enterInsert' }).state, { kind: 'insert' });
});

test('v and V start, change and end a visual selection', () => {
  const on = run(initialVimMode(), { type: 'enable' }).state;
  const v = run(on, { type: 'toggleVisual', linewise: false, pos: P(2, 4) });
  assert.deepEqual(v.state, { kind: 'visual', linewise: false, anchor: P(2, 4), cursor: P(2, 4), count: '' });
  assert.deepEqual(v.effects, [{ type: 'keysMode', mode: 'visual' }]);
  const moved = run(v.state, { type: 'updateVisualCursor', cursor: P(2, 9) }).state;
  assert.deepEqual(moved.cursor, P(2, 9));
  const line = run(moved, { type: 'toggleVisual', linewise: true, pos: P(0, 0) });
  assert.deepEqual(line.state, { kind: 'visual', linewise: true, anchor: P(2, 4), cursor: P(2, 9), count: '' }, 'V keeps the ends and changes the kind');
  assert.deepEqual(line.effects, []);
  const off = run(line.state, { type: 'toggleVisual', linewise: true, pos: P(0, 0) });
  assert.deepEqual(off.state, NORMAL, 'the same key again ends the mode');
  assert.deepEqual(off.effects, [{ type: 'keysMode', mode: 'normal' }]);
});

test('visual cannot start from insert or off, and its data goes with it', () => {
  const insert = run(initialVimMode(), { type: 'enable' }, { type: 'enterInsert' }).state;
  assert.deepEqual(run(insert, { type: 'toggleVisual', linewise: false, pos: P(0, 0) }).state, insert);
  assert.deepEqual(run(initialVimMode(), { type: 'toggleVisual', linewise: false, pos: P(0, 0) }).state, { kind: 'off' });
  const visual = run(initialVimMode(), { type: 'enable' }, { type: 'toggleVisual', linewise: false, pos: P(0, 0) }).state;
  for (const event of [{ type: 'exitVisual' }, { type: 'enterNormal' }, { type: 'enterInsert' }, { type: 'disable' }]) {
    const { state } = run(visual, event);
    assert.equal('anchor' in state || 'cursor' in state || 'linewise' in state, false, `${event.type} leaves no selection behind`);
  }
  assert.deepEqual(run(NORMAL, { type: 'exitVisual' }), { state: NORMAL, effects: [] }, 'exitVisual outside visual does nothing');
  assert.deepEqual(run(NORMAL, { type: 'updateVisualCursor', cursor: P(1, 1) }).state, NORMAL);
});

test('enterVisualRange selects a given range (alternatives) from normal or visual', () => {
  const on = run(initialVimMode(), { type: 'enable' }).state;
  const { state, effects } = run(on, { type: 'enterVisualRange', anchor: P(1, 3), cursor: P(1, 8), linewise: false });
  assert.deepEqual(state, { kind: 'visual', linewise: false, anchor: P(1, 3), cursor: P(1, 8), count: '' });
  assert.deepEqual(effects, [{ type: 'keysMode', mode: 'visual' }]);
  assert.deepEqual(run(state, { type: 'enterVisualRange', anchor: P(2, 0), cursor: P(2, 1), linewise: false }).effects, []);
  assert.deepEqual(run(initialVimMode(), { type: 'enterVisualRange', anchor: P(0, 0), cursor: P(0, 0), linewise: false }).state, { kind: 'off' });
});

test('digits build a count, capped at four, and 0 only continues one', () => {
  let state = run(initialVimMode(), { type: 'enable' }).state;
  state = run(state, { type: 'digit', ch: '0' }).state;
  assert.equal(state.count, '', '0 alone is not a count');
  state = run(state, ...'12345'.split('').map((ch) => ({ type: 'digit', ch }))).state;
  assert.equal(state.count, '1234');
  assert.equal(countOf(state), 1234);
  assert.deepEqual(run(state, { type: 'digit', ch: 'x' }).state, state);
  const visual = run(NORMAL, { type: 'toggleVisual', linewise: false, pos: P(0, 0) }, { type: 'digit', ch: '3' }).state;
  assert.equal(visual.count, '3', 'visual takes a count too');
  assert.equal(pendingText(visual), '3');
  assert.deepEqual(run({ kind: 'insert' }, { type: 'digit', ch: '3' }).state, { kind: 'insert' });
});

test('an operator moves the count before it, and its motion multiplies them', () => {
  const state = run(NORMAL, { type: 'digit', ch: '2' }, { type: 'operator', op: 'd' }, { type: 'digit', ch: '3' }).state;
  assert.deepEqual(state, { kind: 'normal', count: '3', pendingOp: 'd', opCount: '2' });
  assert.equal(pendingText(state), '2d3');
  assert.equal(effectiveCount(state), 6);
  assert.equal(effectiveCount(NORMAL), null);
  assert.deepEqual(run(state, { type: 'consumeMotion' }).state, NORMAL);
  assert.deepEqual(run(state, { type: 'clearPending' }).state, NORMAL);
  assert.deepEqual(run(NORMAL, { type: 'operator', op: 'q' }).state, NORMAL, 'only d, c and y wait for a motion');
  const visual = run(NORMAL, { type: 'toggleVisual', linewise: false, pos: P(0, 0) }).state;
  assert.deepEqual(run(visual, { type: 'operator', op: 'd' }).state, visual, 'in visual the operator acts at once, through exitVisual');
});

test('clearPending keeps the visual selection and drops its count', () => {
  const visual = run(NORMAL, { type: 'toggleVisual', linewise: true, pos: P(3, 1) }, { type: 'digit', ch: '4' }).state;
  assert.deepEqual(run(visual, { type: 'clearPending' }).state, { kind: 'visual', linewise: true, anchor: P(3, 1), cursor: P(3, 1), count: '' });
  assert.deepEqual(run({ kind: 'insert' }, { type: 'clearPending' }).state, { kind: 'insert' });
});

test('keysModeOf maps each kind to the key layer', () => {
  assert.deepEqual(['off', 'insert', 'normal', 'visual'].map(keysModeOf), ['insert', 'insert', 'normal', 'visual']);
});

test('checkVimModeState rejects states the machine cannot be in', () => {
  const bad = [
    null,
    { kind: 'replace' },
    { kind: 'insert', count: '' },
    { kind: 'off', anchor: P(0, 0) },
    { kind: 'normal', count: '', pendingOp: null, opCount: '', anchor: P(0, 0), cursor: P(0, 0), linewise: false },
    { kind: 'normal', count: '', pendingOp: null },
    { kind: 'normal', count: '0', pendingOp: null, opCount: '' },
    { kind: 'normal', count: '12345', pendingOp: null, opCount: '' },
    { kind: 'normal', count: '', pendingOp: 'x', opCount: '' },
    { kind: 'normal', count: '', pendingOp: null, opCount: '2' },
    { kind: 'visual', linewise: 'yes', anchor: P(0, 0), cursor: P(0, 0), count: '' },
    { kind: 'visual', linewise: false, anchor: null, cursor: P(0, 0), count: '' },
    { kind: 'visual', linewise: false, anchor: P(0, 0), cursor: { block: -1, offset: 0 }, count: '' },
    { kind: 'visual', linewise: false, anchor: P(0, 0), cursor: P(0, 0), count: '', pendingOp: 'd' },
  ];
  for (const state of bad) assert.throws(() => checkVimModeState(state), undefined, JSON.stringify(state));
  for (const state of [{ kind: 'off' }, { kind: 'insert' }, NORMAL, { kind: 'normal', count: '3', pendingOp: 'y', opCount: '2' }]) {
    assert.equal(checkVimModeState(state), state);
  }
  assert.throws(() => transitionVimMode(NORMAL, { type: 'nope' }));
});

// --- Native edit session -------------------------------------------------------------------------

test('a native edit records the state from before it, read back on input', () => {
  const s0 = initialEditSession();
  assert.deepEqual(s0, { kind: 'idle' });
  const s1 = transitionEditSession(s0, { type: 'beforeInput', before: 'B', key: 'type', inserts: true, canType: true });
  assert.deepEqual(s1, { state: { kind: 'native', before: 'B', key: 'type' }, effects: [] });
  const s2 = transitionEditSession(s1.state, { type: 'input' });
  assert.deepEqual(s2, { state: { kind: 'idle' }, effects: [{ type: 'sync', before: 'B', key: 'type' }] });
  assert.deepEqual(transitionEditSession(s0, { type: 'input' }).effects, [{ type: 'sync', before: null, key: null }], 'an input nobody announced is still read');
});

test('typing is refused while keys are commands; deleting is not', () => {
  const refused = transitionEditSession(initialEditSession(), { type: 'beforeInput', before: 'B', key: 'type', inserts: true, canType: false });
  assert.deepEqual(refused, { state: { kind: 'idle' }, effects: [{ type: 'cancel' }] });
  const del = transitionEditSession(initialEditSession(), { type: 'beforeInput', before: 'B', key: 'delete', inserts: false, canType: false });
  assert.deepEqual(del.state, { kind: 'native', before: 'B', key: 'delete' });
});

test('composition holds the edit until it ends, then syncs or reverts', () => {
  const start = transitionEditSession(initialEditSession(), { type: 'compositionStart', before: 'B', canType: true });
  assert.deepEqual(start.state, { kind: 'composing', before: 'B', key: 'type' });
  assert.deepEqual(transitionEditSession(start.state, { type: 'input' }), { state: start.state, effects: [] }, 'input while composing waits');
  assert.deepEqual(
    transitionEditSession(start.state, { type: 'beforeInput', before: 'X', key: 'type', inserts: true, canType: true }),
    { state: start.state, effects: [] },
  );
  assert.deepEqual(transitionEditSession(start.state, { type: 'compositionStart', before: 'X' }).state, start.state);
  assert.deepEqual(transitionEditSession(start.state, { type: 'compositionEnd', canType: true }), {
    state: { kind: 'idle' },
    effects: [{ type: 'sync', before: 'B', key: 'type' }],
  });
  assert.deepEqual(transitionEditSession(start.state, { type: 'compositionEnd', canType: false }), {
    state: { kind: 'idle' },
    effects: [{ type: 'revert' }],
  });
});

test('composition keeps the snapshot of a native edit already in flight', () => {
  const native = transitionEditSession(initialEditSession(), { type: 'beforeInput', before: 'A', key: 'type', inserts: true, canType: true }).state;
  assert.deepEqual(transitionEditSession(native, { type: 'compositionStart', before: 'B' }).state, { kind: 'composing', before: 'A', key: 'type' });
});

test('reset drops any edit in flight', () => {
  for (const state of [{ kind: 'idle' }, { kind: 'native', before: 'A', key: 'type' }, { kind: 'composing', before: 'A', key: 'type' }]) {
    assert.deepEqual(transitionEditSession(state, { type: 'reset' }), { state: { kind: 'idle' }, effects: [] });
  }
  assert.throws(() => transitionEditSession({ kind: 'idle' }, { type: 'nope' }));
});

test('insertsText names typing, not pastes, Return or deleting', () => {
  for (const type of ['insertText', 'insertCompositionText', 'insertFromComposition', 'insertReplacementText']) assert.equal(insertsText(type), true, type);
  for (const type of ['insertParagraph', 'insertLineBreak', 'insertFromPaste', 'insertFromDrop', 'deleteContentBackward', 'formatBold', undefined]) {
    assert.equal(insertsText(type), false, String(type));
  }
});
