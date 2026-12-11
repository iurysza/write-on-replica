import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULTS } from '../../web/src/keys/defaults.ts';
import { createKeymap, GLOBAL } from '../../web/src/keys/keymap.ts';
import { buildCatalog } from '../../web/src/keys/catalog.ts';
import { LAB_WALK, LAB_WALK_DEFAULTS } from '../../web/src/keys/lab.ts';
import {
  buildPaletteItems,
  filterPaletteItems,
  matchText,
  recordRecent,
} from '../../web/src/keys/palette.ts';

function makeFixture({ config = null, disabled = new Set(['alternatives.next', 'alternatives.previous', 'use', 'view.fontReset', 'lab.apply', 'lab.walk']), walkEnabled = new Set() } = {}) {
  const map = createKeymap();
  map.addDefaults(GLOBAL, Object.fromEntries(DEFAULTS.map(({ command, keys }) => [command, keys])));
  map.addDefaults(GLOBAL, { 'vim.toggle': [] });
  map.addDefaults('normal', { 'vim.left': ['h'], 'vim.down': ['j'], 'vim.delete': ['d'] });
  map.addDefaults('visual', { 'vim.left': ['h'], 'alternatives.next': ['Tab'] });
  map.addDefaults('insert', { 'vim.normal': ['Escape'] });
  map.addDefaults(LAB_WALK, LAB_WALK_DEFAULTS);
  if (config) map.configure(config, () => true);

  const catalog = buildCatalog({ defaults: DEFAULTS, keymap: map, yields: (c) => c === 'text.tab' || c === 'use' });
  const extra = map.defaultCommands(LAB_WALK).map((command) => ({
    command,
    keys: map.keysIn(LAB_WALK, command),
    group: 'Overflow & Lab',
  }));
  const can = (cmd) => {
    if (cmd in LAB_WALK_DEFAULTS) return walkEnabled.has(cmd);
    return !disabled.has(cmd);
  };
  const items = buildPaletteItems({
    catalog,
    can,
    keyLabel: (cmd) => map.keysFor(cmd, GLOBAL)[0] ?? '',
    extra,
  });
  return { map, catalog, items };
}

test('buildPaletteItems pulls dynamically from buildCatalog, keeps user commands, excludes internals and vim motions', () => {
  const { items } = makeFixture();
  const names = new Set(items.map((i) => i.command));

  for (const expected of [
    'bold', 'italic', 'code', 'heading.1', 'heading.2', 'heading.3', 'codeblock', 'quote', 'list.bullet', 'list.number',
    'ghost', 'undo', 'redo',
    'alternatives', 'ai-alternatives', 'alternatives.next', 'alternatives.previous', 'alternates',
    'stash', 'overflow', 'use', 'lab',
    'read', 'source', 'view.fontLarger', 'view.fontSmaller', 'view.fontReset', 'shortcuts',
    'new', 'open', 'save', 'save-as', 'post',
    'settings', 'vim.toggle', 'close', 'minimize', 'quit',
  ]) {
    assert.ok(names.has(expected), `expected ${expected} in palette`);
  }

  for (const excluded of ['palette', 'text.tab', 'text.tabBack', 'vim.left', 'vim.down', 'vim.delete', 'vim.normal']) {
    assert.ok(!names.has(excluded), `${excluded} must be excluded from palette`);
  }

  // Native commands stay enabled even if JS commands.can() would return false.
  const { items: withFalseCan } = makeFixture({ disabled: new Set(['new', 'settings', 'quit', 'close', 'minimize', 'bold']) });
  for (const cmd of ['new', 'settings', 'quit', 'close', 'minimize']) {
    assert.equal(withFalseCan.find((i) => i.command === cmd)?.enabled, true, `native command ${cmd} stays enabled`);
  }
  assert.equal(withFalseCan.find((i) => i.command === 'bold')?.enabled, false);
});

test('contextual lab.* pass actions are hidden unless enabled', () => {
  const { items: idle } = makeFixture();
  assert.equal(idle.some((i) => i.command.startsWith('lab.')), false, 'lab.* hidden when no pass is active');

  const { items: proposal } = makeFixture({ disabled: new Set(['use']) });
  assert.ok(proposal.some((i) => i.command === 'lab.apply' && i.enabled), 'lab.apply appears when enabled');
  assert.ok(proposal.some((i) => i.command === 'lab.walk' && i.enabled), 'lab.walk appears when enabled');
  assert.equal(proposal.some((i) => i.command === 'lab.ghost'), false, 'walk actions stay hidden during proposal');

  const { items: walking } = makeFixture({
    disabled: new Set(['lab.apply', 'lab.walk']),
    walkEnabled: new Set(['lab.ghost', 'lab.revive', 'lab.next', 'lab.cancel']),
  });
  const ghost = walking.find((i) => i.command === 'lab.ghost');
  assert.ok(ghost && ghost.enabled && ghost.keys === 'g', 'enabled walk-through lab.ghost appears with its key');
  assert.equal(walking.some((i) => i.command === 'lab.fix'), false, 'disabled walk-through lab.fix stays hidden');
});

test('matchText ranks prefix > word-boundary prefix > contiguous substring > fuzzy subsequence and returns highlight indices', () => {
  const prefix = matchText('Save As', 'save');
  const boundary = matchText('Auto Save', 'save');
  const substring = matchText('Unsaved draft', 'save');
  const fuzzy = matchText('Show all versions', 'save');

  assert.ok(prefix && boundary && substring && fuzzy);
  assert.ok(prefix.score > boundary.score, 'prefix outranks word-boundary');
  assert.ok(boundary.score > substring.score, 'word-boundary outranks mid-word substring');
  assert.ok(substring.score > fuzzy.score, 'substring outranks fuzzy subsequence');

  assert.deepEqual(prefix.indices, [0, 1, 2, 3]);
  assert.deepEqual(boundary.indices, [5, 6, 7, 8]);
  assert.deepEqual(substring.indices, [2, 3, 4, 5]);
  // Verify every returned index matches the query characters in order.
  assert.equal(fuzzy.indices.map((i) => 'Show all versions'[i].toLowerCase()).join(''), 'save');
});

test('natural queries find expected top commands and highlight matched characters in label', () => {
  const { items } = makeFixture();
  const top = (q) => filterPaletteItems(items, q)[0];
  const cmds = (q) => filterPaletteItems(items, q).map((i) => i.command);

  assert.equal(top('vim').command, 'vim.toggle');
  assert.equal(top('vim').indices.map((i) => top('vim').label[i].toLowerCase()).join(''), 'vim');

  assert.equal(top('ai').command, 'ai-alternatives');
  assert.equal(top('ghost').command, 'ghost');
  assert.equal(top('read').command, 'read');
  assert.equal(top('cmd+k').command, 'lab');
  assert.equal(top('save').command, 'save');
  assert.equal(top('overflow').command, 'overflow');
  assert.equal(top('settings').command, 'settings');

  // "alts" matches Alternatives via fuzzy subsequence and highlights A, l, t, s.
  const alts = top('alts');
  assert.equal(alts.command, 'alternatives');
  assert.equal(alts.indices.map((i) => alts.label[i].toLowerCase()).join(''), 'alts');

  // "font" matches font size commands via command id (camelCase boundary).
  const fontCmds = cmds('font');
  assert.ok(fontCmds.includes('view.fontLarger') && fontCmds.includes('view.fontSmaller') && fontCmds.includes('view.fontReset'));

  // "md" finds Markdown source view and does NOT falsely match Cmd+B / Cmd+S shortcuts.
  const mdResults = filterPaletteItems(items, 'md');
  const mdSource = mdResults.find((i) => i.command === 'source');
  assert.ok(mdSource, 'md matches Markdown source view');
  assert.equal(mdSource.indices.map((i) => mdSource.label[i].toLowerCase()).join(''), 'md');
  assert.equal(mdResults.some((i) => i.command === 'bold' || i.command === 'save'), false, 'md does not match Cmd+B or Cmd+S');

  // Multi-word query matches across words.
  assert.equal(top('vim toggle').command, 'vim.toggle');
  assert.equal(top('larger text').command, 'view.fontLarger');
});

test('runnable commands appear before disabled ones, and empty query boosts MRU recency', () => {
  const { items } = makeFixture();
  const empty = filterPaletteItems(items, '');

  const firstDisabled = empty.findIndex((i) => !i.enabled);
  assert.ok(firstDisabled > 0, 'some commands are enabled and some disabled');
  assert.ok(empty.slice(0, firstDisabled).every((i) => i.enabled), 'all enabled commands come first');
  assert.ok(empty.slice(firstDisabled).every((i) => !i.enabled), 'all disabled commands are grouped at the bottom');

  // Recency moves executed commands to the top on empty query.
  let recent = [];
  recent = recordRecent(recent, 'settings');
  recent = recordRecent(recent, 'read');
  recent = recordRecent(recent, 'settings');
  assert.deepEqual(recent, ['settings', 'read']);

  const withRecent = filterPaletteItems(items, '', { recent });
  assert.deepEqual(withRecent.slice(0, 2).map((i) => i.command), ['settings', 'read']);

  // Disabled commands stay at the bottom even if previously in recent.
  const withDisabledRecent = filterPaletteItems(items, '', { recent: ['use', 'read'] });
  assert.equal(withDisabledRecent[0].command, 'read');
  assert.ok(withDisabledRecent.findIndex((i) => i.command === 'use') >= firstDisabled);

  // Even during search, runnable matches outrank disabled matches.
  const overflowSearch = filterPaletteItems(items, 'overflow');
  const useIdx = overflowSearch.findIndex((i) => i.command === 'use');
  const overflowIdx = overflowSearch.findIndex((i) => i.command === 'overflow');
  const stashIdx = overflowSearch.findIndex((i) => i.command === 'stash');
  assert.ok(overflowIdx < useIdx && stashIdx < useIdx, 'enabled overflow commands rank above disabled use');
});

test('custom keybinding overrides appear in palette items and are searchable', () => {
  const { items } = makeFixture({
    config: { keys: { bold: ['Cmd+Shift+B'] } },
  });
  const bold = items.find((i) => i.command === 'bold');
  assert.equal(bold.keys, 'Cmd+Shift+B');
  const found = filterPaletteItems(items, 'cmd+shift+b');
  assert.equal(found[0]?.command, 'bold');
});

test('recordRecent deduplicates and caps history length', () => {
  let list = [];
  for (let i = 0; i < 12; i += 1) list = recordRecent(list, `cmd-${i}`, 5);
  assert.deepEqual(list, ['cmd-11', 'cmd-10', 'cmd-9', 'cmd-8', 'cmd-7']);
});
