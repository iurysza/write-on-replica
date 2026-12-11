import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import {
  USUAL, USUAL_LIGHT, REQUIRED, DERIVED, NAMES, PROPERTIES, STRENGTH, READABLE, LEAST_GROUND,
  rgbOf, hexOf, mix, contrast, themeFrom, propertiesOf, groundAt, readings, modeFrom, idFrom, strengthFrom,
} from '../../web/src/theme.ts';

const folder = new URL('../../web/themes/', import.meta.url);
const files = readdirSync(folder).filter((name) => name.endsWith('.json')).sort();
const raw = (id) => JSON.parse(readFileSync(new URL(`${id}.json`, folder), 'utf8'));
const themes = files.map((file) => {
  const id = file.replace(/\.json$/, '');
  let why = '';
  const theme = themeFrom(raw(id), id, (said) => (why = said));
  assert.ok(theme, `${file} is a theme (${why})`);
  return theme;
});
const css = (name) => readFileSync(new URL(`../../web/styles/${name}`, import.meta.url), 'utf8');

test('a color is #rrggbb or #rgb, and nothing else', () => {
  assert.deepEqual(rgbOf('#050a1c'), [5, 10, 28]);
  assert.deepEqual(rgbOf(' #FFF '), [255, 255, 255]);
  for (const odd of [undefined, null, 7, '', 'red', '#12', '#1234567', 'rgb(1,2,3)', '#gggggg', '050a1c']) assert.equal(rgbOf(odd), null);
  assert.equal(hexOf([5, 10, 28]), '#050a1c');
  assert.equal(hexOf([300, -4, 27.6]), '#ff001c');
  assert.deepEqual(mix([0, 0, 0], [255, 255, 255], 0.5), [127.5, 127.5, 127.5]);
  assert.equal(Math.round(contrast([0, 0, 0], [255, 255, 255])), 21);
  assert.equal(contrast([9, 9, 9], [9, 9, 9]), 1);
});

test('the app comes with ten to twelve themes, three of them light at least, each naming where its colors are from', () => {
  assert.ok(themes.length >= 10 && themes.length <= 12, `${themes.length} themes`);
  assert.ok(themes.filter((theme) => theme.kind === 'light').length >= 3);
  assert.ok(themes.filter((theme) => theme.kind === 'dark').length >= 3);
  assert.equal(new Set(themes.map((theme) => theme.name)).size, themes.length, 'no two have the same name');
  for (const theme of themes) {
    assert.equal(idFrom(theme.id, ''), theme.id, `${theme.id} is a name the settings can keep`);
    assert.ok(theme.source.length > 10, `${theme.id} says where its colors are from`);
    // Only what a licence lets be shipped: these are the ones looked up, theme by theme.
    assert.equal(theme.license, 'MIT', `${theme.id} names its licence`);
    assert.deepEqual(Object.keys(theme.colors).sort(), [...NAMES].sort(), `${theme.id} has every color`);
  }
  assert.equal(themes.find((theme) => theme.id === USUAL).kind, 'dark');
  assert.equal(themes.find((theme) => theme.id === USUAL_LIGHT).kind, 'light');
});

test('a file that is not a theme is not taken for one, and says why', () => {
  const good = raw('nord');
  const why = (holding) => {
    let said = null;
    assert.equal(themeFrom(holding, 'x', (reason) => (said = reason)), null);
    return said;
  };
  assert.match(why(null), /not a set/);
  assert.match(why([]), /not a set/);
  assert.match(why({ ...good, name: ' ' }), /no name/);
  assert.match(why({ ...good, kind: 'dusk' }), /kind/);
  assert.match(why({ ...good, colors: { ...good.colors, bg: 'navy' } }), /bg is not a color/);
  assert.match(why({ ...good, colors: { ...good.colors, glow: '#ffffff' } }), /none of: glow/);
  for (const name of REQUIRED) {
    const colors = { ...good.colors };
    delete colors[name];
    assert.match(why({ ...good, colors }), new RegExp(`does not give ${name}`));
  }
});

test('a theme need give six colors only: the rest are worked out from those, and the ones it does give are kept', () => {
  const six = Object.fromEntries(REQUIRED.map((name) => [name, raw('nord').colors[name]]));
  const theme = themeFrom({ name: 'Six', kind: 'dark', colors: six }, 'six');
  assert.deepEqual(Object.keys(theme.colors).sort(), [...NAMES].sort());
  for (const [name, [from, amount]] of Object.entries(DERIVED)) {
    assert.deepEqual(theme.colors[name], mix(theme.colors.bg, theme.colors[from], amount).map(Math.round), name);
  }
  assert.deepEqual(themeFrom({ name: 'Six', kind: 'dark', colors: { ...six, panel: '#010203' } }, 'six').colors.panel, [1, 2, 3]);
  assert.deepEqual(readings(theme).filter((reading) => reading.ratio < reading.least), [], 'and such a theme reads well');
});

test('the theme the app comes in is the colors of base.css, to the letter', () => {
  const sheet = css('base.css');
  const told = propertiesOf(themes.find((theme) => theme.id === USUAL));
  assert.deepEqual(Object.keys(told), PROPERTIES);
  for (const [name, value] of Object.entries(told)) {
    const found = new RegExp(`\\n  ${name}: ([^;]+);`).exec(sheet);
    assert.ok(found, `base.css has ${name}`);
    assert.equal(found[1].toLowerCase(), value.toLowerCase(), name);
  }
  // And how the lines and washes are thinned, which the readings below go by.
  const thinned = {
    selection: /--selection: rgba\(var\(--accent-rgb\), ([\d.]+)\)/, wordLine: /--word-line: rgba\(var\(--accent-rgb\), ([\d.]+)\)/,
    sentenceLine: /--sentence-line: rgba\(var\(--sentence-rgb\), ([\d.]+)\)/, hover: /--hover: rgba\(var\(--hover-rgb\), ([\d.]+)\)/,
    labWash: /--lab-wash: rgba\(var\(--lab-rgb\), ([\d.]+)\)/, blockCaret: /--block-caret: rgba\(var\(--accent-rgb\), ([\d.]+)\)/,
    row: /--row-lit: rgba\(var\(--text-rgb\), ([\d.]+)\)/,
  };
  for (const [name, pattern] of Object.entries(thinned)) assert.equal(Number(pattern.exec(sheet)?.[1]), STRENGTH[name], name);
  assert.equal(Number(/\[data-ghost\] \{\s*opacity: ([\d.]+)/.exec(css('editor.css'))[1]), STRENGTH.ghost);
  assert.equal(Number(/\[data-trim\] \{\s*opacity: ([\d.]+)/.exec(css('lab.css'))[1]), STRENGTH.trim);
});

test('no stylesheet but base.css names a color: a theme reaches everything', () => {
  for (const name of readdirSync(new URL('../../web/styles/', import.meta.url)).filter((file) => file.endsWith('.css') && file !== 'base.css')) {
    const found = css(name).replace(/\/\*[\s\S]*?\*\//g, '').match(/#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(/g) ?? [];
    assert.deepEqual(found, [], `${name} takes its colors from base.css`);
  }
});

test('in every theme the text, the marks, the selection, ghosted text and the Lab’s colors can be read', () => {
  for (const theme of themes) {
    for (const { what, ratio, least } of readings(theme)) {
      assert.ok(ratio >= least, `${theme.name}: ${what} stands out ${ratio.toFixed(2)}, and ${least} is the least`);
    }
  }
});

test('a translucent window keeps the text readable at every strength, whatever is behind it', () => {
  for (const theme of themes) {
    const { bg, text } = theme.colors;
    assert.equal(groundAt(theme, 0), 1, `${theme.name}: at no strength the ground is solid`);
    let before = 1;
    for (let strength = 0; strength <= 100; strength += 1) {
      const ground = groundAt(theme, strength);
      assert.ok(ground <= before && ground >= LEAST_GROUND, `${theme.name}: thinner as the strength goes up, and never gone (${strength})`);
      before = ground;
      // Whatever is behind, blurred or not, is no lighter than white and no darker than black.
      for (const behind of [[255, 255, 255], [0, 0, 0], [128, 128, 128], [255, 0, 0], [0, 90, 255]]) {
        const seen = contrast(text, mix(behind, bg, ground));
        assert.ok(seen >= READABLE - 0.01, `${theme.name} at ${strength} over ${hexOf(behind)}: the text stands out ${seen.toFixed(2)}`);
      }
    }
    assert.ok(groundAt(theme, 100) < 0.97, `${theme.name}: at full strength something shows through`);
  }
  const usual = themes.find((theme) => theme.id === USUAL);
  assert.equal(groundAt(usual, 400), groundAt(usual, 100));
  assert.equal(groundAt(usual, -3), 1);
  assert.equal(groundAt(usual, NaN), 1);
});

test('what is kept is read the same way by the page and the shell', () => {
  assert.deepEqual(['light', 'dark', 'system', 'dusk', undefined, 3].map(modeFrom), ['light', 'dark', 'system', 'dark', 'dark', 'dark']);
  assert.equal(idFrom('nord', USUAL), 'nord');
  for (const odd of [undefined, null, 4, '', 'Nord', '../nord', 'a b', '-nord', 'nord.json', 'x'.repeat(65)]) assert.equal(idFrom(odd, USUAL), USUAL);
  assert.deepEqual([0, 100, 49.6, -5, 250, undefined, '40', NaN, true].map(strengthFrom), [0, 100, 50, 0, 100, 50, 50, 50, 50]);
});
