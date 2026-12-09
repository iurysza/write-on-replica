import { test } from 'node:test';
import assert from 'node:assert/strict';
import { USUAL, SMALLEST, LARGEST, sizeFrom, larger, smaller, scaleOf, lineOf } from '../../web/src/textsize.js';

test('the usual size is the one the app comes with', () => {
  assert.equal(USUAL, 20);
  assert.equal(lineOf(USUAL), 36);
  assert.equal(scaleOf(USUAL), 1);
});

test('a size is a whole step within the limits, and anything else is the usual', () => {
  assert.equal(sizeFrom(22), 22);
  assert.equal(sizeFrom(21.2), 22);
  // A half goes up, below the usual size as above it (AppSettings.textSize(from:) does the same).
  assert.deepEqual([21, 19, 20.9, 13, 11, 41].map(sizeFrom), [22, 20, 20, 14, 12, 40]);
  assert.equal(sizeFrom(4), SMALLEST);
  assert.equal(sizeFrom(400), LARGEST);
  for (const odd of [undefined, null, '24', NaN, Infinity, true, {}]) assert.equal(sizeFrom(odd), USUAL);
});

test('larger and smaller go a step at a time and stop at the ends', () => {
  assert.equal(larger(20), 22);
  assert.equal(smaller(20), 18);
  assert.equal(smaller(larger(20)), 20);
  assert.equal(larger(LARGEST), LARGEST);
  assert.equal(smaller(SMALLEST), SMALLEST);
  let size = SMALLEST;
  const seen = [size];
  while (larger(size) !== size) seen.push((size = larger(size)));
  assert.equal(seen.at(-1), LARGEST);
  assert.ok(seen.includes(USUAL), 'the usual size is one of the steps');
});

test('lines are whole pixels apart and keep their proportion', () => {
  for (let size = SMALLEST; size <= LARGEST; size += 2) {
    assert.equal(lineOf(size), Math.round(lineOf(size)));
    assert.ok(Math.abs(lineOf(size) / size - 1.8) < 0.05, `${size}px on ${lineOf(size)}px`);
  }
});
