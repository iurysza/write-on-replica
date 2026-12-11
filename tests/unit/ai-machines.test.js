import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CLOSED, transitionPanel, checkPanelState, hasDraftRow } from '../../web/src/doc/panel-state.ts';
import { IDLE, SEALED, NOTHING_NEW, transitionAIAlts, checkAIAltsState, contextFor } from '../../web/src/doc/ai-alts-state.ts';
import { EMPTY, transitionTrimCache, checkTrimCache } from '../../web/src/doc/trim-cache.ts';
import { htmlToBlocks } from '../../web/src/doc/format.ts';
import { showVariant, insertText } from '../../web/src/doc/blocks.ts';

/** Runs events through a machine, checking every state on the way. */
function run(transition, check, state, events) {
  const effects = [];
  for (const event of events) {
    const result = transition(state, event);
    state = result.state;
    check(state);
    effects.push(...result.effects);
  }
  return { state, effects };
}
const types = (effects) => effects.map((effect) => effect.type);

// --- M9: the panel --------------------------------------------------------------------------------

const panel = (state, events) => run(transitionPanel, checkPanelState, state, events);
const browse = (patch = {}) => panel(CLOSED, [{ type: 'take', vid: 'g1', spot: { block: 0, offset: 2 }, draft: true, ...patch }]).state;

test('M9: take opens browsing on a target with its spot, held group and empty row', () => {
  const state = browse();
  assert.deepEqual(state, { kind: 'browsing', vid: 'g1', heldId: 'g1', spot: { block: 0, offset: 2 }, draft: true, before: null });
  assert.equal(hasDraftRow(state), true);
  assert.equal(hasDraftRow(CLOSED), false);
});

test('M9: browsing transitions: spot, before, draft, letGo; take again keeps the spot unless given', () => {
  let { state } = panel(browse(), [{ type: 'before', before: 'old' }, { type: 'draft', draft: false }, { type: 'letGo' }, { type: 'spot', spot: { block: 1, offset: 0 } }]);
  assert.deepEqual(state, { kind: 'browsing', vid: 'g1', heldId: null, spot: { block: 1, offset: 0 }, draft: false, before: 'old' });
  ({ state } = panel(state, [{ type: 'take', vid: 'g2', draft: false }]));
  assert.deepEqual(state, { kind: 'browsing', vid: 'g2', heldId: 'g2', spot: { block: 1, offset: 0 }, draft: false, before: null });
});

test('M9: asking holds its row as the empty row; arrive, finish commits and leaves browsing', () => {
  let { state, effects } = panel(browse(), [{ type: 'ask' }]);
  assert.deepEqual(effects, [{ type: 'ask', vid: 'g1' }]);
  assert.deepEqual(state, { kind: 'asking', vid: 'g1', heldId: 'g1', spot: { block: 0, offset: 2 }, arrived: [], before: null });
  assert.equal(hasDraftRow(state), true);
  assert.equal('draft' in state, false, 'asking && !draft cannot be written down');
  ({ state, effects } = panel(state, [{ type: 'draft', draft: false }, { type: 'ask' }, { type: 'arrive', text: 'one' }, { type: 'arrive', text: 'two' }]));
  assert.equal(state.kind, 'asking', 'draft and a second ask change nothing while asking');
  assert.deepEqual(state.arrived, ['one', 'two']);
  assert.deepEqual(effects, []);
  ({ state, effects } = panel(state, [{ type: 'finish' }]));
  assert.equal(state.kind, 'browsing');
  assert.equal(state.draft, false);
  assert.deepEqual(types(effects), ['commit']);
});

test('M9: fail while asking leaves browsing with the empty row and says why', () => {
  const { state, effects } = panel(browse(), [{ type: 'ask' }, { type: 'fail', reason: 'nope' }]);
  assert.equal(state.kind, 'browsing');
  assert.equal(state.draft, true);
  assert.deepEqual(effects.at(-1), { type: 'failed', reason: 'nope' });
});

test('M9 / B1: an undo while asking calls the AI off first, and a late failure is ignored', () => {
  // The row-mark step is undone: the empty row goes away.
  let { state, effects } = panel(browse(), [{ type: 'ask' }, { type: 'travel', draft: false }]);
  assert.deepEqual(types(effects), ['ask', 'cancelAI']);
  assert.deepEqual(state, { kind: 'browsing', vid: 'g1', heldId: 'g1', spot: { block: 0, offset: 2 }, draft: false, before: null });
  const before = state;
  ({ state, effects } = panel(state, [{ type: 'fail', reason: 'late' }, { type: 'arrive', text: 'late' }, { type: 'finish' }]));
  assert.equal(state, before, 'nothing late touches the panel');
  assert.deepEqual(effects, [], 'no ?? and no shake is written anywhere');
});

test('M9: travel while browsing only moves the empty row; cancel and close call the AI off only when asking', () => {
  assert.equal(panel(browse(), [{ type: 'travel', draft: false }]).state.draft, false);
  assert.deepEqual(panel(browse(), [{ type: 'cancel' }]).effects, []);
  const asked = panel(browse(), [{ type: 'ask' }]).state;
  const cancelled = panel(asked, [{ type: 'cancel' }]);
  assert.deepEqual(types(cancelled.effects), ['cancelAI']);
  assert.equal(cancelled.state.kind, 'browsing');
  assert.equal(cancelled.state.draft, true);
  assert.deepEqual(panel(asked, [{ type: 'close' }]), { state: CLOSED, effects: [{ type: 'cancelAI' }] });
  assert.deepEqual(panel(browse(), [{ type: 'close' }]), { state: CLOSED, effects: [] });
  assert.deepEqual(types(panel(asked, [{ type: 'take', vid: 'g2' }]).effects), ['cancelAI']);
});

test('M9: closed ignores everything but take', () => {
  for (const type of ['ask', 'arrive', 'finish', 'fail', 'cancel', 'travel', 'draft', 'before', 'spot', 'letGo', 'close']) {
    assert.deepEqual(transitionPanel(CLOSED, { type }), { state: CLOSED, effects: [] }, type);
  }
});

test('M9: checkPanelState rejects states that cannot be', () => {
  assert.throws(() => checkPanelState({ kind: 'asking', vid: 'g', arrived: [], draft: false }));
  assert.throws(() => checkPanelState({ kind: 'browsing', vid: null, draft: false }));
  assert.throws(() => checkPanelState({ kind: 'open' }));
});

// --- M8: AI alternatives ---------------------------------------------------------------------------

const alts = (state, events) => run(transitionAIAlts, checkAIAltsState, state, events);
const start = (id = 1) => ({ type: 'start', id, vid: 'g1', returning: false, context: 'ctx' });

test('M8: streaming shows suggestions one at a time, then commits them as a batch', () => {
  let { state, effects } = alts(IDLE, [start(), { type: 'accept', id: 1, texts: ['a', 'b'], count: 5 }]);
  assert.equal(state.kind, 'streaming');
  assert.deepEqual(state.waiting, ['a', 'b']);
  assert.equal(state.ended, null);
  ({ state, effects } = alts(state, [{ type: 'step', id: 1 }, { type: 'step', id: 1 }, { type: 'step', id: 1 }]));
  assert.deepEqual(effects, [{ type: 'show', text: 'a' }, { type: 'show', text: 'b' }]);
  assert.equal(state.kind, 'streaming', 'not over until the answer ends');
  ({ state, effects } = alts(state, [{ type: 'done', id: 1 }, { type: 'step', id: 1 }]));
  assert.equal(state, IDLE);
  assert.deepEqual(effects, [{ type: 'commit', vid: 'g1', texts: ['a', 'b'], returning: false }]);
});

test('M8: once all that was asked for is in, the stream is called off and the rest still shows', () => {
  const { state, effects } = alts(IDLE, [start(), { type: 'accept', id: 1, texts: ['a', 'b', 'c'], count: 3 }]);
  assert.deepEqual(types(effects), ['cancel']);
  assert.deepEqual(state.ended, { kind: 'ok' });
  const drained = alts(state, [{ type: 'step', id: 1 }, { type: 'step', id: 1 }, { type: 'step', id: 1 }, { type: 'step', id: 1 }]);
  assert.deepEqual(types(drained.effects), ['show', 'show', 'show', 'commit']);
});

test('M8: an error with nothing shown fails with its message; with some shown, what came stands', () => {
  assert.deepEqual(alts(IDLE, [start(), { type: 'error', id: 1, message: 'boom' }, { type: 'step', id: 1 }]).effects, [{ type: 'fail', message: 'boom' }]);
  const partial = alts(IDLE, [start(), { type: 'accept', id: 1, texts: ['a'], count: 5 }, { type: 'error', id: 1, message: 'boom' }, { type: 'step', id: 1 }, { type: 'step', id: 1 }]);
  assert.deepEqual(types(partial.effects), ['show', 'commit']);
  assert.deepEqual(alts(IDLE, [start(), { type: 'done', id: 1 }, { type: 'step', id: 1 }]).effects, [{ type: 'fail', message: NOTHING_NEW }]);
});

test('M8: events from an older request are ignored; a new start cancels the old one', () => {
  let { state, effects } = alts(IDLE, [start(1), start(2)]);
  assert.deepEqual(types(effects), ['cancel']);
  assert.equal(state.id, 2);
  ({ state, effects } = alts(state, [{ type: 'accept', id: 1, texts: ['x'], count: 5 }, { type: 'done', id: 1 }, { type: 'step', id: 1 }]));
  assert.deepEqual(state.waiting, []);
  assert.equal(state.ended, null);
  assert.deepEqual(effects, []);
});

test('M8 / B4: an edit around the target while streaming cancels it and calls the panel off; the same context does not', () => {
  let { state, effects } = alts(IDLE, [start(), { type: 'accept', id: 1, texts: ['a'], count: 5 }, { type: 'edited', context: 'ctx' }]);
  assert.equal(state.kind, 'streaming');
  assert.deepEqual(effects, []);
  ({ state, effects } = alts(state, [{ type: 'edited', context: 'ctx, edited' }]));
  assert.equal(state, IDLE);
  assert.deepEqual(types(effects), ['cancel', 'callOff']);
  // A late step or done from the stale request commits nothing.
  assert.deepEqual(alts(state, [{ type: 'done', id: 1 }, { type: 'step', id: 1 }]).effects, []);
  // The target gone (null context) does the same.
  assert.deepEqual(types(alts(IDLE, [start(), { type: 'edited', context: null }]).effects), ['cancel', 'callOff']);
});

test('M8: stop and seal; sealed refuses new requests', () => {
  assert.deepEqual(alts(IDLE, [start(), { type: 'stop' }]), { state: IDLE, effects: [{ type: 'cancel' }] });
  assert.deepEqual(alts(IDLE, [{ type: 'stop' }]).effects, []);
  const sealed = alts(IDLE, [start(), { type: 'seal' }]);
  assert.equal(sealed.state, SEALED);
  assert.deepEqual(types(sealed.effects), ['cancel']);
  assert.deepEqual(alts(SEALED, [start(5)]), { state: SEALED, effects: [] });
});

test('M8 / B4: contextFor changes with the words around the target, not with the target itself', () => {
  const blocks = htmlToBlocks('<p>One. It was a <span data-vid="aaaaaaa">big</span> day.</p><p>Next one.</p>');
  const context = contextFor(blocks, 'aaaaaaa');
  // Cycling the group (even with "a" turning into "an") leaves the context alone.
  assert.equal(contextFor(showVariant(blocks, 'aaaaaaa', 'enormous', { agreeArticle: true }).blocks, 'aaaaaaa'), context);
  // An edit in the same paragraph changes it; one in another paragraph does not.
  assert.notEqual(contextFor(insertText(blocks, { block: 0, offset: 0 }, 'So. ').blocks, 'aaaaaaa'), context);
  assert.equal(contextFor(insertText(blocks, { block: 1, offset: 0 }, 'So. ').blocks, 'aaaaaaa'), context);
  assert.equal(contextFor(blocks, 'missing'), null);
});

// --- M11: the trim cache ---------------------------------------------------------------------------

const cache = (state, events) => run(transitionTrimCache, checkTrimCache, state, events);

test('M11: empty -> reading -> kept; a kept answer survives stop and goes on retarget or forget', () => {
  const entry = { id: 'e1' };
  let { state, effects } = cache(EMPTY, [{ type: 'start', key: 'k', entry }]);
  assert.deepEqual(state, { kind: 'reading', key: 'k', entry });
  ({ state, effects } = cache(state, [{ type: 'settled', entry, outcome: { items: [] } }]));
  assert.deepEqual(state, { kind: 'kept', key: 'k', outcome: { items: [] } });
  ({ state } = cache(state, [{ type: 'stop' }, { type: 'retarget', key: 'k' }]));
  assert.equal(state.kind, 'kept', 'a stop or the same text keeps what came');
  ({ state, effects } = cache(state, [{ type: 'retarget', key: 'other' }]));
  assert.equal(state, EMPTY);
  assert.deepEqual(effects, []);
});

test('M11: a dropped answer empties the cache; one from an older entry is ignored', () => {
  const a = { id: 'a' };
  const b = { id: 'b' };
  let { state } = cache(EMPTY, [{ type: 'start', key: 'k', entry: a }, { type: 'dropped', entry: a }]);
  assert.equal(state, EMPTY);
  ({ state } = cache(EMPTY, [{ type: 'start', key: 'k', entry: b }, { type: 'dropped', entry: a }, { type: 'settled', entry: a, outcome: 1 }]));
  assert.equal(state.kind, 'reading');
  assert.equal(state.entry, b);
});

test('M11 / B9: stop leaves reading at once, so a start in the same tick asks afresh and can settle', () => {
  const old = { id: 'old' };
  let { state, effects } = cache(EMPTY, [{ type: 'start', key: 'k', entry: old }, { type: 'stop' }]);
  assert.equal(state, EMPTY, 'no cancelled entry left waiting for a microtask');
  assert.deepEqual(effects, [{ type: 'cancel', entry: old }]);
  const fresh = { id: 'fresh' };
  ({ state, effects } = cache(state, [{ type: 'start', key: 'k', entry: fresh }]));
  assert.deepEqual(state, { kind: 'reading', key: 'k', entry: fresh });
  assert.deepEqual(effects, []);
  // The old request's rejection arrives later and changes nothing; the fresh one settles.
  ({ state } = cache(state, [{ type: 'dropped', entry: old }, { type: 'settled', entry: fresh, outcome: 'said' }]));
  assert.deepEqual(state, { kind: 'kept', key: 'k', outcome: 'said' });
});

test('M11: forget and retarget call a reading request off; checkTrimCache rejects bad states', () => {
  const entry = { id: 'e' };
  assert.deepEqual(cache(EMPTY, [{ type: 'start', key: 'k', entry }, { type: 'forget' }]).effects, [{ type: 'cancel', entry }]);
  assert.deepEqual(cache(EMPTY, [{ type: 'start', key: 'k', entry }, { type: 'retarget', key: 'j' }]).effects, [{ type: 'cancel', entry }]);
  assert.throws(() => checkTrimCache({ kind: 'reading', key: 'k' }));
  assert.throws(() => checkTrimCache({ kind: 'kept', key: 'k' }));
  assert.throws(() => checkTrimCache({ kind: 'cached' }));
});
