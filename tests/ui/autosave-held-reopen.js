// launch: --setting welcomed=true
// Reopening a closed held damaged-record document from File ▸ Open Recent ▸ Drafts into a
// pristine window (AppDelegate.openDraft -> DocumentWindowController.loadHeld):
// - restores bound to the original file with the real held notice (not "quit unexpectedly")
// - keeps the file on disk byte-identical on further edits
// - manual Cmd+S writes straight to the original file with no Save panel and resumes auto-save
const { editor, ui } = window.writeOn;
ui.set({ read: false });
await document.fonts.ready;

const $ = (s) => document.querySelector(s);
const tip = $('#tooltip');
const shell = () => t.call('test.shell');
const asked = async () => (await t.call('test.dialogs')).asked;
const onDisk = async (name) => (await t.call('test.readFile', { name })).text;
const menu = async (...path) => (await t.call('test.menu', { path })).items;
const base64 = (text) => btoa(String.fromCharCode(...new TextEncoder().encode(text)));

const DAMAGED =
  '# Held closed\r\n\r\nOriginal body.\r\n\r\n' +
  '<!-- write_on {"version":1,"html":"<p># Held closed</p><p><br></p><p>Original <span data-vid=\\"h3ld001\\">bo';
await t.writeFile('held-closed.md', base64(DAMAGED));

// Make window 0 non-pristine so opening held-closed.md opens in a real second window.
editor.focus();
await t.type('Temporary');
await t.until(async () => (await shell()).hasDraft, 2500, 'window 0 to become non-pristine');

await t.call('test.multiWindow', { enabled: true });
await t.call('test.dialogs', { answers: [{ open: ['held-closed.md'] }] });
await t.key('o', { ctrl: true });
await t.until(async () => {
  const s = await shell();
  return s.openWindows.length === 2 && s.openWindows[1].ready;
}, 4000, 'held-closed.md to open in window 1');

// Edit in window 1, then close window 1 on purpose via real File ▸ Close.
await t.call('test.window', {
  index: 1,
  action: 'eval',
  js: `window.writeOn.editor.focus(); window.writeOn.editor.select({ block: 2, offset: 14 }); document.execCommand('insertText', false, ' ClosedHeld.');`,
});
t.equal(await t.pick('File', 'Close'), true, 'File ▸ Close closes window 1');
await t.until(async () => (await shell()).openWindows.length === 1, 3000, 'window 1 to close');
await t.call('test.multiWindow', { enabled: false });

t.same(await onDisk('held-closed.md'), DAMAGED, 'closing leaves held-closed.md byte-identical on disk');
t.assert((await shell()).drafts.some((d) => d.file === 'held-closed.md' && d.closed && d.text.includes('ClosedHeld.')), 'closed held draft is kept in Drafts');

// Return window 0 to a pristine blank page so Open Recent ▸ Drafts exercises loadHeld in place.
editor.setState({ html: '<p><br></p>', groups: {}, overflow: '' });
await t.settle();
await t.until(async () => {
  const s = await shell();
  return !s.hasDraft && !s.dirty;
}, 3000, 'window 0 to return to pristine state');

const recentTitles = (await menu('File', 'Open Recent')).map((i) => (i.separator ? '-' : i.title));
t.assert(recentTitles.includes('held-closed'), `held-closed appears in Open Recent ▸ Drafts: ${JSON.stringify(recentTitles)}`);

// Reopen held-closed from Open Recent ▸ Drafts (exercises DocumentWindowController.loadHeld).
t.equal(await t.pick('File', 'Open Recent', 'held-closed'), true, 'pick held-closed from Open Recent ▸ Drafts');
await t.until(() => editor.getState().html.includes('ClosedHeld.'), 2500, 'held-closed draft to load in window 0');

{
  const s = await shell();
  t.equal([s.file, s.dirty, s.edited, s.problem, $('#save').classList.contains('is-on')], ['held-closed.md', true, true, 'held', true], 'loadHeld binds to held-closed.md in held state');
  t.equal(s.openWindows.length, 1, 'loaded into the pristine window in place');
  await t.until(() => Number(getComputedStyle(tip).opacity) > 0.99, 1500, 'held notice to show after reopening');
  t.assert(!tip.textContent.includes('quit unexpectedly'), `must not claim unexpected quit: ${tip.textContent}`);
  t.assert(tip.textContent.includes('Not auto-saving') && tip.textContent.includes('saved versions'), `notice gives real reason: ${tip.textContent}`);
}

// Further typing still keeps held-closed.md byte-identical on disk.
editor.focus();
editor.select({ block: 2, offset: editor.blocks[2].runs.map((r) => r.text).join('').length });
await t.settle();
await t.type(' AfterReopen.');
await t.until(async () => (await shell()).drafts.some((d) => d.file === 'held-closed.md' && !d.closed && d.text.includes('AfterReopen.')), 3000, 'edit after reopen to update draft');
t.same(await onDisk('held-closed.md'), DAMAGED, 'typing after reopen still leaves held-closed.md byte-identical');

// Manual Cmd+S writes straight to held-closed.md with NO Save panel and resumes auto-save.
const dialogsBeforeSave = (await asked()).length;
await t.chord('Cmd+S');
await t.until(async () => !(await shell()).dirty && !(await shell()).edited, 3000, 'manual Cmd+S to write straight to held-closed.md');
t.equal((await asked()).length, dialogsBeforeSave, 'Cmd+S wrote straight to held-closed.md without a Save panel');
t.assert((await onDisk('held-closed.md'))?.includes('ClosedHeld. AfterReopen.'), 'held-closed.md on disk now has the saved edits');
t.equal((await shell()).drafts.length, 0, 'draft removed after manual Save');

// Auto-save resumes as normal after manual Save.
await t.type(' Resumed.');
await t.until(async () => (await onDisk('held-closed.md'))?.includes('Resumed.') && !(await shell()).dirty, 3000, 'auto-save to resume after manual Save');
{
  const s = await shell();
  t.equal([s.file, s.dirty, s.edited, s.problem, s.drafts.length], ['held-closed.md', false, false, null, 0], 'auto-save resumed cleanly');
}
