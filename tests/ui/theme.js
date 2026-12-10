// The themes: chosen in Settings ▸ Appearance, one for the light look and one for the dark,
// and the window, the page and Settings all go over at once.
const settings = (params = {}) => t.call('test.settings', params);
const { theme } = window.writeOn;
const root = getComputedStyle(document.documentElement);
const ground = () => root.getPropertyValue('--bg').trim().toLowerCase();
const settled = async (id) => {
  await t.until(() => theme.shown === id, 3000, `the page is in ${id}`);
  await t.call('test.presented', {});
};

// Nothing chosen: the app is as it always was.
await theme.ready;
t.equal([theme.chosen, theme.shown, theme.kind, theme.translucent], ['write-on', 'write-on', 'dark', false], 'it opens in its own dark theme');
t.equal(document.documentElement.getAttribute('style') ?? '', '', 'with no color set over those of the stylesheet');
const first = await t.call('test.look', {});
t.equal([first.theme, first.opaque, first.blur, first.ground], ['write-on', true, false, ground()], 'the window is opaque, in the same ground as the page');

const shown = await settings({ section: 'appearance' });
t.equal(shown.themeModes, ['Light', 'Dark', 'Match system'], 'Settings offers light, dark and as the system is');
t.equal([shown.themeMode, shown.themeList, shown.theme], ['dark', 'dark', 'write-on'], 'and shows the dark themes, the app’s own chosen');
t.assert(shown.themes.length >= 3 && shown.themes[0] === 'write-on', 'the app’s own comes first');
t.assert(shown.keyReachable.includes('Colors') && shown.keyReachable.includes('Theme'), `Tab reaches the theme controls (${shown.keyReachable.join(', ')})`);
await t.snap('theme-usual');

// A dark theme, by a click.
const nord = await settings({ theme: 'nord', picture: 'settings-theme-nord' });
t.equal(nord.theme, 'nord', 'a click chooses a theme');
await settled('nord');
t.equal(ground(), '#2e3440', 'the page is in its colors');
t.equal((await t.call('test.look', {})).ground, '#2e3440', 'and so is the window');
t.equal((await t.call('settings.get', {})).themeDark, 'nord', 'it is kept');
await t.snap('theme-nord');

// The arrows, the grid having the keyboard.
const byKey = await settings({ themeKey: 'home' });
t.equal(byKey.theme, 'write-on', 'Home goes to the first');
const next = await settings({ themeKey: 'right' });
t.equal(next.theme, next.themes[1], 'and the right arrow to the next');
await settings({ theme: 'nord' });
await settled('nord');

// The light list: choosing there changes nothing on screen, the app being in its dark look.
const light = await settings({ themeList: 'light' });
t.equal([light.themeList, light.theme], ['light', 'write-on-light'], 'the light themes are listed apart, the app’s own chosen');
t.assert(light.themes.length >= 3, 'three of them at least');
await settings({ theme: 'solarized-light' });
t.equal(theme.chosen, 'nord', 'the page stays in the dark theme');

// Light.
const inLight = await settings({ themeMode: 'light', picture: 'settings-theme-light' });
t.equal([inLight.themeMode, inLight.themeList, inLight.theme], ['light', 'light', 'solarized-light'], 'in the light look the light theme is the one');
await settled('solarized-light');
const lit = await t.call('test.look', {});
t.equal([theme.kind, lit.dark, lit.ground], ['light', false, ground()], 'the window and its buttons are light');
await t.snap('theme-solarized-light');

// Match system.
await settings({ systemDark: true, themeMode: 'system' });
await settled('nord');
await settings({ systemDark: false });
await settled('solarized-light');
const matched = await settings({ picture: 'settings-theme-system' });
t.assert(/Light: Solarized Light · Dark: Nord\. Light is on screen now\./.test(matched.themeNote), `Settings says which is which (${matched.themeNote})`);
t.equal(matched.clipped, [], 'no word of it is cut short');

// Every theme, for the eye: the page with a mark, a selection and ghosted text in it.
for (const list of ['dark', 'light']) {
  await settings({ themeMode: list });
  const { themes } = await settings({ themeList: list });
  for (const id of themes) {
    const one = await settings({ theme: id, picture: `settings-${id}` });
    t.equal(one.clipped, [], `nothing is cut short in ${id}`);
    await settled(id);
    t.equal((await t.call('test.look', {})).ground, ground(), `the window is in the ground of ${id}`);
    await t.snap(`page-${id}`);
  }
}
