// Settings ▸ Shortcuts Keys editor: grouped runtime catalog from defaults.js, recording,
// conflicts (cancel & replace), refusing macOS/menu/plain keys, clearing, resetting one and
// all, per-mode Vim bindings, full keyboard operation, hand edits showing up with comments
// and unknown entries preserved, live update across two open windows, and JS/Swift parity.
// Leaves customized keybindings.json in state for keys-editor-relaunch.js.
const { editor, ui, keys } = window.writeOn;
const { DEFAULTS } = await import('./dist/modules/keys/defaults.js');
const { readConfig } = await import('./dist/modules/keys/config.js');
ui.set({ read: false });
await document.fonts.ready;

const settings = (params = {}) => t.call('test.settings', params);
const menuKey = async (title, ...path) => (await t.item(...path, title))?.key ?? null;
const rowOf = (state, cmd) => state.keysRows.find((r) => r.command === cmd) ?? null;
const html = () => editor.getState().html;
const fresh = async () => {
  editor.setState({ html: '<p>One plain word here.</p>', groups: {}, overflow: '' });
  await t.settle();
  editor.focus();
  editor.select({ block: 0, offset: 6 });
  await t.settle();
};
const writeDisk = async (text) => {
  let heard = false;
  const stop = keys.on(() => (heard = true));
  await t.call('test.keys', { text });
  await t.until(() => heard, 2000, 'the page to read keybindings.json');
  stop();
  await t.wait(60);
};

// --- 1. Runtime catalog, grouping, and light/dark/smallest screenshots -----------------------------

let shown = await settings({ section: 'shortcuts', dark: false, picture: 'keys-editor-light' });
t.equal(shown.section, 'shortcuts', 'Shortcuts section shows');
t.equal(shown.keysScope, 'global', 'Settings exposes Global app shortcuts');
t.equal(shown.keysHasModeTabs, false, 'Vim mode tabs are not exposed in Settings');
t.equal(shown.clipped, [], 'no clipped text in light mode');

// Every command in defaults.js appears at runtime (never a hardcoded copy), while Vim motion keys do not.
const listedCommands = new Set(shown.keysRows.map((r) => r.command));
for (const entry of DEFAULTS) {
  t.assert(listedCommands.has(entry.command), `runtime catalog includes ${entry.command}`);
}
t.assert(listedCommands.has('vim.toggle'), 'runtime catalog includes vim.toggle');
t.assert(!listedCommands.has('vim.left') && !listedCommands.has('vim.normal') && !listedCommands.has('vim.visualExit'), 'Vim mode bindings are not editable in Settings');
const groups = [...new Set(shown.keysRows.map((r) => r.group))];
t.assert(groups.length >= 5, `commands are grouped (${groups.join(', ')})`);
t.equal(rowOf(shown, 'bold')?.keys, ['Ctrl+B', 'Cmd+B'], 'bold starts with its defaults');
t.equal(rowOf(shown, 'bold')?.custom, false, 'not marked custom at baseline');
t.equal(shown.keysCanResetAll, false, 'Reset All disabled when nothing is customized');

const darkShot = await settings({ section: 'shortcuts', dark: true, picture: 'keys-editor-dark' });
t.equal(darkShot.clipped, [], 'no clipped text in dark mode');
const smallShot = await settings({ section: 'shortcuts', dark: false, size: [680, 400], picture: 'keys-editor-smallest' });
t.equal(smallShot.clipped, [], 'no clipped text at smallest size (680x400)');

// --- 2. Record a new key: writes keybindings.json, updates menu & page at once ---------------------

shown = await settings({ section: 'shortcuts', keysStartRecord: 'bold', picture: 'keys-editor-recording' });
t.equal(shown.keysRecording, 'bold', 'bold row is recording');
t.equal(rowOf(shown, 'bold')?.display, 'Press a key…', 'pill prompts to press a key');

shown = await settings({ keysPress: { key: 'b', meta: true, shift: true } });
t.equal(shown.keysRecording, null, 'recording stops after key press');
t.equal(shown.keysNotice, '', 'no error notice');
t.equal(rowOf(shown, 'bold')?.keys, ['Cmd+Shift+B'], 'Settings shows the new key');
t.equal(rowOf(shown, 'bold')?.custom, true, 'marked custom');
t.equal(shown.keysCanResetAll, true, 'Reset All enabled');

await t.until(() => keys.label('bold') === 'Cmd+Shift+B', 1500, 'page to pick up Cmd+Shift+B');
t.equal(await menuKey('Bold', 'Format'), '⇧⌘B', 'menu bar shows the new key');
{
  const disk = await t.call('test.keys');
  t.assert(disk.text?.includes('"bold": ["Cmd+Shift+B"]'), `keybindings.json updated on disk: ${disk.text}`);
  t.equal(disk.problems, [], 'no problems in keybindings.json');
}
await fresh();
await t.key('b', { meta: true, shift: true });
t.equal(html(), '<p>One <strong>plain</strong> word here.</p>', 'new key works at once in page');
await fresh();
await t.key('b', { meta: true });
t.equal(html(), '<p>One plain word here.</p>', 'old key no longer triggers bold');

// --- 3. Conflicts: cancel and replace --------------------------------------------------------------

t.equal(rowOf(shown, 'lab')?.keys, ['Cmd+K'], 'lab starts with its Cmd+K default from defaults.js');
t.assert(rowOf(shown, 'lab.apply') && rowOf(shown, 'lab.walk'), 'runtime catalog includes lab.apply and lab.walk');
await settings({ keysStartRecord: 'lab' });
shown = await settings({ keysPress: { key: 'r', ctrl: true, shift: true }, picture: 'keys-editor-conflict' });
t.equal(shown.keysHasConflict, true, 'conflict detected with Read Mode');
t.assert(shown.keysNotice.includes('Read Mode'), `conflict names the conflicting command: ${shown.keysNotice}`);
t.equal(shown.clipped, [], 'conflict banner does not clip');
t.equal(rowOf(shown, 'lab')?.keys, ['Cmd+K'], 'lab unchanged before user chooses');

// Cancel leaves both commands untouched.
shown = await settings({ keysConflictCancel: true });
t.equal([shown.keysHasConflict, shown.keysNotice], [false, ''], 'cancel clears conflict banner');
t.equal(rowOf(shown, 'lab')?.keys, ['Cmd+K'], 'lab still keeps Cmd+K after cancel');
t.equal(rowOf(shown, 'read')?.keys, ['Ctrl+Shift+R'], 'read still keeps Ctrl+Shift+R');

// Replace moves the key from read to lab cleanly.
await settings({ keysStartRecord: 'lab' });
await settings({ keysPress: { key: 'r', ctrl: true, shift: true } });
shown = await settings({ keysConflictReplace: true });
t.equal([shown.keysHasConflict, shown.keysNotice], [false, ''], 'replace clears conflict banner');
t.equal(rowOf(shown, 'lab')?.keys, ['Ctrl+Shift+R'], 'lab now has Ctrl+Shift+R');
t.equal(rowOf(shown, 'read')?.keys, [], 'read lost Ctrl+Shift+R');
await t.until(() => keys.label('lab') === 'Ctrl+Shift+R', 1500, 'page to receive lab key');
t.equal([await menuKey('The Lab', 'Tools'), await menuKey('Read Mode', 'View')], ['⌃⇧R', ''], 'menu bar follows conflict replace');
t.equal((await t.call('test.keys')).problems, [], 'zero keybindings.json problems after replace');

// --- 4. Refuse macOS, fixed menu, and plain typing keys --------------------------------------------

const beforeRefuse = (await t.call('test.keys')).text;
// Fixed menu key: Cmd+C (Edit ▸ Copy)
await settings({ keysStartRecord: 'italic' });
shown = await settings({ keysPress: { key: 'c', meta: true } });
t.assert(shown.keysNotice.includes('Edit ▸ Copy'), `Cmd+C refused with menu reason: ${shown.keysNotice}`);
t.equal(rowOf(shown, 'italic')?.keys, ['Ctrl+I', 'Cmd+I'], 'italic unchanged');

// Fixed menu key: Ctrl+Cmd+F (View ▸ Enter Full Screen)
await settings({ keysStartRecord: 'italic' });
shown = await settings({ keysPress: { key: 'f', ctrl: true, meta: true } });
t.assert(shown.keysNotice.includes('Enter Full Screen'), `Ctrl+Cmd+F refused: ${shown.keysNotice}`);

// macOS reserved key: Cmd+Tab and Cmd+Space
await settings({ keysStartRecord: 'italic' });
shown = await settings({ keysPress: { key: 'Tab', meta: true } });
t.assert(shown.keysNotice.includes('macOS'), `Cmd+Tab refused by macOS: ${shown.keysNotice}`);

await settings({ keysStartRecord: 'italic' });
shown = await settings({ keysPress: { key: ' ', meta: true } });
t.assert(shown.keysNotice.includes('macOS'), `Cmd+Space refused by macOS: ${shown.keysNotice}`);

// Plain typing key in Global mode: refused
await settings({ keysStartRecord: 'italic' });
shown = await settings({ keysPress: { key: 'a' } });
t.assert(shown.keysNotice.includes('Control, Command, Option'), `plain letter refused in global: ${shown.keysNotice}`);
t.equal((await t.call('test.keys')).text, beforeRefuse, 'refused keys never modify keybindings.json');
await settings({ keysDismissNotice: true });

// --- 5. Clear & Reset one row ----------------------------------------------------------------------

shown = await settings({ keysClear: 'post' });
t.equal(rowOf(shown, 'post')?.keys, [], 'post cleared');
t.equal(rowOf(shown, 'post')?.display, 'None', 'shows None when cleared');
t.equal(rowOf(shown, 'post')?.canClear, false, 'Clear button disabled when already empty');
await t.until(() => keys.label('post') === '', 1500, 'page to clear post');
t.equal(await menuKey('Post to X', 'File'), '', 'menu bar clears Post to X');

shown = await settings({ keysReset: 'bold' });
t.equal(rowOf(shown, 'bold')?.keys, ['Ctrl+B', 'Cmd+B'], 'bold reset to defaults');
t.equal(rowOf(shown, 'bold')?.custom, false, 'bold no longer custom');
t.equal(rowOf(shown, 'bold')?.canReset, false, 'Reset button disabled when at default');
await t.until(() => keys.label('bold') === 'Ctrl+B', 1500, 'page to restore bold defaults');
t.equal(await menuKey('Bold', 'Format'), '⌘B', 'menu bar restores ⌘B');

// --- 6. Vim keybindings are not editable in Settings ("Vim is Vim"), while keybindings.json stays compatible ---

for (const vimScope of ['normal', 'visual', 'insert']) {
  let rejected = false;
  try {
    await settings({ keysScope: vimScope });
  } catch {
    rejected = true;
  }
  t.equal(rejected, true, `Settings does not expose ${vimScope} Vim mode tab`);
}
t.equal(shown.keysHasModeTabs, false, 'no Vim mode tabs exist in Shortcuts editor');

// --- 7. Full keyboard usability (arrows, Return, Escape, Space, Backspace) -------------------------

shown = await settings({ keysScope: 'global', keysFocus: 'bold' });
t.equal(shown.keysFocused, 'bold', 'bold recorder focused');
shown = await settings({ keysPress: { key: 'ArrowDown' } });
t.equal(shown.keysFocused, 'italic', 'ArrowDown moves focus to italic');
shown = await settings({ keysPress: { key: 'ArrowUp' } });
t.equal(shown.keysFocused, 'bold', 'ArrowUp moves focus back to bold');

// Return starts recording; Escape cancels recording.
shown = await settings({ keysPress: { key: 'Enter' } });
t.equal(shown.keysRecording, 'bold', 'Return starts recording');
shown = await settings({ keysPress: { key: 'Escape' } });
t.equal(shown.keysRecording, null, 'Escape cancels recording');
t.equal(rowOf(shown, 'bold')?.keys, ['Ctrl+B', 'Cmd+B'], 'Escape leaves binding untouched');

// Space starts recording; F6 records; Shift+Backspace resets; Backspace clears.
shown = await settings({ keysPress: { key: ' ' } });
t.equal(shown.keysRecording, 'bold', 'Space starts recording');
shown = await settings({ keysPress: { key: 'F6' } });
t.equal(rowOf(shown, 'bold')?.keys, ['F6'], 'F6 recorded by keyboard alone');
shown = await settings({ keysPress: { key: 'Backspace', shift: true } });
t.equal(rowOf(shown, 'bold')?.keys, ['Ctrl+B', 'Cmd+B'], 'Shift+Backspace resets the focused shortcut');
shown = await settings({ keysPress: { key: 'Backspace' } });
t.equal(rowOf(shown, 'bold')?.keys, [], 'Backspace clears the focused shortcut');

// Switching away from Shortcuts removes hidden recorders from the key view loop.
t.equal(rowOf(shown, 'bold')?.canFocus, true, 'visible recorder is focusable');
const hidden = await settings({ section: 'general' });
t.equal(rowOf(hidden, 'bold')?.canFocus, false, 'hidden recorder is excluded from key view loop');
t.equal(hidden.keysFocused, null, 'focus moved off hidden recorder');
await settings({ section: 'shortcuts' });

// --- 8. Hand edit shows up; comments & unknown entries preserved across edits and Reset All --------

const handEdited = `// Hand-crafted keybindings — do not lose me
{
  "extra": "keep-this-unknown-top-level", // top comment
  "keys": {
    // Keep read on F5
    "read": ["F5"], // inline read comment
    "future.command": ["Ctrl+K"], // unknown command
  },
  "modes": {
    "customMode": { "my.cmd": ["z"] }, // unknown mode
    "normal": {
      "vim.left": ["q"] // inline vim comment
    }
  }
}
`;
await writeDisk(handEdited);
shown = await settings({ section: 'shortcuts', keysScope: 'global' });
t.equal(rowOf(shown, 'read')?.keys, ['F5'], 'hand-edited read=F5 shows up in Settings');
t.equal(rowOf(shown, 'read')?.custom, true, 'hand-edited read marked custom');
t.equal(await menuKey('Read Mode', 'View'), 'F5', 'menu shows F5');

// Make an edit via Settings and verify EVERY comment and unknown entry survived.
await settings({ keysStartRecord: 'italic' });
await settings({ keysPress: { key: 'i', meta: true, shift: true } });
{
  const text = (await t.call('test.keys')).text;
  t.assert(text.includes('// Hand-crafted keybindings — do not lose me'), 'top comment preserved');
  t.assert(text.includes('"extra": "keep-this-unknown-top-level", // top comment'), 'unknown top-level preserved');
  t.assert(text.includes('// Keep read on F5'), 'leading entry comment preserved');
  t.assert(text.includes('"read": ["F5"], // inline read comment'), 'inline comment preserved');
  t.assert(text.includes('"future.command": ["Ctrl+K"], // unknown command'), 'unknown command preserved');
  t.assert(text.includes('"customMode": { "my.cmd": ["z"] }, // unknown mode'), 'unknown mode preserved');
  t.assert(text.includes('"italic": ["Cmd+Shift+I"]'), 'new italic binding written');
}

// Reset All clears all Global app bindings while keeping comments, unknown entries, and hand-edited Vim modes.
shown = await settings({ keysResetAll: true });
await t.until(() => keys.label('read') === 'Ctrl+Shift+R', 1500, 'page to restore defaults after Reset All');
t.equal(rowOf(shown, 'read')?.keys, ['Ctrl+Shift+R'], 'read restored to default');
t.equal(rowOf(shown, 'italic')?.keys, ['Ctrl+I', 'Cmd+I'], 'italic restored to default');
t.equal(shown.keysCanResetAll, false, 'Reset All disabled once all Global bindings are defaults');
{
  const text = (await t.call('test.keys')).text;
  t.assert(text.includes('// Hand-crafted keybindings — do not lose me'), 'top comment survives Reset All');
  t.assert(text.includes('"extra": "keep-this-unknown-top-level", // top comment'), 'unknown top-level survives Reset All');
  t.assert(text.includes('"future.command": ["Ctrl+K"]') && text.includes('// unknown command'), 'unknown command survives Reset All');
  t.assert(text.includes('"customMode": { "my.cmd": ["z"] }, // unknown mode'), 'unknown mode survives Reset All');
  t.assert(text.includes('// inline read comment'), 'inline comment survives Reset All');
  t.assert(!text.includes('"read":'), 'known read override removed');
  t.assert(!text.includes('"italic":'), 'known italic override removed');
  t.assert(text.includes('"vim.left": ["q"]'), 'hand-edited Vim mode override stays untouched by Global Reset All');
}

// Broken JSON is reported and never overwritten.
await writeDisk('{ "keys": { "bold": ');
shown = await settings({ section: 'shortcuts' });
t.assert(shown.keysNotice.includes('not JSON'), `invalid JSON reported in Settings: ${shown.keysNotice}`);
t.equal((await t.call('test.keys')).text, '{ "keys": { "bold": ', 'broken file left untouched');
await writeDisk(null);

// --- 9. Two open windows: changed key works at once in BOTH windows --------------------------------

await t.call('test.secondWindow', { action: 'open' });
await t.call('test.secondWindow', {
  action: 'eval',
  script: `(() => {
    const { editor, ui } = window.writeOn;
    ui.set({ read: false });
    editor.setState({ html: '<p>Window two text.</p>', groups: {}, overflow: '' });
    editor.focus();
    editor.select({ block: 0, offset: 8 });
    return true;
  })()`,
});

await settings({ section: 'shortcuts', keysScope: 'global', keysStartRecord: 'bold' });
await settings({ keysPress: { key: 'b', meta: true, shift: true } });

await t.until(() => keys.label('bold') === 'Cmd+Shift+B', 1500, 'window 1 to get Cmd+Shift+B');
await t.until(
  async () => (await t.call('test.secondWindow', { action: 'eval', script: `window.writeOn.keys.label('bold')` })).value === 'Cmd+Shift+B',
  2000,
  'window 2 to get Cmd+Shift+B',
);
await t.call('test.secondWindow', { action: 'key', key: 'b', meta: true, shift: true });
await t.until(
  async () => (await t.call('test.secondWindow', { action: 'eval', script: `window.writeOn.editor.getState().html` })).value === '<p>Window <strong>two</strong> text.</p>',
  2000,
  'Cmd+Shift+B to bold in window 2',
);
await t.call('test.secondWindow', { action: 'close' });

// --- 10. Swift JSONCEditor & KeyBindingsRules checks (CRLF, comments, reserved, parseKeys) ---------

{
  const base = '// header\n{\n  "keys": {\n    "bold": ["Cmd+B"] // note\n  }\n}\n';
  const swSet = (await t.call('test.keysEdit', { op: 'set', text: base, mode: 'global', command: 'read', keys: ['F5'] })).text;
  t.assert(swSet.includes('// header') && swSet.includes('"bold": ["Cmd+B"], // note'), 'Swift setBinding keeps header and inline comment');
  t.equal(readConfig(swSet), { config: { keys: { bold: ['Cmd+B'], read: ['F5'] } }, problems: [] }, 'Swift setBinding writes valid JSONC');

  const swRem = (await t.call('test.keysEdit', { op: 'remove', text: swSet, mode: 'global', command: 'bold' })).text;
  t.assert(swRem.includes('// note'), 'Swift removeBinding keeps inline comment on removed entry');
  t.equal(readConfig(swRem), { config: { keys: { read: ['F5'] } }, problems: [] }, 'Swift removeBinding removes only bold');

  const swReset = (await t.call('test.keysEdit', { op: 'resetAll', text: swSet, knownByMode: { global: ['bold', 'read'] } })).text;
  t.assert(swReset.includes('// header') && swReset.includes('// note'), 'Swift resetAll keeps all comments');
  t.equal(readConfig(swReset), { config: { keys: {} }, problems: [] }, 'Swift resetAll clears known keys');

  // CRLF files keep CRLF line endings on inserted lines.
  const crlf = '// crlf\r\n{\r\n  "keys": {\r\n    "bold": ["Cmd+B"]\r\n  }\r\n}\r\n';
  const crlfSet = (await t.call('test.keysEdit', { op: 'set', text: crlf, mode: 'global', command: 'read', keys: ['F5'] })).text;
  t.assert(!/(?<!\r)\n/.test(crlfSet), 'CRLF file gets no bare LF on inserted lines');
  t.equal(readConfig(crlfSet), { config: { keys: { bold: ['Cmd+B'], read: ['F5'] } }, problems: [] }, 'CRLF edit parses cleanly');

  for (const [chord, mode, command, yields, wantRefused] of [
    ['Cmd+C', 'global', 'bold', false, true],
    ['Cmd+Tab', 'global', 'bold', false, true],
    ['Cmd+Q', 'global', 'bold', false, true],
    ['Cmd+Q', 'global', 'quit', false, false],
    ['Cmd+W', 'global', 'bold', false, true],
    ['Cmd+W', 'global', 'close', false, false],
    ['Cmd+,', 'global', 'bold', false, true],
    ['Cmd+,', 'global', 'settings', false, false],
    ['Cmd+M', 'global', 'bold', false, true],
    ['Cmd+M', 'global', 'minimize', false, false],
    ['a', 'global', 'bold', false, true],
    ['a', 'normal', 'vim.left', false, false],
    ['Tab', 'global', 'bold', false, true],
    ['Tab', 'global', 'text.tab', true, false],
    ['F5', 'global', 'read', false, false],
  ]) {
    const reason = (await t.call('test.keysEdit', { op: 'reserved', chord, mode, command, yields })).reason;
    t.equal(Boolean(reason), wantRefused, `reservedReason(${chord}, ${mode}, ${command}, yields=${yields}) -> ${reason}`);
  }

  for (const [raw, expected] of [
    ['cmd+shift+b', 'Cmd+Shift+B'],
    ['ctrl+?', 'Ctrl+Shift+/'],
    ['Command+Option+Left', 'Cmd+Alt+Left'],
    ['ctrl+enter', 'Ctrl+Return'],
    ['g  g', 'g g'],
    ['Shift+g', 'G'],
    ['Hyper+B', null],
  ]) {
    const swParsed = (await t.call('test.keysEdit', { op: 'parseKeys', text: raw })).parsed;
    t.equal(swParsed, expected, `Swift parseKeys canonicalizes "${raw}"`);
  }
}

// --- 10b. Escape priority in Settings: recording -> conflict banner -> close window ----------------

{
  await settings({ section: 'shortcuts', keysResetAll: true });
  await settings({ section: 'shortcuts', keysStartRecord: 'bold' });
  const before = (await settings()).closeRequests;
  let after = await settings({ keysPress: { key: 'Escape' } });
  t.equal(after.keysRecording, null, 'Escape stops recording first');
  t.equal(after.closeRequests, before, 'Escape while recording does not close Settings');

  await settings({ section: 'shortcuts', keysStartRecord: 'lab' });
  after = await settings({ keysPress: { key: 'r', ctrl: true, shift: true } });
  t.equal(after.keysHasConflict, true, 'conflict banner appears');
  after = await settings({ keysPress: { key: 'Escape' } });
  t.equal(after.keysHasConflict, false, 'Escape dismisses conflict banner first');
  t.equal(after.closeRequests, before, 'Escape on conflict banner does not close Settings');

  after = await settings({ keysPress: { key: 'Escape' } });
  t.equal(after.closeRequests, before + 1, 'Escape on idle Shortcuts closes Settings');

  await settings({ section: 'general' });
  after = await settings({ keysPress: { key: 'Escape' } });
  t.equal(after.closeRequests, before + 2, 'Escape on General closes Settings');
}

// --- 10c. Search bar, By Key lookup, filtered navigation, Escape ladder, and screenshots -----------

{
  await settings({ section: 'shortcuts', keysResetAll: true });

  // Cmd+F focuses the search field on Shortcuts tab (and not on General).
  await settings({ section: 'general' });
  let st = await settings({ keysPress: { key: 'f', meta: true } });
  t.equal(st.keysSearchFocused, false, 'Cmd+F on General does not focus Shortcuts search');

  await settings({ section: 'shortcuts', keysFocus: 'bold' });
  st = await settings({ keysPress: { key: 'f', meta: true } });
  t.equal(st.keysSearchFocused, true, 'Cmd+F on Shortcuts focuses the search field');

  // Text search: by label, group name, command ID, canonical key, and macOS symbol key.
  st = await settings({ keysSearch: 'bold' });
  t.equal(st.keysSearch, 'bold', 'search query stored');
  t.assert(st.keysVisibleRows.includes('bold') && !st.keysVisibleRows.includes('quit'), `label search filters rows (${st.keysVisibleRows.join(', ')})`);
  t.equal(st.keysVisibleGroups.length, 1, `empty groups hidden (${st.keysVisibleGroups.join(', ')})`);
  t.equal(st.keysEmptyMessage, '', 'no empty state while matches exist');

  const formatGroup = rowOf(st, 'bold')?.group;
  st = await settings({ keysSearch: formatGroup.toLowerCase(), dark: false, picture: 'keys-editor-search-light' });
  t.assert(st.keysVisibleRows.includes('bold') && st.keysVisibleRows.includes('italic'), 'group search matches all commands in group');
  t.equal(st.keysVisibleGroups, [formatGroup], 'only matching group header stays visible');
  t.equal(st.clipped, [], 'no clipped text in light search view');

  st = await settings({ dark: true, picture: 'keys-editor-search-dark' });
  t.equal(st.clipped, [], 'no clipped text in dark search view');

  // Filtered Up/Down arrow navigation and keyReachable only visit visible rows.
  t.assert(
    st.keyReachable.includes('Bold') && st.keyReachable.includes('Italic') && !st.keyReachable.includes('Close Window'),
    `keyReachable excludes hidden rows (${st.keyReachable.join(', ')})`,
  );
  st = await settings({ keysFocus: 'bold' });
  t.equal(st.keysFocused, 'bold', 'focused first visible row in filtered group');
  st = await settings({ keysPress: { key: 'ArrowDown' } });
  t.equal(st.keysFocused, 'italic', 'ArrowDown moves to next visible row');
  const lastVisible = st.keysVisibleRows[st.keysVisibleRows.length - 1];
  for (let i = 0; i < st.keysVisibleRows.length + 2; i += 1) {
    st = await settings({ keysPress: { key: 'ArrowDown' } });
  }
  t.equal(st.keysFocused, lastVisible, 'ArrowDown stops at last visible filtered row (never hidden rows)');

  // Command ID search.
  st = await settings({ keysSearch: 'lab.walk' });
  t.equal(st.keysVisibleRows, ['lab.walk'], 'command ID search matches lab.walk');

  // Canonical shortcut search (case-insensitive) and macOS symbol search.
  st = await settings({ keysSearch: 'cmd+b' });
  t.assert(st.keysVisibleRows.includes('bold') && !st.keysVisibleRows.includes('italic'), 'canonical Cmd+B matches bold');
  st = await settings({ keysSearch: '⌘b' });
  t.assert(st.keysVisibleRows.includes('bold') && !st.keysVisibleRows.includes('italic'), 'symbol ⌘B matches bold');
  st = await settings({ keysSearch: 'ctrl+/' });
  t.equal(st.keysVisibleRows, ['ghost'], 'canonical Ctrl+/ matches ghost');
  st = await settings({ keysSearch: '⌃/' });
  t.equal(st.keysVisibleRows, ['ghost'], 'symbol ⌃/ matches ghost');
  st = await settings({ keysSearch: 'shift+tab' });
  t.equal(st.keysVisibleRows, ['text.tabBack'], 'canonical Shift+Tab matches text.tabBack');
  st = await settings({ keysSearch: '⇧⇥' });
  t.equal(st.keysVisibleRows, ['text.tabBack'], 'symbol ⇧⇥ matches text.tabBack');

  // Zero matches empty state.
  st = await settings({ keysSearch: 'zzznomatch' });
  t.equal(st.keysVisibleRows, [], 'zero visible rows for unmatched search');
  t.equal(st.keysVisibleGroups, [], 'all group headers hidden when zero matches');
  t.equal(st.keysEmptyMessage, 'No matching shortcuts.', 'concise empty state shown');
  t.equal(st.clipped, [], 'no clipping on search empty state');

  // By Key lookup: arming clears text search and captures menu/window/focus chords safely.
  const closeBeforeByKey = st.closeRequests;
  st = await settings({ keysToggleByKey: true });
  t.equal(st.keysByKey, true, 'By Key armed');
  t.equal(st.keysSearch, '', 'arming By Key clears text search');
  t.equal(st.keysFilterChord, null, 'no chord captured yet');
  t.assert(st.keysVisibleRows.length >= DEFAULTS.length, 'all rows shown until first chord pressed');

  // Multi-binding lookup: both Cmd+B and Ctrl+B match Bold, staying armed for repeat lookups.
  st = await settings({ keysPress: { key: 'b', meta: true }, dark: false, picture: 'keys-editor-by-key-light' });
  t.equal(st.keysByKey, true, 'By Key stays armed after Cmd+B');
  t.equal(st.keysFilterChord, 'Cmd+B', 'captured Cmd+B');
  t.equal(st.keysFilterChordDisplay, '⌘B', 'displays ⌘B badge');
  t.equal(st.keysVisibleRows, ['bold'], 'Cmd+B matches Bold');
  t.equal(st.clipped, [], 'no clipping in light By Key view');

  st = await settings({ dark: true, picture: 'keys-editor-by-key-dark' });
  t.equal(st.clipped, [], 'no clipping in dark By Key view');
  st = await settings({ dark: false, size: [680, 400], picture: 'keys-editor-by-key-smallest' });
  t.equal(st.clipped, [], 'no clipping in smallest By Key view (680x400)');

  st = await settings({ keysPress: { key: 'b', ctrl: true } });
  t.equal(st.keysByKey, true, 'By Key stays armed after Ctrl+B');
  t.equal(st.keysFilterChord, 'Ctrl+B', 'captured Ctrl+B');
  t.equal(st.keysVisibleRows, ['bold'], 'Ctrl+B also matches multi-binding Bold');

  // Window/menu/navigation shortcuts captured without closing Settings, quitting, or moving focus.
  st = await settings({ keysPress: { key: 'w', meta: true } });
  t.equal(st.keysFilterChord, 'Cmd+W', 'captured Cmd+W');
  t.equal(st.keysVisibleRows, ['close'], 'Cmd+W matches Close Window');
  t.equal(st.closeRequests, closeBeforeByKey, 'Cmd+W in By Key never closes Settings');

  st = await settings({ keysPress: { key: 'q', meta: true } });
  t.equal(st.keysFilterChord, 'Cmd+Q', 'captured Cmd+Q');
  t.equal(st.keysVisibleRows, ['quit'], 'Cmd+Q matches Quit');

  st = await settings({ keysPress: { key: 'k', meta: true } });
  t.equal(st.keysFilterChord, 'Cmd+K', 'captured Cmd+K');
  t.equal(st.keysVisibleRows, ['lab'], 'Cmd+K matches The Lab');

  st = await settings({ keysPress: { key: '/', ctrl: true } });
  t.equal(st.keysFilterChord, 'Ctrl+/', 'captured Ctrl+/');
  t.equal(st.keysVisibleRows, ['ghost'], 'Ctrl+/ matches Ghost or Revive');

  st = await settings({ keysPress: { key: 'Tab' } });
  t.equal(st.keysFilterChord, 'Tab', 'captured Tab without moving focus');
  t.equal(st.keysVisibleRows, ['text.tab'], 'Tab matches Insert Tab');

  st = await settings({ keysPress: { key: 'Tab', shift: true } });
  t.equal(st.keysFilterChord, 'Shift+Tab', 'captured Shift+Tab without moving focus');
  t.equal(st.keysVisibleRows, ['text.tabBack'], 'Shift+Tab matches Keep Focus on Shift+Tab');

  // Unbound key shows 'No command bound to <displayKey>.'
  st = await settings({ keysPress: { key: '9', meta: true, shift: true }, dark: false, picture: 'keys-editor-by-key-empty-light' });
  t.equal(st.keysByKey, true, 'stays armed after unbound lookup');
  t.equal(st.keysFilterChord, 'Cmd+Shift+9', 'captured unbound Cmd+Shift+9');
  t.equal(st.keysVisibleRows, [], 'zero rows for unbound key');
  t.equal(st.keysEmptyMessage, 'No command bound to ⇧⌘9.', 'unbound empty state names display key');
  t.equal(st.clipped, [], 'no clipping on unbound By Key empty state (light)');

  st = await settings({ dark: true, picture: 'keys-editor-by-key-empty-dark' });
  t.equal(st.clipped, [], 'no clipping on unbound By Key empty state (dark)');

  // Starting row recording while By Key is armed disarms By Key and keeps the row editable while filtered.
  st = await settings({ keysPress: { key: 'b', meta: true } });
  t.equal(st.keysByKey, true, 'armed on Cmd+B');
  st = await settings({ keysStartRecord: 'bold' });
  t.equal(st.keysByKey, false, 'starting row recording automatically disarms By Key');
  t.equal(st.keysRecording, 'bold', 'bold row is recording');
  t.equal(st.keysFilterChord, 'Cmd+B', 'chord filter stays active while recording the matched row');

  // Full 5-step Escape priority ladder:
  // (1) cancel recording -> (2) disarm By Key -> (3) clear filter -> (4) cancel conflict -> (5) close Settings.
  const escBase = st.closeRequests;
  st = await settings({ keysPress: { key: 'Escape' } });
  t.equal(st.keysRecording, null, 'Escape (1) cancels active row recording');
  t.equal(st.keysFilterChord, 'Cmd+B', 'filter kept after cancelling recording');
  t.equal(st.closeRequests, escBase, 'Settings stays open after Escape (1)');

  // Create a conflict while filtered, then re-arm By Key to exercise (2) -> (3) -> (4) -> (5).
  await settings({ keysClearChord: true });
  st = await settings({ keysByKey: true });
  st = await settings({ keysPress: { key: 'k', meta: true } });
  await settings({ keysStartRecord: 'lab' });
  st = await settings({ keysPress: { key: 'r', ctrl: true, shift: true } });
  t.equal(st.keysHasConflict, true, 'conflict banner appears while filtered by Cmd+K');
  st = await settings({ keysByKey: true });
  t.equal([st.keysByKey, st.keysFilterChord, st.keysHasConflict], [true, 'Cmd+K', true], 'By Key armed with chord and conflict banner up');

  st = await settings({ keysPress: { key: 'Escape' } });
  t.equal([st.keysByKey, st.keysFilterChord, st.keysHasConflict], [false, 'Cmd+K', true], 'Escape (2) disarms By Key first');
  t.equal(st.closeRequests, escBase, 'Settings stays open after Escape (2)');

  st = await settings({ keysPress: { key: 'Escape' } });
  t.equal([st.keysByKey, st.keysFilterChord, st.keysHasConflict], [false, null, true], 'Escape (3) clears active key filter');
  t.equal(st.closeRequests, escBase, 'Settings stays open after Escape (3)');

  st = await settings({ keysPress: { key: 'Escape' } });
  t.equal([st.keysByKey, st.keysFilterChord, st.keysHasConflict], [false, null, false], 'Escape (4) cancels conflict banner');
  t.equal(st.closeRequests, escBase, 'Settings stays open after Escape (4)');

  st = await settings({ keysPress: { key: 'Escape' } });
  t.equal(st.closeRequests, escBase + 1, 'Escape (5) closes Settings when idle');

  // Escape also clears text search before closing Settings.
  await settings({ section: 'shortcuts', keysSearch: 'read' });
  st = await settings({ keysPress: { key: 'Escape' } });
  t.equal(st.keysSearch, '', 'Escape clears active text search');
  t.equal(st.closeRequests, escBase + 1, 'clearing text search does not close Settings');

  // Disarm triggers: clicking/focusing search, switching away from Shortcuts tab, and resigning key.
  st = await settings({ keysByKey: true });
  t.equal(st.keysByKey, true, 'By Key armed before focusSearch');
  st = await settings({ keysFocusSearch: true });
  t.equal(st.keysByKey, false, 'focusing search field disarms By Key');

  st = await settings({ keysByKey: true });
  st = await settings({ section: 'general' });
  t.equal(st.keysByKey, false, 'switching away from Shortcuts disarms By Key');

  await settings({ section: 'shortcuts' });
  st = await settings({ keysByKey: true });
  t.equal(st.keysByKey, true, 'By Key armed before resignKey');
  st = await settings({ keysResignKey: true });
  t.equal(st.keysByKey, false, 'resigning key disarms By Key');
}

// --- 11. Leave persisted state for keys-editor-relaunch.js -----------------------------------------

await writeDisk(`// Persisted across relaunch\n{\n  "keys": {\n    "future.keep": ["F9"]\n  },\n  "modes": {\n    "normal": {\n      "vim.left": ["q"]\n    }\n  }\n}\n`);
await settings({ section: 'shortcuts', keysScope: 'global', keysStartRecord: 'bold' });
await settings({ keysPress: { key: 'b', meta: true, shift: true } });
await settings({ keysClear: 'post' });
await t.until(() => keys.label('bold') === 'Cmd+Shift+B' && keys.label('post') === '', 1500, 'final edits to apply');
t.equal((await settings()).shown, false, 'all of it without a window on the screen');
