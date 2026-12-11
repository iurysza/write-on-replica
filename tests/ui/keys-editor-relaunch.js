// launch: --state build/results/ui/keys-editor/state
const { editor, ui, keys } = window.writeOn;
ui.set({ read: false });
await document.fonts.ready;

const settings = (params = {}) => t.call('test.settings', params);
const menuKey = async (title, ...path) => (await t.item(...path, title))?.key ?? null;
const rowOf = (state, cmd) => state.keysRows.find((r) => r.command === cmd) ?? null;

const file = await t.call('test.keys');
if (!file.text || !file.text.includes('Persisted across relaunch')) {
  t.assert(false, 'run keys-editor first (scripts/ui-test.sh keys-editor)');
  return;
}

t.assert(file.text.includes('// Persisted across relaunch'), 'comment survived relaunch');
t.assert(file.text.includes('"future.keep": ["F9"]'), 'unknown entry survived relaunch');

t.equal(keys.label('bold'), 'Cmd+Shift+B', 'page loaded Cmd+Shift+B for bold');
t.equal(keys.label('post'), '', 'page loaded cleared post');
t.equal(await menuKey('Bold', 'Format'), '⇧⌘B', 'menu bar shows ⇧⌘B after relaunch');
t.equal(await menuKey('Post to Twitter', 'File'), '', 'menu bar shows no key for Post to Twitter after relaunch');

editor.setState({ html: '<p>Relaunched word here.</p>', groups: {}, overflow: '' });
await t.settle();
editor.focus();
editor.select({ block: 0, offset: 12 });
await t.settle();
await t.key('b', { meta: true, shift: true });
t.equal(editor.getState().html, '<p>Relaunched <strong>word</strong> here.</p>', 'Cmd+Shift+B bolds after relaunch');

let shown = await settings({ section: 'shortcuts', keysScope: 'global' });
t.equal(shown.keysHasModeTabs, false, 'Settings has no Vim mode tabs after relaunch');
t.equal(rowOf(shown, 'bold')?.keys, ['Cmd+Shift+B'], 'Settings shows bold = Cmd+Shift+B');
t.equal(rowOf(shown, 'bold')?.custom, true, 'bold marked custom');
t.equal(rowOf(shown, 'post')?.keys, [], 'Settings shows post cleared');
t.equal(shown.keysCanResetAll, true, 'Reset All enabled');
t.equal(keys.keymap.keysIn('normal', 'vim.left'), ['q'], 'keymap still loads legacy modes.normal override from keybindings.json');
t.equal(shown.shown, false, 'all without a window on the screen');
