// launch: --setting welcomed=true --state build/results/ui/autosave-1-damaged/state
// Damaged write_on record, part two:
// - after a clean quit and relaunch, edits are restored while damaged.md stays untouched on disk
// - the notice states the real reason (not "quit unexpectedly")
// - further edits stay held in Drafts without touching damaged.md
// - manual Cmd+S writes straight to damaged.md without opening a Save panel, and auto-save resumes
const { editor, ui } = window.writeOn;
ui.set({ read: false });
await document.fonts.ready;

const $ = (s) => document.querySelector(s);
const tip = $('#tooltip');
const shell = () => t.call('test.shell');
const asked = async () => (await t.call('test.dialogs')).asked;
const onDisk = async (name) => (await t.call('test.readFile', { name })).text;

const DAMAGED =
  '# Half a record\r\n\r\nThe text is all here.\r\n\r\n' +
  '<!-- write_on {"version":1,"html":"<p># Half a record</p><p><br></p><p>The text is all <span data-vid=\\"cutsh0rt\\">he';

// 1. Edits from part one are restored on relaunch, bound to damaged.md, while disk stays byte-identical.
t.assert(editor.getState().html.includes('Edit1. Focus. Close. Quit.'), 'all edits restored on relaunch');
t.same(await onDisk('../autosave-1-damaged/damaged.md'), DAMAGED, 'damaged.md on disk is still byte-identical after relaunch');
{
  const s = await shell();
  t.equal([s.file, s.dirty, s.edited, s.problem, $('#save').classList.contains('is-on')], ['damaged.md', true, true, 'held', true], 'relaunch stays bound to damaged.md in held state');
  await t.until(() => Number(getComputedStyle(tip).opacity) > 0.99, 1500, 'held notice to show on relaunch');
  t.assert(!tip.textContent.includes('quit unexpectedly'), `must not claim unexpected quit: ${tip.textContent}`);
  t.assert(tip.textContent.includes('Not auto-saving') && tip.textContent.includes('saved versions'), `notice gives real reason on relaunch: ${tip.textContent}`);
  await t.snap('damaged-relaunch');
}

// 2. Typing after relaunch STILL keeps damaged.md byte-identical and updates the draft.
editor.focus();
editor.select({ block: 2, offset: editor.blocks[2].runs.map((r) => r.text).join('').length });
await t.settle();
await t.type(' AfterRelaunch.');
await t.until(async () => (await shell()).drafts[0]?.text.includes('AfterRelaunch.'), 3000, 'post-relaunch edit to go to Drafts');
t.same(await onDisk('../autosave-1-damaged/damaged.md'), DAMAGED, 'post-relaunch typing still leaves damaged.md byte-identical');

// 3. Manual Cmd+S writes straight to damaged.md with NO Save panel, and removes the draft.
await t.chord('Cmd+S');
await t.until(async () => !(await shell()).dirty && !(await shell()).edited, 3000, 'manual Cmd+S to write straight to damaged.md');
t.equal((await asked()).length, 0, 'Cmd+S wrote straight to damaged.md without opening a Save panel');
{
  const s = await shell();
  t.equal([s.file, s.problem, s.drafts.length, $('#save').classList.contains('is-on')], ['damaged.md', null, 0, false], 'held state and draft cleared after manual Save');
  const saved = await onDisk('../autosave-1-damaged/damaged.md');
  t.assert(saved?.includes('Edit1. Focus. Close. Quit. AfterRelaunch.'), 'damaged.md on disk now has all saved edits');
}

// 4. After manual Save, auto-save resumes as normal on damaged.md.
await t.type(' Resumed.');
await t.until(async () => (await onDisk('../autosave-1-damaged/damaged.md'))?.includes('Resumed.') && !(await shell()).dirty, 3000, 'auto-save to resume after manual Save');
{
  const s = await shell();
  t.equal([s.file, s.dirty, s.edited, s.problem, s.drafts.length], ['damaged.md', false, false, null, 0], 'auto-save resumed cleanly with no edited dot and no drafts');
}
