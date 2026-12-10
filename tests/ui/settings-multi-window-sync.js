// launch: --multi-window --setting welcomed=true
// Vim, sound and read mode toggled in one document window follow in every other open window,
// and an open Settings window shows the new Vim and sound switches (C5 / B8). A window that
// hears the change does not send it back.
const { ui, commands, vim } = window.writeOn;
await document.fonts.ready;

const other = async (js) => (await t.call('test.window', { index: 1, action: 'eval', js })).value;
const otherFlags = () => other('const { ui, vim } = window.writeOn; return { vim: ui.get("vim"), mode: vim.mode(), sound: ui.get("sound"), read: ui.get("read") };');

await t.call('test.multiWindow', { enabled: true });
await t.call('test.pick', { path: ['File', 'New'] });
await t.until(async () => {
  const shell = await t.call('test.shell', {});
  return shell.openWindows.length === 2 && shell.openWindows[1].ready;
}, 4000, 'a second window');
// Settings has been made, as a person with it open would have it.
t.equal((await t.call('test.settings', {})).vim, false, 'Settings shows Vim off');
t.equal((await otherFlags()).vim, false, 'the second window starts with Vim off');

// --- Vim ----------------------------------------------------------------------------------------

commands.run('vim.toggle');
await t.settle();
t.equal([ui.get('vim'), vim.mode()], [true, 'normal'], 'Vim on in the first window');
await t.until(async () => (await otherFlags()).vim === true, 3000, 'the second window to turn Vim on');
t.equal((await otherFlags()).mode, 'normal', 'the second window enters normal mode');
t.equal((await t.call('test.settings', {})).vim, true, 'Settings shows Vim on');

commands.run('vim.toggle');
await t.settle();
await t.until(async () => (await otherFlags()).vim === false, 3000, 'the second window to turn Vim off');
t.equal((await otherFlags()).mode, 'insert', 'the second window is back in insert');
t.equal((await t.call('test.settings', {})).vim, false, 'Settings shows Vim off again');

// --- sound --------------------------------------------------------------------------------------

const sound = ui.get('sound');
ui.toggle('sound');
await t.until(async () => (await otherFlags()).sound === !sound, 3000, 'the second window to follow the sound');
t.equal((await t.call('test.settings', {})).sound, !sound, 'Settings shows the sound switch changed');
ui.toggle('sound');
await t.until(async () => (await otherFlags()).sound === sound, 3000, 'the second window to follow the sound back');
t.equal((await t.call('test.settings', {})).sound, sound, 'Settings shows the sound switch back');

// --- read mode ----------------------------------------------------------------------------------

const read = ui.get('read');
ui.toggle('read');
await t.until(async () => (await otherFlags()).read === !read, 3000, 'the second window to follow read mode');
ui.toggle('read');
await t.until(async () => (await otherFlags()).read === read, 3000, 'the second window to follow read mode back');

// --- no echo ------------------------------------------------------------------------------------

// The second window turns Vim on: the first follows, and settles there (no ping-pong).
await other('window.writeOn.commands.run("vim.toggle"); return true;');
await t.until(() => ui.get('vim') === true, 3000, 'the first window to follow the second');
await t.wait(400);
t.equal([ui.get('vim'), (await otherFlags()).vim], [true, true], 'both windows stay on: the change is not echoed back');
await other('window.writeOn.commands.run("vim.toggle"); return true;');
await t.until(() => ui.get('vim') === false, 3000, 'the first window to follow Vim off');
