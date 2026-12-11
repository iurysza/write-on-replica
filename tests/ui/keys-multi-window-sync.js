// launch: --multi-window --setting welcomed=true
// keybindings.json edited on disk while window A is open, then window B opens and reads it
// before the app looks at the file again: B gets the new keys, and so does A (Finding 16 / B7).
// Before, B's read silently took the new text as "what the pages have", so the next sync
// saw nothing changed and A kept the old keys for good.
const { keys } = window.writeOn;
await document.fonts.ready;

const other = async (js) => (await t.call('test.window', { index: 1, action: 'eval', js })).value;
const otherLabel = (command) => other(`return window.writeOn.keys.label(${JSON.stringify(command)});`);

await t.call('test.multiWindow', { enabled: true });
await t.call('test.keys', { text: null });
t.equal(keys.label('italic'), 'Ctrl+I', 'window A starts with the default for Italic');

// The edit lands on disk, and the app is not told (no coming back to it, no Settings).
const edited = '{\n  "keys": {\n    "italic": ["Cmd+Shift+I"]\n  }\n}\n';
await t.call('test.keys', { text: edited, silent: true });
await t.wait(200);
t.equal(keys.label('italic'), 'Ctrl+I', 'window A has not been told yet');

// Window B opens and reads the file on load.
await t.call('test.pick', { path: ['File', 'New'] });
await t.until(async () => {
  const shell = await t.call('test.shell', {});
  return shell.openWindows.length === 2 && shell.openWindows[1].ready;
}, 4000, 'a second window');
await t.until(async () => (await otherLabel('italic')) === 'Cmd+Shift+I', 3000, 'window B to read the edit');
await t.until(() => keys.label('italic') === 'Cmd+Shift+I', 3000, 'window A to be given the edit too (B7)');
t.equal((await t.item('Format', 'Italic'))?.key, '⇧⌘I', 'the menu bar follows');

// Neither window is behind the other afterward: one more change reaches both.
await t.call('test.keys', { text: null });
await t.until(() => keys.label('italic') === 'Ctrl+I', 3000, 'window A back to the default');
await t.until(async () => (await otherLabel('italic')) === 'Ctrl+I', 3000, 'window B back to the default');
