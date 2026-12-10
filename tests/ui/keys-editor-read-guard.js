// Read-guard & follow-up regression tests for Settings ▸ Shortcuts and keybindings.json:
// 1. Hand-edited reserved keys (Cmd+Q, Cmd+W, Cmd+,, Cmd+M) on other commands in Global or
//    Vim modes are NOT applied: defaults stay in force, the file is NOT rewritten, no blocking
//    dialog appears, and Settings shows the problem plainly on that row.
// 2. Hand-edited empty Quit, Close, Settings or Minimize entries are NOT applied: defaults
//    stay in force, the file is NOT rewritten, no blocking dialog appears, Settings shows the
//    problem plainly on the row, and Reset works on the empty Quit row.
// 3. UTF-8 BOM + CRLF are preserved on writes from Settings.
// 4. Function-key-only commands (including Quit after Ctrl+Q is replaced) show their key in the menu.
// 5. Swift JSONCEditor handles every edge case previously covered by the deleted JS editor tests.
const { ui, keys } = window.writeOn;
ui.set({ read: false });
await document.fonts.ready;

const settings = (params = {}) => t.call('test.settings', params);
const menuKey = async (title, ...path) => (await t.item(...path, title))?.key ?? null;
const rowOf = (state, cmd) => state.keysRows.find((r) => r.command === cmd) ?? null;
const told = async () => (await t.call('test.dialogs')).asked.filter((d) => d.kind === 'tell');
const writeDisk = async (text) => {
  let heard = false;
  const stop = keys.on(() => (heard = true));
  await t.call('test.keys', { text });
  await t.until(() => heard, 2000, 'the page to read keybindings.json');
  stop();
  await t.wait(60);
};

// --- 1. Hand-edited reserved keys & empty required commands on READ --------------------------------

const handBad = `// Hand-edited with reserved keys and empty Quit
{
  "keys": {
    "bold": ["cmd+q", "F6"], // reserved on bold
    "italic": ["Cmd+W"],
    "read": ["Cmd+,"],
    "post": ["Cmd+M"],
    "quit": [], // empty quit
    "close": null,
    "minimize": []
  },
  "modes": {
    "normal": {
      "vim.left": ["Cmd+Q"]
    }
  }
}
`;

const dialogsBefore = (await told()).length;
await writeDisk(handBad);

// File is NOT rewritten, and NO blocking dialog appeared.
t.same((await t.call('test.keys')).text, handBad, 'file is NOT rewritten on read-guard rejection');
t.equal((await told()).length, dialogsBefore, 'no blocking dialog for read-guard rejections');

// Defaults stay in force in the page and menu bar.
t.equal(keys.label('bold'), 'Ctrl+B', 'bold keeps default in page');
t.equal(keys.label('italic'), 'Ctrl+I', 'italic keeps default in page');
t.equal(keys.label('read'), 'Ctrl+Shift+R', 'read keeps default in page');
t.equal(keys.label('post'), 'Ctrl+Shift+P', 'post keeps default in page');
t.equal(keys.label('quit'), 'Cmd+Q', 'quit keeps Cmd+Q default in page');
t.equal(keys.label('close'), 'Cmd+W', 'close keeps Cmd+W default in page');
t.equal(keys.label('minimize'), 'Cmd+M', 'minimize keeps Cmd+M default in page');
t.equal(await menuKey('Quit Write On', 'Write On'), '⌘Q', 'Quit menu keeps ⌘Q');
t.equal(await menuKey('Close', 'File'), '⌘W', 'Close menu keeps ⌘W');
t.equal(await menuKey('Settings…', 'Write On'), '⌘,', 'Settings menu keeps ⌘,');
t.equal(await menuKey('Minimize', 'Window'), '⌘M', 'Minimize menu keeps ⌘M');
t.equal(await menuKey('Bold', 'Format'), '⌘B', 'Bold menu keeps ⌘B');

// Settings shows the problem plainly on each offending row without clipping (light, dark, smallest).
let shown = await settings({ section: 'shortcuts', keysScope: 'global', dark: false, picture: 'keys-read-guard-light' });
t.equal(shown.clipped, [], 'no clipped text with row problems in light mode');
const darkShot = await settings({ section: 'shortcuts', keysScope: 'global', dark: true, picture: 'keys-read-guard-dark' });
t.equal(darkShot.clipped, [], 'no clipped text with row problems in dark mode');
const smallShot = await settings({ section: 'shortcuts', keysScope: 'global', dark: false, size: [680, 400] });
t.equal(smallShot.clipped, [], 'no clipped text with row problems at 680x400');

for (const [cmd, word] of [
  ['bold', 'Cmd+Q'],
  ['italic', 'Cmd+W'],
  ['read', 'Cmd+,'],
  ['post', 'Cmd+M'],
  ['quit', 'must keep a shortcut'],
  ['close', 'must keep a shortcut'],
  ['minimize', 'must keep a shortcut'],
]) {
  const row = rowOf(shown, cmd);
  t.assert(row?.problemVisible === true && (row?.problem ?? '').includes(word), `${cmd} shows plain row problem (${row?.problem})`);
  t.equal(row?.canReset, true, `${cmd} row enables Reset to repair the ignored entry`);
}
t.equal(rowOf(shown, 'quit')?.keys, ['Cmd+Q'], 'Settings shows default Cmd+Q on quit row');
t.equal(rowOf(shown, 'bold')?.keys, ['Ctrl+B', 'Cmd+B'], 'Settings shows default keys on bold row');
t.equal(shown.keysCanResetAll, true, 'Reset All enabled when ignored hand edits exist');

// Normal mode row also shows the read-guard problem and keeps default 'h'.
const normalShown = await settings({ keysScope: 'normal' });
t.equal(rowOf(normalShown, 'vim.left')?.keys, ['h'], 'vim.left keeps default h');
t.assert(
  rowOf(normalShown, 'vim.left')?.problemVisible === true &&
    (rowOf(normalShown, 'vim.left')?.problem ?? '').includes('Cmd+Q'),
  `vim.left shows Cmd+Q row problem (${rowOf(normalShown, 'vim.left')?.problem})`,
);

// --- 2. Reset works on the empty Quit row (and recording Cmd+Q repairs it too) ---------------------

shown = await settings({ keysScope: 'global', keysReset: 'quit' });
t.equal(rowOf(shown, 'quit')?.problem, null, 'Reset on empty Quit clears the row problem');
t.equal(rowOf(shown, 'quit')?.problemVisible, false, 'problem caption hidden after Reset');
t.equal(rowOf(shown, 'quit')?.canReset, false, 'Reset disabled once quit is clean');
t.equal(rowOf(shown, 'quit')?.keys, ['Cmd+Q'], 'quit keeps Cmd+Q');
{
  const disk = (await t.call('test.keys')).text;
  t.assert(!disk.includes('"quit":'), 'Reset removed "quit": [] from keybindings.json');
  t.assert(disk.includes('"bold": ["cmd+q", "F6"]'), 'other hand edits stayed intact');
}
t.assert((rowOf(shown, 'bold')?.problem ?? '').includes('Cmd+Q'), 'bold row still shows its problem');

// Recording Cmd+Q on a hand-edited empty Quit row also repairs the file.
await writeDisk('{\n  "keys": {\n    "quit": []\n  }\n}\n');
shown = await settings({ keysScope: 'global' });
t.assert(rowOf(shown, 'quit')?.problemVisible === true, 'empty quit problem shown before repair');
await settings({ keysStartRecord: 'quit' });
shown = await settings({ keysPress: { key: 'q', meta: true } });
t.equal(rowOf(shown, 'quit')?.problem, null, 'recording Cmd+Q on empty Quit repairs and clears problem');
t.assert(!(await t.call('test.keys')).text.includes('"quit":'), 'empty quit entry removed from file');

// Silent disk edit while Settings stays open: syncFromDisk enforces the exact same read guard.
const silentBad = '{\n  "keys": {\n    "bold": ["Cmd+Q"],\n    "quit": []\n  }\n}\n';
await t.call('test.keys', { text: silentBad, silent: true });
await settings({ keysStartRecord: 'italic' });
shown = await settings({ keysPress: { key: 'i', meta: true, shift: true } });
t.equal(rowOf(shown, 'bold')?.keys, ['Ctrl+B', 'Cmd+B'], 'syncFromDisk keeps bold default');
t.assert((rowOf(shown, 'bold')?.problem ?? '').includes('Cmd+Q'), 'syncFromDisk flags bold row problem');
t.equal(rowOf(shown, 'quit')?.keys, ['Cmd+Q'], 'syncFromDisk keeps quit default');
t.assert((rowOf(shown, 'quit')?.problem ?? '').includes('must keep a shortcut'), 'syncFromDisk flags quit row problem');
t.equal(await menuKey('Quit Write On', 'Write On'), '⌘Q', 'syncFromDisk keeps Quit menu ⌘Q');
t.equal((await told()).length, dialogsBefore, 'still no blocking dialog after silent read-guard sync');

// --- 3. UTF-8 BOM + CRLF preserved across writes ---------------------------------------------------

const bomCrlf = '\ufeff{\r\n  "keys": {\r\n    "italic": ["F6"]\r\n  }\r\n}\r\n';
await writeDisk(bomCrlf);
await settings({ keysScope: 'global', keysStartRecord: 'bold' });
await settings({ keysPress: { key: 'F7' } });
let afterBom = (await t.call('test.keys')).text;
t.equal(afterBom.charCodeAt(0), 0xfeff, 'BOM preserved after global set');
t.assert(!/(?<!\r)\n/.test(afterBom), 'CRLF preserved after global set');
t.equal((await t.call('test.keys')).problems, [], 'BOM file parsed with zero problems');

await settings({ keysScope: 'normal', keysStartRecord: 'vim.left' });
await settings({ keysPress: { key: 'F8' } });
afterBom = (await t.call('test.keys')).text;
t.equal(afterBom.charCodeAt(0), 0xfeff, 'BOM preserved after mode set');
t.assert(!/(?<!\r)\n/.test(afterBom), 'CRLF preserved after mode set');

await settings({ keysScope: 'global', keysReset: 'bold' });
afterBom = (await t.call('test.keys')).text;
t.equal(afterBom.charCodeAt(0), 0xfeff, 'BOM preserved after remove/reset');

// --- 4. Function-key-only commands show their key in the menu bar ----------------------------------

await writeDisk('{\n  "keys": {\n    "quit": ["Ctrl+Q", "F9"],\n    "read": ["F5"]\n  }\n}\n');
t.equal(await menuKey('Read Mode', 'View'), 'F5', 'menu shows F5 for function-key-only Read Mode');
t.equal(await menuKey('Quit Write On', 'Write On'), '⌃Q', 'menu shows ⌃Q while Quit has Ctrl+Q and F9');

// Taking Ctrl+Q from Quit through Replace leaves Quit with F9 and shows F9 in the menu.
await settings({ keysScope: 'global', keysStartRecord: 'bold' });
shown = await settings({ keysPress: { key: 'q', ctrl: true } });
t.equal(shown.keysHasConflict, true, 'Ctrl+Q conflicts with Quit when Quit also has F9');
shown = await settings({ keysConflictReplace: true });
t.equal(rowOf(shown, 'quit')?.keys, ['F9'], 'Quit keeps F9 after Ctrl+Q is replaced');
t.equal(rowOf(shown, 'bold')?.keys, ['Ctrl+Q'], 'Bold takes Ctrl+Q');
await t.until(async () => (await menuKey('Quit Write On', 'Write On')) === 'F9', 1500, 'Quit menu shows F9');
t.equal(await menuKey('Bold', 'Format'), '⌃Q', 'Bold menu shows ⌃Q');

// --- 5. Swift JSONCEditor cases (covering every case from the removed JS editor tests) -------------

{
  const ed = async (p) => t.call('test.keysEdit', p);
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
  const s1 = (await ed({ op: 'set', text: hand, mode: 'global', command: 'bold', keys: ['Cmd+Shift+B'] })).text;
  for (const snippet of [
    '// Top comment',
    '"extra": { "kept": true }, // unknown top-level entry',
    '// about bold',
    '"bold": ["Cmd+Shift+B"], // inline bold note',
    '"read": "F5", /* block note */',
    '"unknown.cmd": ["Ctrl+Y"], // future command',
  ]) {
    t.assert(s1.includes(snippet), `set keeps ${snippet}`);
  }

  const s2 = (await ed({ op: 'set', text: s1, mode: 'normal', command: 'vim.left', keys: ['a'] })).text;
  t.assert(s2.includes('"vim.wordForward": ["f"], // no trailing comma'), 'insert adds comma before inline comment');
  t.assert(s2.includes('"vim.left": ["a"]'), 'insert adds mode entry');
  t.assert(s2.includes('"custom": { "foo": ["x"] }, // custom mode'), 'custom mode preserved');

  const s3 = (await ed({ op: 'remove', text: s2, mode: 'global', command: 'bold' })).text;
  t.assert(s3.includes('// inline bold note') && !/"bold":/.test(s3), 'remove drops bold and keeps inline comment');

  const s4 = (await ed({ op: 'resetAll', text: s3, knownByMode: { global: ['bold', 'read', 'italic'], normal: ['vim.wordForward', 'vim.left'] } })).text;
  t.assert(s4.includes('// Top comment') && s4.includes('"unknown.cmd": ["Ctrl+Y"]') && s4.includes('"custom": { "foo": ["x"] }'), 'resetAll keeps comments and unknown entries');
  t.assert(!/"read":/.test(s4) && !/"vim\.left":/.test(s4), 'resetAll removes known entries');

  // Compact one-line file, comment-like string, duplicate entry, multi-line array, same-line close.
  const compact = (await ed({ op: 'set', text: '{ "keys": { "bold": ["Cmd+B"] } }', mode: 'global', command: 'italic', keys: ['Cmd+Shift+I'] })).text;
  t.assert(compact.includes('"bold": ["Cmd+B"], "italic": ["Cmd+Shift+I"]'), `compact file edited cleanly: ${compact}`);

  const commentStr = (await ed({ op: 'set', text: '{ "keys": { "weird//key": ["Ctrl+/"] } }', mode: 'global', command: 'bold', keys: ['Ctrl+\\'] })).text;
  t.assert(commentStr.includes('"weird//key": ["Ctrl+/"]') && commentStr.includes('"bold": ["Ctrl+\\\\"]'), 'comment-like string preserved');

  const dup = (await ed({ op: 'set', text: '{\n  "keys": {\n    "bold": ["F5"],\n    "bold": ["F6"]\n  }\n}\n', mode: 'global', command: 'bold', keys: ['F7'] })).text;
  t.equal((dup.match(/"bold":/g) || []).length, 1, 'duplicate entry collapsed to one');
  t.assert(dup.includes('"bold": ["F7"]'), 'duplicate entry updated to F7');

  const multiline = (await ed({ op: 'set', text: '{\n  "keys": {\n    "bold": [\n      "Ctrl+B",\n      "Cmd+B"\n    ]\n  }\n}\n', mode: 'global', command: 'bold', keys: ['F8'] })).text;
  t.assert(multiline.includes('"bold": ["F8"]'), 'multi-line value replaced cleanly');

  const sameLine = (await ed({ op: 'set', text: '{\n  "keys": {\n    "bold": ["Cmd+B"] }\n}\n', mode: 'global', command: 'read', keys: ['F5'] })).text;
  t.assert(sameLine.includes('"bold": ["Cmd+B"],') && sameLine.includes('"read": ["F5"]'), 'same-line closing brace handled');

  // Damaged and non-object files are refused across set, remove, resetAll.
  for (const bad of ['{ "keys": ', '/* unterminated', '[]', '{ "keys": [] }']) {
    t.assert(Boolean((await ed({ op: 'set', text: bad, mode: 'global', command: 'bold', keys: ['F5'] })).error), `set refuses ${bad}`);
    if (bad !== '{ "keys": [] }') {
      t.assert(Boolean((await ed({ op: 'remove', text: bad, mode: 'global', command: 'bold' })).error), `remove refuses ${bad}`);
      t.assert(Boolean((await ed({ op: 'resetAll', text: bad, knownByMode: { global: ['bold'] } })).error), `resetAll refuses ${bad}`);
    }
  }

  // Empty mode pruned unless it holds a comment.
  const pruned = (await ed({ op: 'remove', text: '{\n  "modes": {\n    "normal": {\n      "vim.left": ["a"]\n    }\n  }\n}\n', mode: 'normal', command: 'vim.left' })).text;
  t.assert(!pruned.includes('"normal"') && !pruned.includes('"modes"'), 'comment-free empty mode pruned');

  const keptComment = (await ed({ op: 'remove', text: '{\n  "modes": {\n    "normal": {\n      // keep this mode comment\n      "vim.left": ["a"]\n    }\n  }\n}\n', mode: 'normal', command: 'vim.left' })).text;
  t.assert(keptComment.includes('// keep this mode comment') && keptComment.includes('"normal"'), 'commented empty mode kept');

  // Starting from null, empty, comments-only, or BOM-only.
  for (const start of [null, '', '// just a note\n', '\ufeff']) {
    const created = (await ed({ op: 'set', text: start, mode: 'global', command: 'bold', keys: ['F5'] })).text;
    t.assert(created.includes('"bold": ["F5"]'), `set works from ${JSON.stringify(start)}`);
    if (start === '\ufeff') t.equal(created.charCodeAt(0), 0xfeff, 'BOM-only file keeps BOM');
  }
}

// Clean up.
await writeDisk(null);
t.equal((await settings()).shown, false, 'all without a window on the screen');
