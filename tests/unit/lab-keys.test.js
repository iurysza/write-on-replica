import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  LAB_WALK,
  LAB_WALK_DEFAULTS,
  openLabMenu,
  moveLabRow,
  moveLabLevel,
  hoverLabRow,
  classifyLabMenuKey,
  formatKeyBadge,
} from '../../web/src/keys/lab.js';
import { parseKeys } from '../../web/src/keys/chord.js';

test('Lab menu starts on the guide row and remembers the pending trim level', () => {
  assert.deepEqual(openLabMenu(), { zone: 'row', index: 0, pendingLevel: 0 });
  assert.deepEqual(openLabMenu(2), { zone: 'row', index: 0, pendingLevel: 2 });
});

test('moving rows wraps at the top and bottom, and returns from the levels strip', () => {
  let state = openLabMenu(0);
  state = moveLabRow(state, 1, 7);
  assert.deepEqual(state, { zone: 'row', index: 1, pendingLevel: 0 });
  state = moveLabRow(state, -1, 7);
  assert.deepEqual(state, { zone: 'row', index: 0, pendingLevel: 0 });
  state = moveLabRow(state, -1, 7);
  assert.deepEqual(state, { zone: 'row', index: 6, pendingLevel: 0 }, 'ArrowUp/Ctrl+K wraps from guide to last idea');
  state = moveLabRow(state, 1, 7);
  assert.deepEqual(state, { zone: 'row', index: 0, pendingLevel: 0 }, 'ArrowDown/Ctrl+J wraps from last idea to guide');

  // From levels zone: Up lands on the bottom idea right above the strip; Down wraps to top.
  const onLevel = moveLabLevel(state, 1, 5);
  assert.equal(onLevel.zone, 'level');
  assert.deepEqual(moveLabRow(onLevel, -1, 7), { zone: 'row', index: 6, pendingLevel: 0 });
  assert.deepEqual(moveLabRow(onLevel, 1, 7), { zone: 'row', index: 0, pendingLevel: 0 });
});

test('Tab and Shift+Tab move along the trim levels from the pending level and wrap', () => {
  // With Original (0) pending, first Tab lands on Slight trim (1), first Shift+Tab wraps to Cut in half (4).
  let state = openLabMenu(0);
  state = moveLabLevel(state, 1, 5);
  assert.deepEqual(state, { zone: 'level', index: 1, pendingLevel: 0 });
  state = moveLabLevel(state, 1, 5);
  assert.equal(state.index, 2);
  state = moveLabLevel(state, 1, 5);
  assert.equal(state.index, 3);
  state = moveLabLevel(state, 1, 5);
  assert.equal(state.index, 4);
  state = moveLabLevel(state, 1, 5);
  assert.equal(state.index, 0, 'Tab wraps from Cut in half back to Original');
  state = moveLabLevel(state, -1, 5);
  assert.equal(state.index, 4, 'Shift+Tab wraps from Original to Cut in half');

  // When Tighten more (2) is pending, Tab steps to Even sharper (3) and Shift+Tab steps to Slight trim (1).
  const active = openLabMenu(2);
  assert.equal(moveLabLevel(active, 1, 5).index, 3);
  assert.equal(moveLabLevel(active, -1, 5).index, 1);
});

test('pointer hover on a row shares the single lit row with keys', () => {
  let state = moveLabLevel(openLabMenu(0), 2, 5);
  assert.equal(state.zone, 'level');
  state = hoverLabRow(state, 4);
  assert.deepEqual(state, { zone: 'row', index: 4, pendingLevel: 0 });
  state = moveLabRow(state, 1, 7);
  assert.equal(state.index, 5, 'subsequent key navigation continues from the hovered row');
});

test('classifyLabMenuKey routes menu nav, toggle key, native pass-through and blocks editor keys', () => {
  const opts = { labKeys: ['Cmd+K'], passKeys: ['Cmd+Q', 'Cmd+W'] };
  assert.deepEqual(classifyLabMenuKey('Escape', opts), { action: 'close' });
  assert.deepEqual(classifyLabMenuKey('Cmd+K', opts), { action: 'close' });
  assert.deepEqual(classifyLabMenuKey('Down', opts), { action: 'row', delta: 1 });
  assert.deepEqual(classifyLabMenuKey('Ctrl+J', opts), { action: 'row', delta: 1 });
  assert.deepEqual(classifyLabMenuKey('Up', opts), { action: 'row', delta: -1 });
  assert.deepEqual(classifyLabMenuKey('Ctrl+K', opts), { action: 'row', delta: -1 });
  assert.deepEqual(classifyLabMenuKey('Tab', opts), { action: 'level', delta: 1 });
  assert.deepEqual(classifyLabMenuKey('Shift+Tab', opts), { action: 'level', delta: -1 });
  assert.deepEqual(classifyLabMenuKey('Return', opts), { action: 'run' });
  assert.deepEqual(classifyLabMenuKey('Cmd+Q', opts), { action: 'pass' });
  assert.deepEqual(classifyLabMenuKey('j', opts), { action: 'block' });
  assert.deepEqual(classifyLabMenuKey('Space', opts), { action: 'block' });
  assert.deepEqual(classifyLabMenuKey('Ctrl+D', opts), { action: 'block' });
  assert.deepEqual(classifyLabMenuKey(null, opts), { action: 'pass' });

  // Rebound lab key closes the menu too.
  assert.deepEqual(classifyLabMenuKey('Ctrl+L', { labKeys: ['Ctrl+L'], passKeys: [] }), { action: 'close' });
  // Menu navigation still wins if someone binds lab to Ctrl+K.
  assert.deepEqual(classifyLabMenuKey('Ctrl+K', { labKeys: ['Ctrl+K'], passKeys: [] }), { action: 'row', delta: -1 });
  // Left/Right toggle scope only when an eligible selection is present.
  assert.deepEqual(classifyLabMenuKey('Left', opts), { action: 'block' });
  assert.deepEqual(classifyLabMenuKey('Right', opts), { action: 'block' });
  assert.deepEqual(classifyLabMenuKey('Left', { ...opts, canToggleScope: true }), { action: 'scope', scope: 'selection' });
  assert.deepEqual(classifyLabMenuKey('Right', { ...opts, canToggleScope: true }), { action: 'scope', scope: 'document' });
});

test('formatKeyBadge formats chords into compact Mac badges', () => {
  assert.equal(formatKeyBadge('Cmd+Return'), '⌘↵');
  assert.equal(formatKeyBadge('Cmd+Shift+Return'), '⇧⌘↵');
  assert.equal(formatKeyBadge('Ctrl+Alt+Shift+Cmd+K'), '⌃⌥⇧⌘K');
  assert.equal(formatKeyBadge('Ctrl+W'), '⌃W');
  assert.equal(formatKeyBadge('Escape'), 'Esc');
  assert.equal(formatKeyBadge('Shift+Tab'), '⇧⇥');
  assert.equal(formatKeyBadge('g'), 'g');
  assert.equal(formatKeyBadge('g g'), 'g g');
  assert.equal(formatKeyBadge('Cmd++'), '⌘+');
  assert.equal(formatKeyBadge(''), '');
  assert.equal(formatKeyBadge(null), '');
});

test('every lab-walk default key parses cleanly and is unique', () => {
  assert.equal(LAB_WALK, 'lab-walk');
  const seen = new Set();
  for (const [command, keys] of Object.entries(LAB_WALK_DEFAULTS)) {
    for (const key of keys) {
      assert.equal(parseKeys(key), key, `${command}: ${key} is canonical`);
      assert.equal(seen.has(key), false, `${key} is unique in lab-walk`);
      seen.add(key);
    }
  }
});
