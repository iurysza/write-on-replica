// launch: --setting themeMode=light --setting themeLight=gruvbox-light --setting themeDark=tokyo-night
// The themes that were chosen come back at the next launch, with no flash of another.
const { theme } = window.writeOn;
await theme.ready;
t.equal([theme.chosen, theme.shown, theme.kind], ['gruvbox-light', 'gruvbox-light', 'light'], 'it opens in the light theme that was chosen');
const look = await t.call('test.look', {});
t.equal([look.theme, look.dark, look.opaque], ['gruvbox-light', false, true], 'the window too');
const shown = await t.call('test.settings', { section: 'appearance', picture: 'settings-theme-kept' });
t.equal([shown.themeMode, shown.themeList, shown.theme], ['light', 'light', 'gruvbox-light'], 'Settings shows it');
const dark = await t.call('test.settings', { themeList: 'dark' });
t.equal(dark.theme, 'tokyo-night', 'and the dark one that was chosen');
await t.snap('theme-kept');
