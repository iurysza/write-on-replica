// launch: --multi-window --setting welcomed=true --state build/results/ui/autosave-1-close-quit/state
// Relaunch after Cmd+W then Cmd+Q: only the open window comes back; the closed untitled window
// does not auto-reopen and stays reachable in File ▸ Open Recent ▸ Drafts.
const { editor } = window.writeOn;
await document.fonts.ready;

const shell = () => t.call('test.shell');
const menu = async (...path) => (await t.call('test.menu', { path })).items;

const s = await shell();
t.equal(s.openWindows.length, 1, 'closed window did not come back on launch');
t.equal(s.openWindows.map((w) => [w.title, w.dirty, w.edited]), [['Stays Open', false, false]], 'open window restored cleanly');
t.assert(editor.getState().html.includes('Keep me.'), 'open window text intact');

const recentTitles = (await menu('File', 'Open Recent')).map((i) => (i.separator ? '-' : i.title));
t.assert(recentTitles.includes('Closed Before Quit'), 'closed untitled window stays reachable in Open Recent ▸ Drafts');
