// launch: --setting welcomed=true
// Auto Save, part one: untitled autosave, Save moving it out of Drafts, flush on focus loss
// and Mac sleep, and quitting right after a keystroke inside the debounce window with zero dialogs.
const { editor, ui } = window.writeOn;
ui.set({ read: false });
await document.fonts.ready;

const $ = (s) => document.querySelector(s);
const shell = () => t.call('test.shell');
const asked = async () => (await t.call('test.dialogs')).asked;
const onDisk = async (name) => (await t.call('test.readFile', { name })).text;

// 1. Untitled document auto-saves after debounce with no prompt and clears the edited dot.
editor.focus();
window.writeOn.commands.run('heading.1');
await t.type('First draft\nAutosaved quietly.');
await t.until(async () => {
  const s = await shell();
  return s.drafts.length === 1 && !s.dirty && !s.edited;
}, 3000, 'untitled document to autosave and clear edited state');
{
  const s = await shell();
  t.equal([s.file, s.dirty, s.edited, $('#save').classList.contains('is-on')], [null, false, false, false], 'autosaved untitled document is clean and not marked edited');
  t.equal(s.drafts[0].name, 'First draft', 'draft is stored under the heading name');
  t.assert(s.drafts[0].text.includes('Autosaved quietly.'), 'draft holds the typed text');
  t.equal((await asked()).length, 0, 'no dialog was shown');
}

// 2. Explicit Save (Cmd+S) asks for a place once, writes the file, and removes the Drafts copy.
await t.call('test.dialogs', { answers: [{ save: 'essay.md' }] });
await t.chord('Cmd+S');
await t.until(async () => (await shell()).file === 'essay.md', 2500, 'Cmd+S to save to essay.md');
{
  const s = await shell();
  t.equal([s.file, s.dirty, s.edited, s.drafts.length], ['essay.md', false, false, 0], 'now lives in essay.md and its Drafts copy is gone');
  t.same(await onDisk('essay.md'), '# First draft\nAutosaved quietly.\n', 'file on disk has the text');
  t.equal((await asked()).length, 1, 'Save panel asked once');
}

// 3. Focus loss (resignActive) flushes immediately inside the debounce window.
await t.type(' Focus.');
await t.call('test.appEvent', { name: 'resignActive' });
await t.until(async () => (await onDisk('essay.md'))?.includes('Focus.'), 1500, 'resignActive to flush to disk');
await t.until(async () => !(await shell()).dirty && !(await shell()).edited, 1500, 'edited dot to clear after flush');

// 4. Mac sleep (willSleep) flushes immediately inside the debounce window.
await t.type(' Sleep.');
await t.call('test.appEvent', { name: 'sleep' });
await t.until(async () => (await onDisk('essay.md'))?.includes('Sleep.'), 1500, 'willSleep to flush to disk');

// 5. Quit right after a keystroke (inside the debounce window): zero dialogs, keystroke on disk.
const dialogsBeforeQuit = (await asked()).length;
await t.type(' Final!');
const quit = await t.call('test.quit');
t.equal(quit.quits, true, 'quitting succeeds immediately');
t.equal((await asked()).length, dialogsBeforeQuit, 'quitting asks nothing');
t.same(await onDisk('essay.md'), '# First draft\nAutosaved quietly. Focus. Sleep. Final!\n', 'the keystroke inside debounce is flushed to disk before quit');
{
  const s = await shell();
  t.equal(s.session?.clean, true, 'session is marked clean on quit');
  t.equal(s.session?.windows.map((w) => [w.kind, w.file]), [['file', 'essay.md']], 'session records the open file');
}
