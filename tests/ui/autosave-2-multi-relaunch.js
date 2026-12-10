// launch: --multi-window --setting welcomed=true --state build/results/ui/autosave-1-multi/state
// Two windows relaunch: both windows come back cleanly; closing the second window on purpose
// asks nothing, moves it to Open Recent ▸ Drafts, and removes it from session.json.
const { editor } = window.writeOn;
await document.fonts.ready;

const shell = () => t.call('test.shell');
const asked = async () => (await t.call('test.dialogs')).asked;
const menu = async (...path) => (await t.call('test.menu', { path })).items;

await t.until(async () => {
  const s = await shell();
  return s.openWindows.length === 2 && s.openWindows[0].ready && s.openWindows[1].ready;
}, 4000, 'both windows to restore and become ready');

{
  const s = await shell();
  t.equal(s.openWindows.map((w) => [w.file, w.title, w.dirty, w.edited]), [
    ['first.md', 'first', false, false],
    [null, 'Second Window', false, false],
  ], 'both windows come back clean with accurate titles and no edited dots');
  t.assert(editor.getState().html.includes('Base line. Tail 1.'), 'window 1 has its flushed text');
  const win2Html = (await t.call('test.window', { index: 1, action: 'eval', js: 'return window.writeOn.editor.getState().html;' })).value;
  t.assert(win2Html.includes('Untitled work kept in Drafts.'), 'window 2 has its untitled draft text');
}

// Type a last-moment edit in Window 2 and close it for real via performClose: zero dialogs, kept in Drafts!
await t.call('test.window', {
  index: 1,
  action: 'eval',
  js: `window.writeOn.editor.setState({ html: '<p># Second Window</p><p>Untitled work kept in Drafts. Closed edit.</p>', groups: {}, overflow: '' });`,
});
await t.call('test.window', { index: 1, action: 'close' });
await t.until(async () => (await shell()).openWindows.length === 1, 3000, 'window 2 to close after flushing');
t.equal((await asked()).length, 0, 'closing window 2 asked nothing');

{
  const s = await shell();
  t.equal(s.drafts.length, 1, 'closed untitled window stays in Drafts');
  t.equal(s.drafts[0].closed, true, 'marked closed so it will not auto-reopen');
  t.assert(s.drafts[0].text.includes('Closed edit.'), 'last-moment edit before close was flushed');
  t.equal(s.session?.windows.map((w) => [w.kind, w.file]), [['file', 'first.md']], 'session now lists only window 1');
  const recentTitles = (await menu('File', 'Open Recent')).map((i) => (i.separator ? '-' : i.title));
  t.assert(recentTitles.includes('Second Window'), 'closed window 2 is reachable in Open Recent ▸ Drafts');
}
