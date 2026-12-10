// launch: --setting themeMode=dark --setting themeDark=gone-away --setting themeLight=../../etc
// A theme that is kept but no longer there: the app is in its own, and says nothing of it.
const { theme } = window.writeOn;
await theme.ready;
t.equal([theme.chosen, theme.shown], ['write-on', 'write-on'], 'it opens in its own dark theme');
t.equal(document.documentElement.getAttribute('style') ?? '', '', 'with the colors of the stylesheet');
const shown = await t.call('test.settings', { section: 'appearance' });
t.equal(shown.theme, 'write-on', 'Settings shows that one chosen');
const light = await t.call('test.settings', { themeMode: 'light' });
t.equal(light.theme, 'write-on-light', 'and the app’s own light one for the light look');
await t.until(() => theme.shown === 'write-on-light', 3000, 'the page goes over');
await t.snap('theme-missing-light');
