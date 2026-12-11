// launch: --setting themeMode=dark --setting themeDark=gone-away --setting themeLight=../../etc
// A theme that is kept but no longer there: the app is in its own, and says nothing of it.
const { theme } = window.writeOn;
await theme.ready;
t.equal([theme.chosen, theme.shown], ['write-on', 'write-on'], 'it opens in its own dark theme');
t.equal(document.documentElement.getAttribute('style') ?? '', '', 'with the colors of the stylesheet');
const shown = await t.call('test.settings', { section: 'appearance' });
t.equal(shown.theme, 'write-on', 'Settings shows that one chosen');
t.assert(/gone-away cannot be read, so the app’s own is used\./.test(shown.themeNote), `and says the kept one cannot be read (${shown.themeNote})`);
t.equal(shown.clipped, [], 'with no word of it cut short');
const light = await t.call('test.settings', { themeMode: 'light' });
t.equal(light.theme, 'write-on-light', 'and the app’s own light one for the light look');
await t.until(() => theme.shown === 'write-on-light', 3000, 'the page goes over');
await t.snap('theme-missing-light');

// A file that is not a theme: the shell and the page turn down the same ones, so neither
// lists nor shows what the other cannot.
const { themeFrom } = await import('./dist/modules/theme.js');
const good = await (await fetch('themes/nord.json')).json();
const without = (name) => { const colors = { ...good.colors }; delete colors[name]; return { ...good, colors }; };
const files = {
  good, 'not a set': [], 'no name': { ...good, name: ' ' }, 'no kind': { ...good, kind: 'dusk' }, 'no ground': without('bg'),
  'a color that is none': { ...good, colors: { ...good.colors, text: 'navy' } }, 'a name there is none of': { ...good, colors: { ...good.colors, glow: '#ffffff' } },
};
for (const [what, holding] of Object.entries(files)) {
  const shell = (await t.call('test.theme', { holding })).theme;
  t.equal([shell, themeFrom(holding, 'x') !== null], [what === 'good', what === 'good'], `${what}: the shell and the page agree`);
}
// A theme whose file cannot be read while the app runs: the page stays in the app's own.
const { readTheme } = await import('./dist/modules/features/theme.js');
t.equal(await readTheme('no-such-theme'), null, 'a file that is not there is no theme');
