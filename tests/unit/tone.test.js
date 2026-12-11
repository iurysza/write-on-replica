import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ToneSession } from '../../web/src/doc/tone.ts';

function replay(session, start, steps) {
  let showing = start;
  let now = 0;
  return steps.map(([gap, to]) => {
    now += gap;
    const tone = session.change(showing, to, now);
    showing = to;
    return tone;
  });
}

test('hovering: the tick is low only on returning to the variant the burst began on', () => {
  const tones = replay(new ToneSession({ idleMs: 1750 }), 2, [[0, 1], [545, 0], [555, 1], [628, 2]]);
  assert.deepEqual(tones, ['high', 'high', 'high', 'low']);
});

test('hovering: landing on the first variant is not what makes the tick low', () => {
  const tones = replay(new ToneSession({ idleMs: 1750 }), 2, [[0, 1], [500, 0]]);
  assert.deepEqual(tones, ['high', 'high']);
});

test('hovering: a pause starts a new burst from wherever the text then stands', () => {
  const tones = replay(new ToneSession({ idleMs: 1750 }), 0, [[0, 1], [1300, 2], [900, 0], [2700, 1], [2070, 2], [3300, 0]]);
  assert.deepEqual(tones, ['high', 'high', 'low', 'high', 'high', 'high']);
});

test('hovering: gaps of up to 1.45 s keep the burst alive', () => {
  const tones = replay(new ToneSession({ idleMs: 1750 }), 0, [[0, 1], [600, 2], [650, 3], [1250, 4], [1450, 3], [460, 2], [700, 1], [530, 0]]);
  assert.deepEqual(tones, ['high', 'high', 'high', 'high', 'high', 'high', 'high', 'low']);
});

test('ending a session makes the next change start a new one', () => {
  const session = new ToneSession({ idleMs: 1750 });
  assert.equal(session.change(0, 1, 0), 'high');
  session.end();
  assert.equal(session.change(1, 0, 100), 'high', 'home is now 1, so 0 is not a return');
  assert.equal(session.change(0, 1, 200), 'low');
});

test('the panel: home is the variant showing when the group was targeted, however long ago', () => {
  const session = new ToneSession({ idleMs: Infinity });
  session.begin(0, 0);
  const tones = replay(session, 0, [[2200, 6], [1800, 7], [4900, 6], [650, 5], [600, 4], [700, 3], [550, 2], [600, 1], [550, 0], [850, 1]]);
  assert.deepEqual(tones, ['high', 'high', 'high', 'high', 'high', 'high', 'high', 'high', 'low', 'high']);
});

test('the panel: removing a typed variant returns to home with a low tick', () => {
  const session = new ToneSession({ idleMs: Infinity });
  session.begin('dominates', 0);
  assert.equal(session.change('dominates', 'O', 3000), 'high');
  assert.equal(session.change('O', 'dominates', 4100), 'low');
});

test('renaming the home variant keeps it home', () => {
  const session = new ToneSession({ idleMs: Infinity });
  session.begin('tension', 0);
  session.rename('tension', 'tensions');
  assert.equal(session.change('tensions', 'pressure', 10), 'high');
  assert.equal(session.change('pressure', 'tensions', 20), 'low');
});

test('the session is an explicit inactive/active state', () => {
  const session = new ToneSession({ idleMs: 1000 });
  assert.deepEqual(session.state, { kind: 'inactive' });
  assert.equal(session.home, null);
  session.begin('a', 10);
  assert.deepEqual(session.state, { kind: 'active', home: 'a', lastChange: 10 });
  assert.equal(session.change('a', 'b', 500), 'high');
  assert.deepEqual(session.state, { kind: 'active', home: 'a', lastChange: 500 });
  session.rename('a', 'A');
  assert.deepEqual(session.state, { kind: 'active', home: 'A', lastChange: 500 });
  session.rename('zzz', 'q');
  assert.equal(session.home, 'A');
  assert.equal(session.change('b', 'A', 2000), 'high');
  assert.deepEqual(session.state, { kind: 'active', home: 'b', lastChange: 2000 });
  session.end();
  assert.deepEqual(session.state, { kind: 'inactive' });
  assert.equal(session.home, null);
  session.rename('b', 'c');
  assert.deepEqual(session.state, { kind: 'inactive' });
  assert.equal(session.change('x', 'x', 3000), 'low');
  assert.deepEqual(session.state, { kind: 'active', home: 'x', lastChange: 3000 });
});
