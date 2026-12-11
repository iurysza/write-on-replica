const { editor, ui, keys } = window.writeOn;
ui.set({ read: false });
await document.fonts.ready;

const settings = (params = {}) => t.call('test.settings', params);
const menuKey = async (title, ...path) => (await t.item(...path, title))?.key ?? null;
const rowOf = (state, cmd) => state.keysRows.find((r) => r.command === cmd) ?? null;

let shown = await settings({ section: 'shortcuts', keysScope: 'global' });

for (const [press, ownerWord] of [
  [{ key: 'q', meta: true }, 'Quit'],
  [{ key: 'w', meta: true }, 'Close'],
  [{ key: ',', meta: true }, 'Settings'],
  [{ key: 'm', meta: true }, 'Minimize'],
]) {
  await settings({ keysStartRecord: 'bold' });
  shown = await settings({ keysPress: press });
  t.equal(shown.keysHasConflict, false, `${press.key} on bold offers no Replace`);
  t.assert(shown.keysNotice.includes(ownerWord), `refusal names ${ownerWord}: "${shown.keysNotice}"`);
  t.equal(rowOf(shown, 'bold')?.keys, ['Ctrl+B', 'Cmd+B'], 'bold stayed unchanged');
}
t.equal((await t.call('test.keys')).text, null, 'no keybindings.json written for refused keys');

for (const cmd of ['quit', 'close', 'settings', 'minimize']) {
  t.equal(rowOf(shown, cmd)?.canClear, false, `Clear button disabled on ${cmd}`);
  await settings({ keysFocus: cmd });
  shown = await settings({ keysPress: { key: 'Backspace' } });
  t.assert(shown.keysNotice.includes('must keep a shortcut'), `Backspace refused on ${cmd}: "${shown.keysNotice}"`);
  t.assert(rowOf(shown, cmd)?.keys.length > 0, `${cmd} still has a key`);
}

await settings({ keysStartRecord: 'quit' });
shown = await settings({ keysPress: { key: 'q', ctrl: true } });
t.equal(rowOf(shown, 'quit')?.keys, ['Ctrl+Q'], 'quit rebound to Ctrl+Q');
await settings({ keysStartRecord: 'bold' });
shown = await settings({ keysPress: { key: 'q', ctrl: true } });
t.equal(shown.keysHasConflict, false, 'stealing Quit’s only key offers no Replace');
t.assert(shown.keysNotice.includes('Quit') && shown.keysNotice.includes('without a key'), `refusal explains why: "${shown.keysNotice}"`);
t.equal(rowOf(shown, 'quit')?.keys, ['Ctrl+Q'], 'quit keeps Ctrl+Q');
t.equal(rowOf(shown, 'bold')?.keys, ['Ctrl+B', 'Cmd+B'], 'bold unchanged');

await settings({ keysStartRecord: 'quit' });
shown = await settings({ keysPress: { key: 'q', meta: true } });
t.equal(rowOf(shown, 'quit')?.keys, ['Cmd+Q'], 'Cmd+Q allowed on quit itself');
t.equal(rowOf(shown, 'quit')?.custom, false, 'quit back at default');

await settings({ keysStartRecord: 'lab' });
shown = await settings({ keysPress: { key: 'r', ctrl: true, shift: true } });
t.equal(shown.keysHasConflict, true, 'conflict shown for lab vs read');
t.equal(shown.keysConflictDefault, 'cancel', 'Cancel is the default button on conflicts');
t.equal(shown.keysFocusedButton, 'cancel', 'Cancel button has keyboard focus');

shown = await settings({ keysPress: { key: 'Enter' } });
t.equal([shown.keysHasConflict, shown.keysNotice], [false, ''], 'Return cancels the conflict');
t.equal(rowOf(shown, 'lab')?.keys, ['Cmd+K'], 'lab kept Cmd+K after Return');
t.equal(rowOf(shown, 'read')?.keys, ['Ctrl+Shift+R'], 'read kept Ctrl+Shift+R after Return');

await settings({ keysStartRecord: 'lab' });
await settings({ keysPress: { key: 'r', ctrl: true, shift: true } });
shown = await settings({ keysPress: { key: 'Escape' } });
t.equal([shown.keysHasConflict, shown.keysNotice], [false, ''], 'Escape cancels the conflict');
t.equal(rowOf(shown, 'lab')?.keys, ['Cmd+K'], 'lab kept Cmd+K after Escape');

const externalHandEdit = `// Edited by sync tool while Settings stayed open
{
  "keys": {
    "italic": ["Cmd+Shift+B"], // hand
    "zz.unknown": ["F9"]
  }
}
`;
await t.call('test.keys', { text: externalHandEdit, silent: true });

await settings({ keysStartRecord: 'bold' });
shown = await settings({ keysPress: { key: 'b', meta: true, shift: true } });
t.equal(shown.keysHasConflict, true, 'conflict detected against freshly synced disk file');
t.assert(shown.keysNotice.includes('Italic'), `conflict names Italic: "${shown.keysNotice}"`);
t.equal(shown.keysConflictDefault, 'cancel', 'Cancel is default on disk-synced conflict');
t.equal(rowOf(shown, 'italic')?.keys, ['Cmd+Shift+B'], 'Settings shows Italic as the owner straight away');
t.equal(rowOf(shown, 'bold')?.keys, ['Ctrl+B', 'Cmd+B'], 'Bold was not given a duplicate key');

const onDiskAfter = await t.call('test.keys');
t.same(onDiskAfter.text, externalHandEdit, 'hand edit, comment and unknown entry are completely untouched');
t.equal(await menuKey('Italic', 'Format'), '⇧⌘B', 'menu bar synced to Italic = ⇧⌘B');

await settings({ keysPress: { key: 'Enter' } });
await t.until(() => keys.label('italic') === 'Cmd+Shift+B', 1500, 'page synced with external edit');
{
  const problems = (await t.call('test.keys')).problems;
  t.assert(!problems.some((p) => p.includes('given to')), `zero duplicate-key problems: ${JSON.stringify(problems)}`);
  t.assert(problems.some((p) => p.includes('zz.unknown')), `unknown entry preserved and read: ${JSON.stringify(problems)}`);
}

const damaged = '{ "keys": { "bold": ';
await t.call('test.keys', { text: damaged, silent: true });
await settings({ keysStartRecord: 'bold' });
shown = await settings({ keysPress: { key: 'F7' } });
t.assert(shown.keysNotice.includes('The file is not JSON'), `clean invalid-JSON notice: "${shown.keysNotice}"`);
t.equal(shown.keysCanResetAll, false, 'Reset All disabled after silent damage');
t.same((await t.call('test.keys')).text, damaged, 'damaged file left byte-identical');

await t.call('test.keys', { text: '[]', silent: true });
await settings({ keysStartRecord: 'bold' });
shown = await settings({ keysPress: { key: 'F7' } });
t.assert(shown.keysNotice.includes('JSON object'), `non-object notice: "${shown.keysNotice}"`);
t.equal(shown.keysCanResetAll, false, 'Reset All disabled for non-object JSON');
t.same((await t.call('test.keys')).text, '[]', 'non-object file left byte-identical');

await t.call('test.keys', { text: null });
await t.until(() => keys.label('text.tab') === 'Tab', 1500, 'defaults restored');
await settings({ section: 'shortcuts', keysScope: 'global', keysStartRecord: 'text.tab' });
shown = await settings({ keysPress: { key: 'F8' } });
t.equal(rowOf(shown, 'text.tab')?.keys, ['F8'], 'text.tab rebound to F8');
await t.until(() => keys.label('text.tab') === 'F8', 1500, 'page uses F8 for text.tab');
shown = await settings({ keysReset: 'text.tab' });
t.equal(rowOf(shown, 'text.tab')?.keys, ['Tab'], 'text.tab reset back to Tab');
t.equal(shown.shown, false, 'all without a window on the screen');

await t.call('test.keys', { text: null });
await settings({ section: 'shortcuts', keysScope: 'global', keysStartRecord: 'lab' });
shown = await settings({ keysPress: { key: 'r', ctrl: true, shift: true } });
t.equal(shown.keysHasConflict, true, 'a conflict is shown');
await t.call('test.keys', { text: damaged, silent: true });
shown = await settings({ section: 'shortcuts' });
t.equal(shown.keysHasConflict, false, 'the broken file clears the conflict (B10)');
t.assert(shown.keysNotice.includes('The file is not JSON'), `the banner says the file is broken: "${shown.keysNotice}"`);
const beforeEscape = shown.closeRequests;
shown = await settings({ keysPress: { key: 'Escape' } });
t.equal(shown.closeRequests, beforeEscape + 1, 'Escape is not swallowed by a stale conflict: Settings closes (B10)');
t.same((await t.call('test.keys')).text, damaged, 'the broken file is untouched');
await t.call('test.keys', { text: null });
shown = await settings({ section: 'shortcuts' });
t.equal([shown.keysHasConflict, shown.keysNotice], [false, ''], 'a mended file clears the notice');
