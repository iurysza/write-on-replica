// launch: --multi-window --setting welcomed=true
const { keys } = window.writeOn;
await document.fonts.ready;

const other = async (js) => (await t.call('test.window', { index: 1, action: 'eval', js })).value;
const otherLabel = (command) => other(`return window.writeOn.keys.label(${JSON.stringify(command)});`);

await t.call('test.multiWindow', { enabled: true });
await t.call('test.keys', { text: null });
t.equal(keys.label('italic'), 'Ctrl+I', 'window A starts with the default for Italic');

const edited = '{\n  "keys": {\n    "italic": ["Cmd+Shift+I"]\n  }\n}\n';
await t.call('test.keys', { text: edited, silent: true });
await t.wait(200);
t.equal(keys.label('italic'), 'Ctrl+I', 'window A has not been told yet');

await t.call('test.pick', { path: ['File', 'New'] });
await t.until(async () => {
  const shell = await t.call('test.shell', {});
  return shell.openWindows.length === 2 && shell.openWindows[1].ready;
}, 4000, 'a second window');
await t.until(async () => (await otherLabel('italic')) === 'Cmd+Shift+I', 3000, 'window B to read the edit');
await t.until(() => keys.label('italic') === 'Cmd+Shift+I', 3000, 'window A to be given the edit too (B7)');
t.equal((await t.item('Format', 'Italic'))?.key, '⇧⌘I', 'the menu bar follows');

await t.call('test.keys', { text: null });
await t.until(() => keys.label('italic') === 'Ctrl+I', 3000, 'window A back to the default');
await t.until(async () => (await otherLabel('italic')) === 'Ctrl+I', 3000, 'window B back to the default');
