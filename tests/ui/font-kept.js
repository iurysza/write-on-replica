// launch: --setting font=Charter --setting textSize=24
// The font the text was left in comes back at the next launch.
const { font } = window.writeOn;
await document.fonts.ready;
const style = getComputedStyle(document.getElementById('editor'));
t.equal([font.chosen, font.shown], ['Charter', 'Charter'], 'it opens with the text in the font it was left in');
t.equal([style.fontFamily.split(',')[0].replace(/"/g, ''), parseFloat(style.fontSize)], ['Charter', 24], 'the piece is set in it, at the size it was left');
t.equal((await t.call('settings.get', {})).font, 'Charter', 'and nothing is written back just for having started');
const shown = await t.call('test.settings', { section: 'appearance', picture: 'settings-font-kept' });
t.equal([shown.font, shown.textSize], ['Charter', 24], 'Settings shows it');
await t.snap('font-kept');
