import { test } from 'node:test';
import assert from 'node:assert/strict';
import { USUAL, SIZES, uiSizeFrom, cssScaleOf, scaleOf } from '../../web/src/uisize.js';

test('usual is the default UI size and leaves the stylesheet property untouched', () => {
  assert.equal(USUAL, 'usual');
  assert.equal(cssScaleOf(USUAL), null);
  assert.equal(scaleOf(USUAL), 1);
  const usual = SIZES.find((s) => s.id === USUAL);
  assert.ok(usual, 'SIZES includes usual');
  assert.equal(usual.label, 'Default');
});

test('UI sizes run strictly increasing from small to default to large', () => {
  assert.deepEqual(
    SIZES.map((s) => s.id),
    ['small', 'usual', 'large'],
  );
  const scales = SIZES.map((s) => s.scale);
  for (let i = 1; i < scales.length; i += 1) {
    assert.ok(scales[i] > scales[i - 1], `strictly increasing: ${scales.join(', ')}`);
  }
  assert.ok(Number(cssScaleOf('small')) < 1);
  assert.ok(Number(cssScaleOf('large')) > 1);
});

test('uiSizeFrom accepts known ids (plus "default" alias) and falls back to usual', () => {
  for (const entry of SIZES) assert.equal(uiSizeFrom(entry.id), entry.id);
  assert.equal(uiSizeFrom('default'), USUAL);
  for (const odd of [undefined, null, '', 'xl', '14', ' large ', 14, 1, true, false, {}]) {
    assert.equal(uiSizeFrom(odd), USUAL, `odd value ${JSON.stringify(odd)} -> usual`);
  }
});
