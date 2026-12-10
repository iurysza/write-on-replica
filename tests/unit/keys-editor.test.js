import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULTS } from '../../web/src/keys/defaults.js';
import { createKeymap, GLOBAL } from '../../web/src/keys/keymap.js';
import { buildCatalog } from '../../web/src/keys/catalog.js';

test('builds grouped catalog dynamically from DEFAULTS and keymap, including future commands', () => {
  const dynamicDefaults = [
    ...DEFAULTS,
    { command: 'text.extra', keys: ['Ctrl+T'], label: 'Extra text action' },
    { command: 'brandNew', keys: ['F9'], label: 'Brand new command' },
  ];
  const map = createKeymap();
  map.addDefaults(GLOBAL, Object.fromEntries(dynamicDefaults.map(({ command, keys }) => [command, keys])));
  map.addDefaults(GLOBAL, { 'vim.toggle': [] });
  map.addDefaults('normal', { 'vim.left': ['h'], 'vim.top': ['g g'] });
  map.addDefaults('visual', { 'vim.left': ['h'], 'alternatives.next': ['Tab'] });
  map.configure({ keys: { bold: ['Cmd+Shift+B'] }, modes: { normal: { 'vim.left': ['q'] } } });

  const catalog = buildCatalog({ defaults: dynamicDefaults, keymap: map, yields: (c) => c === 'text.tab' });

  const bold = catalog.find((e) => e.mode === GLOBAL && e.command === 'bold');
  assert.deepEqual(bold.keys, ['Cmd+Shift+B']);
  assert.deepEqual(bold.defaults, ['Ctrl+B', 'Cmd+B']);
  assert.equal(bold.custom, true);
  assert.equal(bold.group, 'Writing');

  const tab = catalog.find((e) => e.mode === GLOBAL && e.command === 'text.tab');
  assert.ok(tab, 'text.tab from defaults.js included automatically');
  assert.equal(tab.group, 'Writing');
  assert.equal(tab.yields, true);

  const labApply = catalog.find((e) => e.mode === GLOBAL && e.command === 'lab.apply');
  assert.ok(labApply, 'lab.apply from defaults.js included automatically');
  assert.equal(labApply.group, 'Overflow & Lab');

  const extra = catalog.find((e) => e.mode === GLOBAL && e.command === 'text.extra');
  assert.equal(extra.group, 'Writing');

  const brandNew = catalog.find((e) => e.mode === GLOBAL && e.command === 'brandNew');
  assert.equal(brandNew.group, 'Other');

  const vimToggle = catalog.find((e) => e.mode === GLOBAL && e.command === 'vim.toggle');
  assert.equal(vimToggle.label, 'Toggle Vim mode');

  const vimLeft = catalog.find((e) => e.mode === 'normal' && e.command === 'vim.left');
  assert.deepEqual(vimLeft.keys, ['q']);
  assert.deepEqual(vimLeft.defaults, ['h']);
  assert.equal(vimLeft.custom, true);
  assert.equal(vimLeft.group, 'Motions');

  const visualAlt = catalog.find((e) => e.mode === 'visual' && e.command === 'alternatives.next');
  assert.equal(visualAlt.group, 'Alternatives');
  assert.deepEqual(visualAlt.keys, ['Tab']);
});

test('keeps per-mode keys separate from global keys in keysIn and defaultsFor', () => {
  const map = createKeymap();
  map.addDefaults(GLOBAL, { 'alternatives.next': ['Ctrl+N'], bold: ['Ctrl+B'] });
  map.addDefaults('visual', { 'alternatives.next': ['Tab'] });
  map.configure({ keys: { bold: ['F5'] } });

  assert.deepEqual(map.keysIn(GLOBAL, 'alternatives.next'), ['Ctrl+N']);
  assert.deepEqual(map.keysIn('visual', 'alternatives.next'), ['Tab']);
  assert.deepEqual(map.keysIn('visual', 'bold'), []);
  assert.equal(map.isOverridden(GLOBAL, 'bold'), true);
  assert.equal(map.isOverridden(GLOBAL, 'alternatives.next'), false);
});
