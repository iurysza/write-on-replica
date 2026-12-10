// launch: --setting textWidth=wide
// The column width left in Settings comes back at the next launch.
const { textWidth } = window.writeOn;
await document.fonts.ready;
await t.settle();

t.equal(textWidth.width, 'wide', 'opens with the saved textWidth');
t.near(document.getElementById('page').getBoundingClientRect().width, 920, 0.5, 'page column is 920px wide on launch');
t.equal((await t.call('settings.get', {})).textWidth, 'wide', 'settings keeps wide');
t.equal((await t.call('test.settings', { section: 'appearance' })).textWidth, 'wide', 'Settings shows wide selected');
