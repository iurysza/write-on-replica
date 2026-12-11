import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createKeymap } from '../../web/src/keys/keymap.ts';
import { IDLE, transitionHeldKeys } from '../../web/src/keys/held-keys.ts';
import { NONE, createOverlays, transitionOverlay } from '../../web/src/doc/overlays.ts';
import { ui } from '../../web/src/state.ts';

// --- M16: chord prefix ------------------------------------------------------------------------

function twoModes() {
  const keymap = createKeymap();
  keymap.addDefaults('normal', { 'go-top': 'g g' });
  keymap.addDefaults('insert', { escape: 'j k', 'go-g': 'g' });
  return keymap;
}

test('M16: a prefix completes in the mode it was pressed in', () => {
  const keymap = twoModes();
  assert.deepEqual(keymap.feed('normal', 'g'), { pending: 'g' });
  assert.equal(keymap.pending, 'g');
  assert.deepEqual(keymap.feed('normal', 'g'), { command: 'go-top' });
  assert.equal(keymap.pending, '');
});

test('M16: a prefix from one mode is never joined to a press in another', () => {
  const keymap = twoModes();
  assert.deepEqual(keymap.feed('insert', 'j'), { pending: 'j' });
  // `k` in normal is nothing; with stitching it would have been insert's `j k`.
  assert.equal(keymap.feed('normal', 'k'), null);
  assert.equal(keymap.pending, '');
  assert.deepEqual(keymap.feed('normal', 'g'), { pending: 'g' });
  // `g` in insert is a key of its own there; normal's `g` prefix does not make it `g g`.
  assert.deepEqual(keymap.feed('insert', 'g'), { command: 'go-g' });
});

test('M16: reset and a rebuild return to idle', () => {
  const keymap = twoModes();
  keymap.feed('normal', 'g');
  keymap.reset();
  assert.equal(keymap.pending, '');
  keymap.feed('normal', 'g');
  keymap.configure({ keys: {} });
  assert.equal(keymap.pending, '');
});

// --- M17: held printable keys -----------------------------------------------------------------

const sel = { start: { block: 0, offset: 3 }, end: { block: 0, offset: 3 } };
const types = (effects) => effects.map((effect) => effect.type);

test('M17: hold starts a timer and keeps the text and caret', () => {
  const { state, effects } = transitionHeldKeys(IDLE, { type: 'hold', ch: 'j', selection: sel });
  assert.deepEqual(state, { kind: 'holding', text: 'j', selection: sel });
  assert.deepEqual(types(effects), ['startTimer']);
});

test('M17: hold while holding writes the old text first', () => {
  const holding = { kind: 'holding', text: 'j', selection: sel };
  const { state, effects } = transitionHeldKeys(holding, { type: 'hold', ch: 'q', selection: null });
  assert.deepEqual(state, { kind: 'holding', text: 'q', selection: null });
  assert.deepEqual(types(effects), ['cancelTimer', 'write', 'startTimer']);
  assert.equal(effects[1].text, 'j');
});

test('M17: extend adds to the text, keeps the first caret and restarts the timer', () => {
  const holding = { kind: 'holding', text: 'j', selection: sel };
  const { state, effects } = transitionHeldKeys(holding, { type: 'extend', ch: 'k' });
  assert.deepEqual(state, { kind: 'holding', text: 'jk', selection: sel });
  assert.deepEqual(types(effects), ['cancelTimer', 'startTimer']);
});

test('M17: flush writes what is held; flush when idle writes nothing', () => {
  const holding = { kind: 'holding', text: 'j', selection: sel };
  const flushed = transitionHeldKeys(holding, { type: 'flush', resetPending: true });
  assert.deepEqual(flushed.state, IDLE);
  assert.deepEqual(types(flushed.effects), ['cancelTimer', 'resetPending', 'write']);
  assert.deepEqual(flushed.effects[2], { type: 'write', text: 'j', selection: sel });
  assert.deepEqual(types(transitionHeldKeys(IDLE, { type: 'flush' }).effects), []);
  assert.deepEqual(types(transitionHeldKeys(IDLE, { type: 'flush', resetPending: true }).effects), ['resetPending']);
});

test('M17: clear forgets what is held and never writes', () => {
  const holding = { kind: 'holding', text: 'j', selection: sel };
  const cleared = transitionHeldKeys(holding, { type: 'clear', resetPending: true });
  assert.deepEqual(cleared.state, IDLE);
  assert.ok(!types(cleared.effects).includes('write'));
  assert.deepEqual(types(cleared.effects), ['cancelTimer', 'resetPending']);
});

test('M17: timeout writes and forgets the prefix; a stale timeout when idle does nothing', () => {
  const holding = { kind: 'holding', text: 'jk', selection: sel };
  const timed = transitionHeldKeys(holding, { type: 'timeout' });
  assert.deepEqual(timed.state, IDLE);
  assert.deepEqual(types(timed.effects), ['resetPending', 'write']);
  assert.deepEqual(transitionHeldKeys(IDLE, { type: 'timeout' }), { state: IDLE, effects: [] });
});

// --- M18-M25: modal overlays ------------------------------------------------------------------

const OVERLAYS = [{ kind: 'palette' }, { kind: 'card', name: 'shortcuts' }, { kind: 'source' }, { kind: 'labMenu' }];

test('M18: opening from none closes only the context menu', () => {
  for (const overlay of OVERLAYS) {
    const { state, effects } = transitionOverlay(NONE, { type: 'open', overlay });
    assert.deepEqual(state, overlay);
    assert.deepEqual(effects, [{ type: 'closeMenu' }]);
  }
});

test('M18: opening any overlay over another closes the other first (at most one open)', () => {
  for (const from of OVERLAYS) {
    for (const to of OVERLAYS) {
      if (from.kind === to.kind) continue;
      const { state, effects } = transitionOverlay(from, { type: 'open', overlay: to });
      assert.deepEqual(state, to, `${from.kind} -> ${to.kind}`);
      assert.deepEqual(effects, [{ type: 'closeMenu' }, { type: 'close', overlay: from }]);
    }
  }
});

test('C2: a card, the source view or the Lab menu over the palette closes the palette', () => {
  for (const to of OVERLAYS.slice(1)) {
    const { state, effects } = transitionOverlay({ kind: 'palette' }, { type: 'open', overlay: to });
    assert.notEqual(state.kind, 'palette');
    assert.ok(effects.some((effect) => effect.type === 'close' && effect.overlay.kind === 'palette'));
  }
});

test('C3: a card over the source view closes the source view', () => {
  const { state, effects } = transitionOverlay({ kind: 'source' }, { type: 'open', overlay: { kind: 'card', name: 'shortcuts' } });
  assert.deepEqual(state, { kind: 'card', name: 'shortcuts' });
  assert.ok(effects.some((effect) => effect.type === 'close' && effect.overlay.kind === 'source'));
});

test('M18: a closed event only clears the overlay of its own kind', () => {
  assert.deepEqual(transitionOverlay({ kind: 'source' }, { type: 'closed', kind: 'source' }).state, NONE);
  assert.deepEqual(transitionOverlay({ kind: 'source' }, { type: 'closed', kind: 'palette' }).state, { kind: 'source' });
});

test('M18: the coordinator runs the closers the features registered', () => {
  const overlays = createOverlays();
  const log = [];
  overlays.registerMenu(() => log.push('menu'));
  overlays.register('palette', () => {
    log.push('close palette');
    overlays.closed('palette');
  });
  overlays.opening({ kind: 'palette' });
  assert.ok(overlays.isOpen('palette'));
  overlays.opening({ kind: 'card', name: 'shortcuts' });
  assert.deepEqual(log, ['menu', 'menu', 'close palette']);
  assert.deepEqual(overlays.current(), { kind: 'card', name: 'shortcuts' });
});

// --- M21: UI flags ----------------------------------------------------------------------------

test('S5: a nested ui.set never leaves a later listener with stale flags', () => {
  ui.set({ review: false, overflow: false });
  const seen = [];
  const stops = [
    ui.on((flags, patch) => {
      if (patch.review === true && flags.overflow) ui.set({ overflow: false });
    }),
    ui.on((flags, patch) => seen.push({ flags: { review: flags.review, overflow: flags.overflow }, patch, live: ui.get('overflow') })),
  ];
  ui.set({ overflow: true });
  seen.length = 0;
  ui.set({ review: true });
  for (const stop of stops) stop();
  assert.equal(seen.length, 2);
  for (const entry of seen) assert.equal(entry.flags.overflow, entry.live, 'snapshot matches the live flags');
  assert.deepEqual(seen[0].patch, { review: true });
  assert.deepEqual(seen[1].patch, { overflow: false });
  ui.set({ review: false, overflow: false });
});
