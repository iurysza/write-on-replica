import { test } from 'node:test';
import assert from 'node:assert/strict';
import { flatten, median, summarize, markdown } from '../perf/summary.mjs';

test('flatten names every number by where it was, with the size of the piece', () => {
  const flat = flatten('typing', [
    JSON.stringify({ words: 'welcome', blocks: 9, frame: { n: 120, median: 1.9, p95: 3 }, handlers: 0.2 }),
    'a remark',
    JSON.stringify({ words: 5000, frame: { n: 120, median: 2.2, p95: 4 } }),
  ]);
  assert.deepEqual(flat, {
    'typing.welcome.blocks': 9,
    'typing.welcome.frame.median': 1.9,
    'typing.welcome.frame.p95': 3,
    'typing.welcome.handlers': 0.2,
    'typing.5000.frame.median': 2.2,
    'typing.5000.frame.p95': 4,
  });
});

test('flatten takes rows without a size, and nested ones', () => {
  assert.deepEqual(flatten('launch', [JSON.stringify({ readyMs: 300, memoryMB: { app: 20, total: 200 } })]), {
    'launch.readyMs': 300,
    'launch.memoryMB.app': 20,
    'launch.memoryMB.total': 200,
  });
});

test('median is the middle, or the mean of the middle two', () => {
  assert.equal(median([5, 1, 3]), 3);
  assert.equal(median([4, 1, 3, 2]), 2.5);
  assert.equal(median([7]), 7);
});

test('summarize gives median, least and most across the runs', () => {
  const summary = summarize([{ a: 3, b: 10 }, { a: 1, b: 30 }, { a: 2 }]);
  assert.deepEqual(summary.a, { median: 2, min: 1, max: 3, runs: [3, 1, 2] });
  assert.deepEqual(summary.b, { median: 20, min: 10, max: 30, runs: [10, 30] });
});

test('markdown shows the headline numbers and what the run was', () => {
  const page = markdown(summarize([{ 'typing.5000.frame.median': 2.2, 'typing.5000.blocks': 130, 'launch.readyMs': 300, 'scroll.20000.wheel.p95': 9 }]), { runs: 1 });
  assert.match(page, /- runs: 1/);
  assert.match(page, /\| `typing\.5000\.frame\.median` \| 2\.2 \| 2\.2 \| 2\.2 \| ms \|/);
  assert.match(page, /\| `launch\.readyMs` \| 300 /);
  assert.match(page, /\| `scroll\.20000\.wheel\.p95` \| 9 /);
  assert.doesNotMatch(page, /typing\.5000\.blocks/);
});

test('markdown gives the gaps between frames in ms, and the long ones as a count', () => {
  const page = markdown(summarize([{ 'scroll.50000.frames.median': 6, 'scroll.50000.frames.max': 11, 'scroll.50000.frames.over25ms': 1 }]));
  assert.match(page, /\| `scroll\.50000\.frames\.median` \| 6 \| 6 \| 6 \| ms \|/);
  assert.match(page, /\| `scroll\.50000\.frames\.max` \| 11 \| 11 \| 11 \| ms \|/);
  assert.match(page, /\| `scroll\.50000\.frames\.over25ms` \| 1 \| 1 \| 1 \|  \|/);
});
