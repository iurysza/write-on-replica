// launch: --setting vim=true --setting vimVisualLines=true --setting read=false
// Vim wrapped-line navigation persists across relaunch.
const { editor, ui } = window.writeOn;
await document.fonts.ready;

t.equal([ui.get('vim'), ui.get('vimVisualLines')], [true, true], 'launches with Vim and vimVisualLines enabled');
t.equal((await t.call('settings.get', {})).vimVisualLines, true, 'settings keeps vimVisualLines=true');
t.equal((await t.call('test.settings', { section: 'shortcuts' })).vimVisualLines, true, 'Settings shows toggle checked');

editor.setState({
  html: `<p>${'word '.repeat(40).trim()}</p><p>Second paragraph.</p>`,
  groups: {},
  overflow: '',
});
await t.settle();
editor.focus();
editor.select({ block: 0, offset: 5 });
await t.settle();

await t.key('j');
const landed = editor.selection().start;
t.equal(landed.block, 0, 'j steps within wrapped block 0 right after relaunch');
t.assert(landed.offset > 5, 'j moved down onto the second visual line');
