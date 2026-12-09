// launch: --setting textSize=26
// The size the text was left at comes back at the next launch.
const { textSize } = window.writeOn;
const style = getComputedStyle(document.getElementById('editor'));
t.equal([textSize.size, parseFloat(style.fontSize), parseFloat(style.lineHeight)], [26, 26, 47], 'it opens with the text as large as it was left');
t.equal((await t.call('settings.get', {})).textSize, 26, 'and nothing is written back just for having started');
t.equal((await t.call('test.settings', {})).textSize, 26, 'Settings shows it');
