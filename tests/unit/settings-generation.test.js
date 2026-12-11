import { test } from 'node:test';
import assert from 'node:assert/strict';
import { acceptSettingsGeneration, withoutGeneration } from '../../web/src/doc/settings-generation.ts';

test('a newer generation is taken', () => {
  assert.deepEqual(acceptSettingsGeneration(-Infinity, 0), { accept: true, current: 0 });
  assert.deepEqual(acceptSettingsGeneration(3, 4), { accept: true, current: 4 });
});

test('an older generation, out of order, is dropped', () => {
  assert.deepEqual(acceptSettingsGeneration(5, 4), { accept: false, current: 5 });
});

test('the same generation is taken (several broadcasts of one change, or a look with no change)', () => {
  assert.deepEqual(acceptSettingsGeneration(5, 5), { accept: true, current: 5 });
});

test('a broadcast with no generation (legacy) is taken and changes nothing', () => {
  assert.deepEqual(acceptSettingsGeneration(5, undefined), { accept: true, current: 5 });
  assert.deepEqual(acceptSettingsGeneration(5, 'x'), { accept: true, current: 5 });
});

test('the generation never reaches the page state', () => {
  assert.deepEqual(withoutGeneration({ _generation: 3, vim: true }), { vim: true });
  assert.deepEqual(withoutGeneration({ read: false }), { read: false });
  assert.equal(withoutGeneration(null), null);
});
