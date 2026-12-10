import test from 'node:test';
import assert from 'node:assert/strict';
import { sweepPlan, scanStrengthFrom, scanSpeedFrom, scanStyleFrom, scissorBand, revealDuration, revealDelay, SCAN_STRENGTHS, SCAN_STRENGTH_SCALE, SCAN_SPEEDS, SCAN_STYLES } from '../../web/src/fx/scan-shader.js';

test('single paragraph scope uses calm minimum duration (slower vertical Y speed)', () => {
  const plan = sweepPlan([{ top: 100, bottom: 208 }], 100);
  assert.equal(plan.duration, 1250);
  assert.equal(plan.totalHeight, 108);
  assert.deepEqual(plan.frames, [
    { offset: 0, transform: 'translateY(0px)' },
    { offset: 1, transform: 'translateY(108px)' },
  ]);
  // Vertical speed for a 3-line paragraph (~86 px/s) is much calmer than the 260 px/s full-doc rate.
  assert.ok(plan.totalHeight / (plan.duration / 1000) < 120);
});

test('multi-block scopes weight keyframe offsets proportionally to block height', () => {
  const plan = sweepPlan(
    [
      { top: 100, bottom: 136 }, // 36px (1 line)
      { top: 172, bottom: 316 }, // 144px (4 lines)
      { top: 352, bottom: 532 }, // 180px (5 lines)
    ],
    100,
  );
  // total = 360px -> ~1385ms at 260 px/s
  assert.equal(plan.totalHeight, 360);
  assert.equal(plan.duration, Math.round((360 / 260) * 1000));
  assert.equal(plan.frames[0].offset, 0);
  assert.equal(plan.frames[1].offset, 36 / 360);
  assert.equal(plan.frames[2].offset, 36 / 360);
  assert.equal(plan.frames[3].offset, 180 / 360);
  assert.equal(plan.frames[4].offset, 180 / 360);
  assert.equal(plan.frames[5].offset, 1);
});

test('very tall documents cap sweep duration at 4500ms', () => {
  const plan = sweepPlan([{ top: 0, bottom: 2500 }], 0);
  assert.equal(plan.duration, 4500);
});

test('empty box list returns null', () => {
  assert.equal(sweepPlan([], 0), null);
});

test('scanStrengthFrom normalizes known presets and falls back to usual', () => {
  assert.deepEqual(SCAN_STRENGTHS, ['subtle', 'usual', 'vivid']);
  for (const level of SCAN_STRENGTHS) {
    assert.equal(scanStrengthFrom(level), level);
  }
  assert.equal(scanStrengthFrom(undefined), 'usual');
  assert.equal(scanStrengthFrom('extreme'), 'usual');
  assert.ok(SCAN_STRENGTH_SCALE.subtle < SCAN_STRENGTH_SCALE.usual);
  assert.ok(SCAN_STRENGTH_SCALE.usual < SCAN_STRENGTH_SCALE.vivid);
});

test('scanSpeedFrom normalizes speed presets and scales sweep duration', () => {
  assert.deepEqual(SCAN_SPEEDS, ['slow', 'usual', 'fast']);
  for (const speed of SCAN_SPEEDS) {
    assert.equal(scanSpeedFrom(speed), speed);
  }
  assert.equal(scanSpeedFrom(undefined), 'usual');
  assert.equal(scanSpeedFrom('turbo'), 'usual');
  const slow = sweepPlan([{ top: 0, bottom: 520 }], 0, 'slow');
  const usual = sweepPlan([{ top: 0, bottom: 520 }], 0, 'usual');
  const fast = sweepPlan([{ top: 0, bottom: 520 }], 0, 'fast');
  assert.ok(slow.duration > usual.duration);
  assert.ok(usual.duration > fast.duration);
});

test('scanStyleFrom normalizes shader style presets and migrates aurora to liquid', () => {
  assert.deepEqual(SCAN_STYLES, ['beam', 'liquid', 'prism']);
  for (const style of SCAN_STYLES) {
    assert.equal(scanStyleFrom(style), style);
  }
  assert.equal(scanStyleFrom('aurora'), 'liquid');
  assert.equal(scanStyleFrom(undefined), 'beam');
  assert.equal(scanStyleFrom('laser'), 'beam');
});

test('scissorBand clips WebGL rendering to a bottom-up strip around the beam', () => {
  const band = scissorBand(300, 42, 976, 1);
  // beamFromBottom = 976 - 300 = 676; halfDev = 42 + 2 = 44 -> [632, 720]
  assert.deepEqual(band, { y: 632, height: 88 });
  // Clamps cleanly at top and bottom edges of the canvas
  assert.deepEqual(scissorBand(10, 42, 500, 2), { y: 894, height: 106 });
  assert.deepEqual(scissorBand(-200, 42, 500, 1), { y: 500, height: 0 });
});

test('revealDuration and revealDelay synchronize per-word reveals with beam position', () => {
  assert.equal(revealDuration(108), 900); // single paragraph floor
  assert.equal(revealDuration(540), 1500); // 360 px/s
  assert.equal(revealDuration(2000), 1750); // ceiling
  assert.equal(revealDelay(100, 100, 500, 500), 0);
  assert.equal(revealDelay(300, 100, 500, 500), 250);
  assert.equal(revealDelay(500, 100, 500, 500), 500);
  // Clamps outside [top, bottom]
  assert.equal(revealDelay(50, 100, 500, 500), 0);
  assert.equal(revealDelay(700, 100, 500, 500), 500);
});
