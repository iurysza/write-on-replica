import { test } from 'node:test';
import assert from 'node:assert/strict';
import { USUAL, WIDTHS, widthFrom, cssWidthOf } from '../../web/src/textwidth.js';

test('the usual width is the default and leaves the stylesheet property untouched', () => {
  assert.equal(USUAL, 'usual');
  assert.equal(cssWidthOf(USUAL), null);
  const usual = WIDTHS.find((w) => w.id === USUAL);
  assert.ok(usual, 'WIDTHS includes usual');
  assert.equal(usual.px, 780);
  assert.match(usual.label, /default/i);
});

test('widths run from narrow up to wide and full', () => {
  const px = WIDTHS.filter((w) => w.px !== null).map((w) => w.px);
  for (let i = 1; i < px.length; i++) assert.ok(px[i] > px[i - 1], `strictly increasing: ${px.join(', ')}`);
  assert.equal(WIDTHS[0].id, 'narrow');
  assert.equal(WIDTHS.at(-1).id, 'full');
  assert.equal(cssWidthOf('full'), '100%');
  assert.equal(cssWidthOf('narrow'), '600px');
  assert.equal(cssWidthOf('wide'), '920px');
  assert.equal(cssWidthOf('wider'), '1120px');
});

test('widthFrom accepts known ids and falls back to usual for anything else', () => {
  for (const entry of WIDTHS) assert.equal(widthFrom(entry.id), entry.id);
  for (const odd of [undefined, null, '', '780', 'huge', ' wide ', 780, 920, true, false, {}]) {
    assert.equal(widthFrom(odd), USUAL, `odd value ${JSON.stringify(odd)} -> usual`);
  }
});
