// launch: --multi-window --setting welcomed=true
const { editor, ui } = window.writeOn;
ui.set({ read: false });
await document.fonts.ready;

const shell = () => t.call('test.shell');
const asked = async () => (await t.call('test.dialogs')).asked;
const onDisk = async (name) => (await t.call('test.readFile', { name })).text;

editor.focus();
window.writeOn.commands.run('heading.1');
await t.type('First Window\nBase line.');
await t.call('test.dialogs', { answers: [{ save: 'first.md' }] });
await t.chord('Cmd+S');
await t.until(async () => (await shell()).file === 'first.md', 2500, 'window 1 to save to first.md');

await t.chord('Cmd+N');
await t.until(async () => {
  const s = await shell();
  return s.openWindows.length === 2 && s.openWindows[1].ready;
}, 4000, 'second window to open and become ready');

await t.call('test.window', {
  index: 1,
  action: 'eval',
  js: `window.writeOn.editor.setState({ html: '<p># Second Window</p><p>Untitled work kept in Drafts.</p>', groups: {}, overflow: '' });`,
});

await t.type(' Tail 1.');
const dialogsBefore = (await asked()).length;
t.equal((await t.call('test.quit')).quits, true, 'quit with two windows succeeds immediately');
t.equal((await asked()).length, dialogsBefore, 'no dialogs on quit');

t.same(await onDisk('first.md'), '# First Window\nBase line. Tail 1.\n', 'window 1 flushed to first.md');
{
  const s = await shell();
  t.equal(s.drafts.length, 1, 'window 2 saved to Drafts');
  t.equal([s.drafts[0].name, s.drafts[0].closed], ['Second Window', false], 'window 2 draft is open');
  t.assert(s.drafts[0].text.includes('Untitled work kept in Drafts.'), 'window 2 text is persisted');
  t.equal(s.session?.clean, true, 'clean session recorded');
  t.equal(s.session?.windows.map((w) => w.kind), ['file', 'draft'], 'session lists both windows in order');
}
