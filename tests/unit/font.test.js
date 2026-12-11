import { test } from 'node:test';
import assert from 'node:assert/strict';
import { USUAL, FONTS, nameFrom, familyOf, stackOf } from '../../web/src/font.ts';

test('the usual font is the one the app comes with, and heads the short list', () => {
  assert.equal(USUAL, 'IBM Plex Mono');
  assert.equal(FONTS[0].name, USUAL);
  assert.equal(new Set(FONTS.map((font) => font.name)).size, FONTS.length);
  for (const kind of ['mono', 'serif', 'sans']) assert.ok(FONTS.some((font) => font.kind === kind), `a ${kind} font is offered`);
});

test('a name is text of a sensible length, and anything else is the usual font', () => {
  assert.equal(nameFrom('Charter'), 'Charter');
  assert.equal(nameFrom('  Iowan Old Style \n'), 'Iowan Old Style');
  for (const odd of [undefined, null, 12, true, {}, '', '   ', 'a\u0000b', 'two\nlines', 'x'.repeat(101)]) assert.equal(nameFrom(odd), USUAL);
  assert.equal(nameFrom('x'.repeat(100)), 'x'.repeat(100));
});

test('a stylesheet asks for a font by its name in quotes, or by the general name macOS has for it', () => {
  assert.equal(familyOf('Charter'), '"Charter"');
  assert.equal(familyOf('SF Mono'), 'ui-monospace');
  assert.equal(familyOf('New York'), 'ui-serif');
  assert.equal(familyOf('SF Pro'), 'system-ui');
  // A name cannot end the quotes it is in, or say anything more to the stylesheet.
  assert.equal(familyOf('Odd"; color: red'), '"Odd\\"; color: red"');
  assert.equal(familyOf('Back\\slash'), '"Back\\\\slash"');
  assert.equal(familyOf(7), '"IBM Plex Mono"');
});

test('the usual font stands behind every other, and says nothing for itself', () => {
  assert.equal(stackOf(USUAL), null);
  assert.equal(stackOf(undefined), null);
  assert.equal(stackOf('Georgia'), '"Georgia", "IBM Plex Mono", ui-monospace, Menlo, monospace');
  assert.equal(stackOf('New York'), 'ui-serif, "IBM Plex Mono", ui-monospace, Menlo, monospace');
  for (const font of FONTS.slice(1)) assert.ok(stackOf(font.name).endsWith('"IBM Plex Mono", ui-monospace, Menlo, monospace'));
});
