// launch: --setting welcomed=true
// Auto Save failure safety:
// - file deleted underneath: keeps fallback draft, tells user non-blockingly, never prompts on quit/close
// - file changed on disk underneath: never overwrites external edit, keeps fallback draft, explicit Save resolves
// - file read-only: keeps fallback draft, tells user non-blockingly, never prompts on quit/close
const { editor, ui } = window.writeOn;
ui.set({ read: false });
await document.fonts.ready;

const $ = (s) => document.querySelector(s);
const tip = $('#tooltip');
const shell = () => t.call('test.shell');
const asked = async () => (await t.call('test.dialogs')).asked;
const onDisk = async (name) => (await t.call('test.readFile', { name })).text;
const base64 = (text) => btoa(String.fromCharCode(...new TextEncoder().encode(text)));

editor.focus();
window.writeOn.commands.run('heading.1');
await t.type('Safe File\nOriginal line.');
await t.call('test.dialogs', { answers: [{ save: 'target.md' }] });
await t.chord('Cmd+S');
await t.until(async () => (await shell()).file === 'target.md', 2500, 'target.md to be saved');

// --- 1. File deleted underneath -----------------------------------------------------------------
await t.call('test.removeFile', { name: 'target.md' });
await t.type(' After delete.');
await t.until(async () => (await shell()).problem === 'missing', 3000, 'autosave to detect deleted file');
{
  const s = await shell();
  t.equal(await onDisk('target.md'), null, 'autosave does not silently resurrect a deleted file');
  t.equal([s.dirty, s.edited, $('#save').classList.contains('is-on')], [true, true, true], 'edited dot and Save icon stay lit when file is missing');
  t.equal(s.drafts.length, 1, 'fallback copy is kept in Drafts');
  t.assert(s.drafts[0].text.includes('After delete.'), 'fallback copy holds the latest text');
  await t.until(() => Number(getComputedStyle(tip).opacity) > 0.99, 1500, 'non-blocking note to show');
  t.assert(tip.textContent.includes('moved or deleted'), `note explains missing file: ${tip.textContent}`);
  await t.snap('deleted-underneath');
}
// Quitting while missing asks NO blocking dialog!
{
  const before = (await asked()).length;
  t.equal((await t.call('test.quit')).quits, true, 'quit succeeds without blocking dialog when file is missing');
  t.equal((await asked()).length, before, 'no dialog shown on quit');
}
// Explicit Save recreates target.md and clears fallback draft and edited state.
await t.chord('Cmd+S');
await t.until(async () => !(await shell()).dirty && !(await shell()).edited, 2500, 'explicit Save to recreate target.md');
t.same(await onDisk('target.md'), '# Safe File\nOriginal line. After delete.\n', 'explicit Save wrote the file back');
t.equal((await shell()).drafts.length, 0, 'fallback copy removed once file is saved');

// --- 2. File changed on disk underneath ---------------------------------------------------------
const EXTERNAL = '# Safe File\nEdited by another tool.\n';
await t.writeFile('target.md', base64(EXTERNAL));
await t.type(' Local edit.');
await t.until(async () => (await shell()).problem === 'conflict', 3000, 'autosave to detect external change');
{
  const s = await shell();
  t.same(await onDisk('target.md'), EXTERNAL, 'autosave never overwrites external changes');
  t.equal([s.dirty, s.edited, $('#save').classList.contains('is-on')], [true, true, true], 'edited dot stays on during conflict');
  t.equal(s.drafts.length, 1, 'fallback copy holds our local edits');
  t.assert(s.drafts[0].text.includes('Local edit.'), 'fallback copy has local text');
  t.assert(tip.textContent.includes('changed outside Write On'), `note explains conflict: ${tip.textContent}`);
}
// Quitting during conflict asks NO blocking dialog.
{
  const before = (await asked()).length;
  t.equal((await t.call('test.quit')).quits, true, 'quit succeeds without blocking dialog on conflict');
  t.equal((await asked()).length, before, 'no dialog shown on quit');
  t.same(await onDisk('target.md'), EXTERNAL, 'external file still untouched');
}
// Explicit Cmd+S asks whether to replace; Save Anyway resolves conflict.
await t.call('test.dialogs', { answers: [{ changed: 'save' }] });
await t.chord('Cmd+S');
await t.until(async () => !(await shell()).dirty && !(await shell()).edited, 2500, 'Save Anyway to resolve conflict');
t.same(await onDisk('target.md'), '# Safe File\nOriginal line. After delete. Local edit.\n', 'Save Anyway wrote local edits');
t.equal((await shell()).drafts.length, 0, 'fallback draft cleared');

// --- 3. File read-only (cannot be written) ------------------------------------------------------
await t.call('test.file', { name: 'target.md', mode: '444' });
await t.type(' Readonly edit.');
await t.until(async () => (await shell()).problem === 'failed', 3000, 'autosave to detect write failure');
{
  const s = await shell();
  t.equal([s.dirty, s.edited, $('#save').classList.contains('is-on')], [true, true, true], 'edited dot stays on when write fails');
  t.equal(s.drafts.length, 1, 'fallback copy kept on write failure');
  t.assert(s.drafts[0].text.includes('Readonly edit.'), 'fallback copy holds text');
  const before = (await asked()).length;
  t.equal((await t.call('test.quit')).quits, true, 'quit succeeds without blocking dialog when read-only');
  t.equal((await asked()).length, before, 'no dialog shown on quit');
}
await t.call('test.file', { name: 'target.md', mode: '644' });
