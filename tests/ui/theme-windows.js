// A theme, the mode and the translucent background are the app's: every open window goes
// over at once, and a window opened afterward opens in them.
const settings = (params = {}) => t.call('test.settings', params);
const other = async (js) => (await t.call('test.window', { index: 1, action: 'eval', js })).value;
const look = 'const { theme } = window.writeOn; return [theme.shown, theme.kind, theme.translucent, getComputedStyle(document.documentElement).getPropertyValue("--bg").trim()];';
const { theme } = window.writeOn;
await theme.ready;

await t.call('test.multiWindow', { enabled: true });
await t.call('test.pick', { path: ['File', 'New'] });
await t.until(async () => {
  const shell = await t.call('test.shell', {});
  return shell.openWindows.length === 2 && shell.openWindows[1].ready;
}, 4000, 'a second window');
t.equal(await other(look), ['write-on', 'dark', false, '#050a1c'], 'the second window opens as the first is');

await settings({ section: 'appearance', theme: 'gruvbox-dark' });
await t.until(() => theme.shown === 'gruvbox-dark', 3000, 'the first window in the theme');
await t.until(async () => (await other(look))[0] === 'gruvbox-dark', 3000, 'the second window in the theme');
t.equal(await other(look), ['gruvbox-dark', 'dark', false, '#282828'], 'both are in it');

await settings({ themeMode: 'light', translucent: true });
await t.until(async () => (await other(look))[1] === 'light' && (await other(look))[2], 3000, 'the second window light and translucent');
t.equal([theme.kind, theme.translucent], ['light', true], 'and the first');

// One opened now.
await t.call('test.pick', { path: ['File', 'New'] });
await t.until(async () => {
  const shell = await t.call('test.shell', {});
  return shell.openWindows.length === 3 && shell.openWindows[2].ready;
}, 4000, 'a third window');
const third = (await t.call('test.window', { index: 2, action: 'eval', js: look })).value;
t.equal(third.slice(0, 3), ['write-on-light', 'light', true], 'a window opened afterward opens in the same look');
