import { test } from 'node:test';
import assert from 'node:assert/strict';
import { History } from '../../web/src/doc/history.ts';

test('a new history has nothing to undo or redo', () => {
  const h = new History();
  assert.equal(h.canUndo, false);
  assert.equal(h.canRedo, false);
  assert.equal(h.undo('now'), null);
  assert.equal(h.redo('now'), null);
});

test('undo returns the state recorded before the change, redo the state it replaced', () => {
  const h = new History();
  h.record('a');
  h.record('b');
  assert.deepEqual(h.undo('c'), { state: 'b', meta: null });
  assert.deepEqual(h.undo('b'), { state: 'a', meta: null });
  assert.equal(h.undo('a'), null);
  assert.deepEqual(h.redo('a'), { state: 'b', meta: null });
  assert.deepEqual(h.redo('b'), { state: 'c', meta: null });
  assert.equal(h.redo('c'), null);
});

test('typing in one burst is a single step', () => {
  const h = new History();
  h.record('', { coalesceKey: 'typing', now: 0 });
  h.record('h', { coalesceKey: 'typing', now: 200 });
  h.record('he', { coalesceKey: 'typing', now: 500 });
  assert.deepEqual(h.undo('hel'), { state: '', meta: null });
  assert.equal(h.canUndo, false);
});

test('a pause of 700 ms or a different kind of change starts a new step', () => {
  const h = new History();
  h.record('', { coalesceKey: 'typing', now: 0 });
  h.record('he', { coalesceKey: 'typing', now: 400 });
  h.record('hel', { coalesceKey: 'typing', now: 1100 });
  h.record('hell', { coalesceKey: 'deleting', now: 1200 });
  h.record('hel', { now: 1250 });
  assert.equal(h.undo('x').state, 'hel');
  assert.equal(h.undo('x').state, 'hell');
  assert.equal(h.undo('x').state, 'hel');
  assert.equal(h.undo('x').state, '');
});

test('a burst does not continue across an undo', () => {
  const h = new History();
  h.record('a', { coalesceKey: 'typing', now: 0 });
  h.undo('ab');
  h.record('a', { coalesceKey: 'typing', now: 100 });
  assert.equal(h.canUndo, true);
});

test('recording after an undo discards what could have been redone', () => {
  const h = new History();
  h.record('a');
  h.undo('b');
  assert.equal(h.canRedo, true);
  h.record('a');
  assert.equal(h.canRedo, false);
});

test('meta describes the change and comes back on both undo and redo', () => {
  const h = new History();
  const meta = { kind: 'explode', vid: 'abc1234' };
  h.record('before', { meta });
  assert.deepEqual(h.undo('after'), { state: 'before', meta });
  assert.deepEqual(h.redo('before'), { state: 'after', meta });
});

test('the oldest steps are dropped beyond the limit', () => {
  const h = new History(3);
  for (const s of ['a', 'b', 'c', 'd', 'e']) h.record(s);
  assert.deepEqual([h.undo('f').state, h.undo('e').state, h.undo('d').state], ['e', 'd', 'c']);
  assert.equal(h.undo('c'), null);
});

test('clear forgets everything', () => {
  const h = new History();
  h.record('a');
  h.undo('b');
  h.clear();
  assert.equal(h.canUndo || h.canRedo, false);
});

// A step that was only ever the interface's (the panel's empty row) can be forgotten again
// when nothing came of it, so that it never has to be undone.

test('the latest step can be dropped if it is the one meant', () => {
  const h = new History();
  h.record('a', { meta: { label: 'edit' } });
  h.record('b', { meta: { label: 'row', vid: 'x' } });
  assert.equal(h.dropLast((meta) => meta?.label === 'row' && meta.vid === 'y'), false, 'not another one');
  assert.equal(h.dropLast((meta) => meta?.label === 'row' && meta.vid === 'x'), true);
  assert.deepEqual(h.undo('now'), { state: 'a', meta: { label: 'edit' } });
  assert.equal(h.canUndo, false);
});

test('only the latest step can be dropped', () => {
  const h = new History();
  h.record('a', { meta: { label: 'row', vid: 'x' } });
  h.record('b', { meta: { label: 'edit' } });
  assert.equal(h.dropLast((meta) => meta?.label === 'row'), false);
  assert.equal(h.dropLast(() => true), true);
  assert.equal(h.dropLast(() => true), true);
  assert.equal(h.dropLast(() => true), false, 'nothing left to drop');
});

test('steps that changed nothing can be dropped from anywhere, undone or not', () => {
  const h = new History();
  const row = (meta) => meta?.label === 'row';
  h.record('a', { meta: { label: 'edit' } });
  h.record('b', { meta: { label: 'row' } });
  h.record('c', { meta: { label: 'edit' } });
  h.record('d', { meta: { label: 'row' } });
  assert.deepEqual(h.undo('e'), { state: 'd', meta: { label: 'row' } }); // one of them is now waiting to be redone
  h.dropAll(row);
  assert.equal(h.canRedo, false, 'the one that was undone is gone');
  assert.deepEqual(h.undo('now'), { state: 'c', meta: { label: 'edit' } });
  assert.deepEqual(h.undo('now'), { state: 'a', meta: { label: 'edit' } }, 'and the one between the edits');
  assert.equal(h.canUndo, false);
});

test('grouping is explicit: ungrouped until a keyed change opens a group', async () => {
  const { shouldCoalesce } = await import('../../web/src/doc/history.ts');
  const h = new History();
  assert.deepEqual(h.group, { kind: 'ungrouped' });
  h.record('', { coalesceKey: 'type', now: 100 });
  assert.deepEqual(h.group, { kind: 'open', key: 'type', at: 100 });
  h.record('a', { now: 200 });
  assert.deepEqual(h.group, { kind: 'ungrouped' }, 'a change without a key closes the group');
  assert.equal(shouldCoalesce({ kind: 'ungrouped' }, 'type', 0, 700), false);
  assert.equal(shouldCoalesce({ kind: 'open', key: 'type', at: 0 }, 'type', 699, 700), true);
  assert.equal(shouldCoalesce({ kind: 'open', key: 'type', at: 0 }, 'type', 700, 700), false);
  assert.equal(shouldCoalesce({ kind: 'open', key: 'type', at: 0 }, 'delete', 10, 700), false);
  assert.equal(shouldCoalesce({ kind: 'open', key: 'type', at: 0 }, null, 10, 700), false);
});

test('breakGroup separates edits made within 700 ms of each other', () => {
  const h = new History();
  h.record('', { coalesceKey: 'type', now: 0 });
  h.record('a', { coalesceKey: 'type', now: 100 });
  h.breakGroup();
  assert.deepEqual(h.group, { kind: 'ungrouped' });
  h.record('ab', { coalesceKey: 'type', now: 200 });
  h.record('abc', { coalesceKey: 'type', now: 300 });
  assert.deepEqual(h.undo('abcd'), { state: 'ab', meta: null }, 'the second session is its own step');
  assert.deepEqual(h.undo('ab'), { state: '', meta: null });
  assert.equal(h.canUndo, false);
});

test('undo, redo, dropLast and clear leave the history ungrouped', () => {
  const h = new History();
  const open = () => h.record('x', { coalesceKey: 'type', now: 0 });
  open();
  h.undo('y');
  assert.deepEqual(h.group, { kind: 'ungrouped' });
  // Recording clears what could be redone, so no group is open when a redo comes.
  assert.deepEqual(h.redo('z'), { state: 'y', meta: null });
  assert.deepEqual(h.group, { kind: 'ungrouped' });
  h.record('m', { coalesceKey: 'type', now: 0, meta: { mark: true } });
  h.dropLast((meta) => meta?.mark);
  assert.deepEqual(h.group, { kind: 'ungrouped' });
  open();
  h.clear();
  assert.deepEqual(h.group, { kind: 'ungrouped' });
});
