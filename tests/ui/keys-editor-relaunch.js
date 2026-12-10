// launch: --state build/results/ui/keys-editor/state
// Relaunch after editing shortcuts in Settings ▸ Shortcuts: keybindings.json written by
// keys-editor.js is the single source of truth, so the app comes back with the exact same
// keys in the page, the menu bar and Settings, with comments and unknown entries intact.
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

// Comments and unknown entries survived the round trip and relaunch.
t.assert(file.text.includes('// Persisted across relaunch'), 'comment survived relaunch');
t.assert(file.text.includes('"future.keep": ["F9"]'), 'unknown entry survived relaunch');

// Menu bar and page reflect the persisted shortcuts immediately.
t.equal(keys.label('bold'), 'Cmd+Shift+B', 'page loaded Cmd+Shift+B for bold');
t.equal(keys.label('post'), '', 'page loaded cleared post');
t.equal(await menuKey('Bold', 'Format'), '⇧⌘B', 'menu bar shows ⇧⌘B after relaunch');
t.equal(await menuKey('Post to X', 'File'), '', 'menu bar shows no key for Post to X after relaunch');

// Pressing the new key works in the relaunched window.
editor.setState({ html: '<p>Relaunched word here.</p>', groups: {}, overflow: '' });
await t.settle();
editor.focus();
editor.select({ block: 0, offset: 12 });
await t.settle();
await t.key('b', { meta: true, shift: true });
t.equal(editor.getState().html, '<p>Relaunched <strong>word</strong> here.</p>', 'Cmd+Shift+B bolds after relaunch');

// Settings ▸ Shortcuts shows the persisted custom Global keys (no Vim mode tabs), while
// the keymap engine stays backwards-compatible with hand-edited modes in keybindings.json.
let shown = await settings({ section: 'shortcuts', keysScope: 'global' });
t.equal(shown.keysHasModeTabs, false, 'Settings has no Vim mode tabs after relaunch');
t.equal(rowOf(shown, 'bold')?.keys, ['Cmd+Shift+B'], 'Settings shows bold = Cmd+Shift+B');
t.equal(rowOf(shown, 'bold')?.custom, true, 'bold marked custom');
t.equal(rowOf(shown, 'post')?.keys, [], 'Settings shows post cleared');
t.equal(shown.keysCanResetAll, true, 'Reset All enabled');
t.equal(keys.keymap.keysIn('normal', 'vim.left'), ['q'], 'keymap still loads legacy modes.normal override from keybindings.json');
t.equal(shown.shown, false, 'all without a window on the screen');
