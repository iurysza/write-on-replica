import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULTS } from '../../web/src/keys/defaults.js';
import { createKeymap, GLOBAL } from '../../web/src/keys/keymap.js';
import { readConfig, template } from '../../web/src/keys/config.js';
import {
  buildCatalog,
  findConflicts,
  parseJsonc,
  removeBinding,
  reservedReason,
  resetAllBindings,
  setBinding,
} from '../../web/src/keys/edit.js';

// --- JSONC parsing & surgical writing ------------------------------------------------------

test('creates valid keybindings.json from scratch, empty text, or comments-only text', () => {
  const fromNull = setBinding(null, GLOBAL, 'bold', ['Cmd+Shift+B']);
  assert.deepEqual(readConfig(fromNull), { config: { keys: { bold: ['Cmd+Shift+B'] } }, problems: [] });

  const fromEmpty = setBinding('  \n', 'normal', 'vim.left', ['a']);
  assert.deepEqual(readConfig(fromEmpty), { config: { modes: { normal: { 'vim.left': ['a'] } } }, problems: [] });

  const fromComments = setBinding('// my personal notes\n// keep this\n', GLOBAL, 'read', ['F5']);
  assert.ok(fromComments.includes('// my personal notes\n// keep this\n'), 'leading comments preserved');
  assert.deepEqual(readConfig(fromComments), { config: { keys: { read: ['F5'] } }, problems: [] });
});

test('preserves every comment in the starter template when adding, updating and removing keys', () => {
  const start = template(DEFAULTS);
  const step1 = setBinding(start, GLOBAL, 'bold', ['Cmd+Shift+B']);
  assert.ok(step1.includes('// Write On: your own keys.'), 'header kept');
  assert.ok(step1.includes('// "bold":'), 'commented-out default kept');
  assert.deepEqual(readConfig(step1), { config: { keys: { bold: ['Cmd+Shift+B'] } }, problems: [] });

  const step2 = setBinding(step1, GLOBAL, 'post', []);
  assert.deepEqual(readConfig(step2), { config: { keys: { bold: ['Cmd+Shift+B'], post: [] } }, problems: [] });

  const step3 = removeBinding(step2, GLOBAL, 'bold');
  assert.ok(step3.includes('// "bold":'), 'template comments still kept');
  assert.deepEqual(readConfig(step3), { config: { keys: { post: [] } }, problems: [] });

  const step4 = removeBinding(step3, GLOBAL, 'post');
  assert.deepEqual(readConfig(step4), { config: { keys: {} }, problems: [] });
  assert.equal(step4, start, 'round-trip back to template restores exact text');
});

test('preserves inline comments, block comments, trailing commas, and unknown entries', () => {
  const hand = `// Top comment
{
  "extra": { "kept": true }, // unknown top-level entry
  "keys": {
    // about bold
    "bold": ["Cmd+B"], // inline bold note
    "read": "F5", /* block note */
    "unknown.cmd": ["Ctrl+Y"], // future command
  },
  "modes": {
    "custom": { "foo": ["x"] }, // custom mode
    "normal": {
      "vim.wordForward": ["f"] // no trailing comma
    }
  }
}
`;

  // Update existing entry: keeps inline comment and block comment
  const s1 = setBinding(hand, GLOBAL, 'bold', ['Cmd+Shift+B']);
  assert.ok(s1.includes('// Top comment'));
  assert.ok(s1.includes('"extra": { "kept": true }, // unknown top-level entry'));
  assert.ok(s1.includes('// about bold'));
  assert.ok(s1.includes('"bold": ["Cmd+Shift+B"], // inline bold note'));
  assert.ok(s1.includes('"read": "F5", /* block note */'));
  assert.ok(s1.includes('"unknown.cmd": ["Ctrl+Y"], // future command'));
  assert.deepEqual(readConfig(s1).problems, []);
  assert.deepEqual(readConfig(s1).config.keys.bold, ['Cmd+Shift+B']);

  // Insert into normal mode where last entry has an inline comment and no trailing comma
  const s2 = setBinding(s1, 'normal', 'vim.left', ['a']);
  assert.ok(s2.includes('"vim.wordForward": ["f"], // no trailing comma'));
  assert.deepEqual(readConfig(s2).problems, []);
  assert.deepEqual(readConfig(s2).config.modes.normal, { 'vim.wordForward': ['f'], 'vim.left': ['a'] });
  assert.deepEqual(readConfig(s2).config.modes.custom, { foo: ['x'] });

  // Remove entry with inline comment: keeps the comment line
  const s3 = removeBinding(s2, GLOBAL, 'bold');
  assert.ok(s3.includes('// inline bold note'), 'inline comment on removed entry is kept');
  assert.ok(s3.includes('"unknown.cmd": ["Ctrl+Y"], // future command'), 'unknown command kept');
  assert.equal('bold' in readConfig(s3).config.keys, false);
  assert.deepEqual(readConfig(s3).problems, []);

  // Reset all known commands: preserves comments, unknown top-level, unknown command, and custom mode
  const known = new Map([
    [GLOBAL, new Set(['bold', 'read', 'italic'])],
    ['normal', new Set(['vim.wordForward', 'vim.left'])],
  ]);
  const s4 = resetAllBindings(s3, known);
  assert.ok(s4.includes('// Top comment'));
  assert.ok(s4.includes('"extra": { "kept": true }, // unknown top-level entry'));
  assert.ok(s4.includes('"unknown.cmd": ["Ctrl+Y"], // future command'));
  assert.ok(s4.includes('"custom": { "foo": ["x"] }, // custom mode'));
  assert.ok(s4.includes('// no trailing comma'));
  const parsed = readConfig(s4);
  assert.deepEqual(parsed.problems, []);
  assert.deepEqual(parsed.config.keys, { 'unknown.cmd': ['Ctrl+Y'] });
  assert.deepEqual(parsed.config.modes.custom, { foo: ['x'] });
});

test('handles compact single-line objects, strings with comment-like text, escaped chars, and duplicates', () => {
  const compact = '{ "keys": { "bold": ["Cmd+B"] } }';
  const added = setBinding(compact, GLOBAL, 'italic', ['Cmd+Shift+I']);
  assert.deepEqual(readConfig(added), { config: { keys: { bold: ['Cmd+B'], italic: ['Cmd+Shift+I'] } }, problems: [] });

  const special = setBinding('{ "keys": { "weird//key": ["Ctrl+/"] } }', GLOBAL, 'bold', ['Ctrl+\\']);
  assert.deepEqual(readConfig(special), { config: { keys: { 'weird//key': ['Ctrl+/'], bold: ['Ctrl+\\'] } }, problems: [] });

  const dup = '{\n  "keys": {\n    "bold": ["F5"],\n    "bold": ["F6"]\n  }\n}\n';
  const deduped = setBinding(dup, GLOBAL, 'bold', ['F7']);
  assert.equal((deduped.match(/"bold"/g) ?? []).length, 1);
  assert.deepEqual(readConfig(deduped), { config: { keys: { bold: ['F7'] } }, problems: [] });

  const multilineVal = '{\n  "keys": {\n    "bold": [\n      "Ctrl+B",\n      "Cmd+B"\n    ]\n  }\n}\n';
  const replaced = setBinding(multilineVal, GLOBAL, 'bold', ['F8']);
  assert.deepEqual(readConfig(replaced), { config: { keys: { bold: ['F8'] } }, problems: [] });

  const sameLineClose = '{\n  "keys": {\n    "bold": ["Cmd+B"] }\n}\n';
  const addedClose = setBinding(sameLineClose, GLOBAL, 'read', ['F5']);
  assert.deepEqual(readConfig(addedClose), { config: { keys: { bold: ['Cmd+B'], read: ['F5'] } }, problems: [] });
});

test('refuses to edit invalid JSON or non-object structures without clobbering', () => {
  assert.throws(() => parseJsonc('{ "keys": '), /unexpected end/);
  assert.throws(() => parseJsonc('/* unterminated'), /unterminated block comment/);
  assert.throws(() => setBinding('{ "keys": ', GLOBAL, 'bold', ['F5']));
  assert.throws(() => setBinding('[]', GLOBAL, 'bold', ['F5']), /must be a JSON object/);
  assert.throws(() => setBinding('{ "keys": [] }', GLOBAL, 'bold', ['F5']), /must be an object/);
  assert.throws(() => removeBinding('{ "keys": ', GLOBAL, 'bold'));
  assert.throws(() => resetAllBindings('{ "keys": ', { global: ['bold'] }));
});

test('prunes empty mode objects only when they contain no comments', () => {
  const plain = '{\n  "modes": {\n    "normal": {\n      "vim.left": ["a"]\n    }\n  }\n}\n';
  const cleaned = removeBinding(plain, 'normal', 'vim.left');
  assert.deepEqual(readConfig(cleaned), { config: {}, problems: [] });

  const commented = '{\n  "modes": {\n    "normal": {\n      // keep this mode comment\n      "vim.left": ["a"]\n    }\n  }\n}\n';
  const kept = removeBinding(commented, 'normal', 'vim.left');
  assert.ok(kept.includes('// keep this mode comment'));
  assert.deepEqual(readConfig(kept), { config: { modes: { normal: {} } }, problems: [] });
});

// --- Reserved keys -------------------------------------------------------------------------

test('refuses macOS system keys, fixed menu keys, and plain typing keys in typing modes', () => {
  // Fixed menu keys
  for (const key of ['Cmd+C', 'Cmd+V', 'Cmd+X', 'Cmd+A', 'Cmd+H', 'Cmd+Alt+H', 'Cmd+;', 'Cmd+Shift+;', 'Ctrl+Cmd+F']) {
    assert.ok(reservedReason(key, GLOBAL), `${key} refused in global`);
    assert.ok(reservedReason(key, 'normal'), `${key} refused in normal too`);
  }
  // macOS system keys
  for (const key of ['Cmd+Tab', 'Cmd+Shift+Tab', 'Cmd+Space', 'Cmd+`', 'Cmd+Alt+Escape', 'Ctrl+Cmd+Q', 'Cmd+Shift+/', 'Cmd+Shift+4']) {
    assert.ok(reservedReason(key, GLOBAL), `${key} refused by macOS`);
  }
  // Customizable native menu keys ARE allowed
  for (const key of ['Cmd+N', 'Cmd+W', 'Cmd+M', 'Cmd+,', 'Cmd+Q', 'Cmd+S', 'Cmd+Shift+S', 'Cmd+B', 'Ctrl+Shift+R', 'F5']) {
    assert.equal(reservedReason(key, GLOBAL), null, `${key} is allowed`);
  }
  // Plain typing keys refused in global & insert, allowed in normal & visual
  for (const key of ['a', 'G', 'Space', 'Return', 'Backspace', 'Up']) {
    assert.ok(reservedReason(key, GLOBAL), `${key} refused in global`);
    assert.ok(reservedReason(key, 'insert'), `${key} refused in insert`);
    assert.equal(reservedReason(key, 'normal'), null, `${key} allowed in normal`);
    assert.equal(reservedReason(key, 'visual'), null, `${key} allowed in visual`);
  }
  // Tab / Shift+Tab allowed in global only for yielding commands
  assert.ok(reservedReason('Tab', GLOBAL, { yields: false }));
  assert.equal(reservedReason('Tab', GLOBAL, { yields: true }), null);
  assert.equal(reservedReason('Shift+Tab', GLOBAL, { yields: true }), null);
});

// --- Conflicts -----------------------------------------------------------------------------

test('detects exact and sequence conflicts within the same mode, not across modes', () => {
  const catalog = [
    { mode: GLOBAL, command: 'read', label: 'Read mode', keys: ['Ctrl+Shift+R'] },
    { mode: GLOBAL, command: 'bold', label: 'Bold', keys: ['Ctrl+B', 'Cmd+B'] },
    { mode: GLOBAL, command: 'lab', label: 'The Lab', keys: [] },
    { mode: 'normal', command: 'vim.top', label: 'Top of document', keys: ['g g'] },
    { mode: 'normal', command: 'vim.left', label: 'Move left', keys: ['h'] },
    { mode: 'normal', command: 'vim.redo', label: 'Redo', keys: ['Ctrl+R'] },
    { mode: 'visual', command: 'vim.left', label: 'Move left', keys: ['h'] },
  ];

  // Exact conflict
  assert.deepEqual(findConflicts('Ctrl+Shift+R', GLOBAL, 'lab', catalog), [
    { command: 'read', label: 'Read mode', key: 'Ctrl+Shift+R' },
  ]);
  // No self-conflict
  assert.deepEqual(findConflicts('Ctrl+B', GLOBAL, 'bold', catalog), []);
  // Multi-key conflict on one of bold's keys
  assert.deepEqual(findConflicts('Cmd+B', GLOBAL, 'lab', catalog), [
    { command: 'bold', label: 'Bold', key: 'Cmd+B' },
  ]);
  // Prefix conflict with multi-key sequence in normal mode
  assert.deepEqual(findConflicts('g', 'normal', 'vim.left', catalog), [
    { command: 'vim.top', label: 'Top of document', key: 'g g' },
  ]);
  // Cross-mode does not conflict
  assert.deepEqual(findConflicts('Ctrl+R', GLOBAL, 'lab', catalog), []);
  assert.deepEqual(findConflicts('h', 'normal', 'vim.left', catalog), []);
});

// --- Runtime catalog from defaults.js + keymap ---------------------------------------------

test('builds grouped catalog dynamically from DEFAULTS and keymap, including future commands', () => {
  const dynamicDefaults = [
    ...DEFAULTS,
    { command: 'text.tab', keys: ['Tab'], label: 'Indent line' },
    { command: 'brandNew', keys: ['Cmd+K'], label: 'Brand new command' },
  ];
  const map = createKeymap();
  map.addDefaults(GLOBAL, Object.fromEntries(dynamicDefaults.map(({ command, keys }) => [command, keys])));
  map.addDefaults(GLOBAL, { 'vim.toggle': [] });
  map.addDefaults('normal', { 'vim.left': ['h'], 'vim.top': ['g g'] });
  map.configure({ keys: { bold: ['Cmd+Shift+B'] }, modes: { normal: { 'vim.left': ['a'] } } });

  const catalog = buildCatalog({ defaults: dynamicDefaults, keymap: map, yields: (c) => c === 'alternatives.next' });
  const bold = catalog.find((e) => e.mode === GLOBAL && e.command === 'bold');
  assert.deepEqual(bold.keys, ['Cmd+Shift+B']);
  assert.deepEqual(bold.defaults, ['Ctrl+B', 'Cmd+B']);
  assert.equal(bold.custom, true);
  assert.equal(bold.group, 'Writing');

  const tab = catalog.find((e) => e.mode === GLOBAL && e.command === 'text.tab');
  assert.ok(tab, 'dynamic text.* command included automatically');
  assert.equal(tab.group, 'Writing');

  const brandNew = catalog.find((e) => e.mode === GLOBAL && e.command === 'brandNew');
  assert.ok(brandNew, 'unknown dynamic command included automatically');
  assert.equal(brandNew.group, 'Other');

  const vimToggle = catalog.find((e) => e.mode === GLOBAL && e.command === 'vim.toggle');
  assert.equal(vimToggle.label, 'Toggle Vim mode');

  const vimLeft = catalog.find((e) => e.mode === 'normal' && e.command === 'vim.left');
  assert.deepEqual(vimLeft.keys, ['a']);
  assert.deepEqual(vimLeft.defaults, ['h']);
  assert.equal(vimLeft.custom, true);
  assert.equal(vimLeft.group, 'Motions');

  const altNext = catalog.find((e) => e.mode === GLOBAL && e.command === 'alternatives.next');
  assert.equal(altNext.yields, true);
});
