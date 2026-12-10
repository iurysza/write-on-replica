// launch: --setting welcomed=true --state build/results/ui/autosave-1-damaged/state
// Damaged write_on record, part two:
// - edits from before quit are restored on relaunch while damaged.md stays untouched on disk
// - manual Save writes the file and resumes normal auto-save afterward
const { editor, ui } = window.writeOn;
ui.set({ read: false });
await document.fonts.ready;

const $ = (s) => document.querySelector(s);
const shell = () => t.call('test.shell');
const onDisk = async (name) => (await t.call('test.readFile', { name })).text;
const base64 = (text) => btoa(String.fromCharCode(...new TextEncoder().encode(text)));

const DAMAGED =
  '# Half a record\r\n\r\nThe text is all here.\r\n\r\n' +
  '<!-- write_on {"version":1,"html":"<p># Half a record</p><p><br></p><p>The text is all <span data-vid=\\"cutsh0rt\\">he';

// 1. Edits from part one are restored on relaunch, and damaged.md on disk is still untouched.
t.assert(editor.getState().html.includes('Edit1. Focus. Close. Quit.'), 'all edits restored on relaunch');
t.same(await onDisk('../autosave-1-damaged/damaged.md'), DAMAGED, 'damaged.md on disk is still byte-identical after relaunch');
{
  const s = await shell();
  t.equal([s.dirty, s.edited, $('#save').classList.contains('is-on')], [true, true, true], 'restored edits remain marked edited until saved');
}

// 2. Open a fresh damaged file directly, verify edits hold, then manual Cmd+S writes it and resumes auto-save.
const DAMAGED2 =
  '# Second damaged\n\nBody line.\n\n' +
  '<!-- write_on {"version":1,"html":"<p># Second damaged</p><p><br></p><p>Body <span data-vid=\\"br0ken\\">li';
await t.writeFile('damaged2.md', base64(DAMAGED2));
// Save recovered draft first so this window becomes file-backed, then open damaged2.md cleanly via a fresh file flow.
await t.call('test.dialogs', { answers: [{ save: 'recovered.md' }] });
await t.chord('Cmd+S');
await t.until(async () => (await shell()).file === 'recovered.md' && !(await shell()).dirty, 2500, 'recovered draft to save');
t.same(await onDisk('../autosave-1-damaged/damaged.md'), DAMAGED, 'original damaged.md still byte-identical');
// Now test manual Save directly on damaged2.md using a pristine second window or loading via Open:
// Open damaged2.md in a real second window and test manual Save + resumed auto-save in it.
await t.call('test.multiWindow', { enabled: true });
await t.call('test.dialogs', { answers: [{ open: ['damaged2.md'] }] });
await t.key('o', { ctrl: true });
await t.until(async () => {
  const s = await shell();
  return s.openWindows.length === 2 && s.openWindows[1].ready;
}, 4000, 'damaged2.md to open in window 2');

await t.call('test.window', {
  index: 1,
  action: 'eval',
  js: `window.writeOn.editor.focus(); window.writeOn.editor.select({ block: 2, offset: 10 }); document.execCommand('insertText', false, ' Hand.');`,
});
await t.until(async () => (await shell()).drafts.some((d) => d.text.includes('Hand.')), 3000, 'window 2 edit to go to Drafts');
t.same(await onDisk('damaged2.md'), DAMAGED2, 'damaged2.md stays byte-identical before manual Save');

// Manual Save (Cmd+S) writes damaged2.md directly and clears the draft.
await t.call('test.window', { index: 1, action: 'eval', js: `window.writeOn.commands.run('save');` });
await t.until(async () => (await onDisk('damaged2.md'))?.includes('Hand.') && !(await shell()).openWindows[1].dirty, 3000, 'manual Save to write damaged2.md');
t.equal((await shell()).drafts.length, 0, 'draft removed after manual Save');

// After manual Save, auto-save resumes as normal!
await t.call('test.window', {
  index: 1,
  action: 'eval',
  js: `window.writeOn.editor.focus(); document.execCommand('insertText', false, ' Resumed.');`,
});
await t.until(async () => (await onDisk('damaged2.md'))?.includes('Resumed.') && !(await shell()).openWindows[1].dirty, 3000, 'auto-save to resume after manual Save');
{
  const s = await shell();
  t.equal([s.openWindows[1].dirty, s.openWindows[1].edited, s.drafts.length], [false, false, 0], 'auto-save resumed cleanly with no edited dot and no drafts');
}
await t.call('test.multiWindow', { enabled: false });
