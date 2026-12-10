// launch: --setting welcomed=true
// Damaged write_on record, part one: when a file's saved versions cannot be read on open,
// auto-save must leave the file on disk byte-identical on typing, focus loss, close and quit,
// keep edits in Drafts with no blocking prompts, and tell the user plainly.
const { editor, ui } = window.writeOn;
ui.set({ read: false });
await document.fonts.ready;

const $ = (s) => document.querySelector(s);
const tip = $('#tooltip');
const shell = () => t.call('test.shell');
const asked = async () => (await t.call('test.dialogs')).asked;
const onDisk = async (name) => (await t.call('test.readFile', { name })).text;
const base64 = (text) => btoa(String.fromCharCode(...new TextEncoder().encode(text)));

const DAMAGED =
  '# Half a record\r\n\r\nThe text is all here.\r\n\r\n' +
  '<!-- write_on {"version":1,"html":"<p># Half a record</p><p><br></p><p>The text is all <span data-vid=\\"cutsh0rt\\">he';
await t.writeFile('damaged.md', base64(DAMAGED));
await t.call('test.dialogs', { answers: [{ open: ['damaged.md'] }] });
await t.key('o', { ctrl: true });
await t.until(() => editor.getState().html.includes('Half a record'), 2500, 'damaged.md to open');

await t.until(() => Number(getComputedStyle(tip).opacity) > 0.99, 1500, 'open notice to show');
t.assert(tip.textContent.toLowerCase().includes('auto-save'), `open notice explains auto-save is off: ${tip.textContent}`);
t.same(await onDisk('damaged.md'), DAMAGED, 'opening leaves damaged.md byte-identical');
const dialogsAfterOpen = (await asked()).length;

// 1. Keystroke + debounce: file stays byte-identical, edits kept in Drafts, user told plainly.
editor.focus();
editor.select({ block: 2, offset: 21 });
await t.settle();
await t.type(' Edit1.');
await t.until(async () => (await shell()).problem === 'held', 3000, 'autosave to hold writes to damaged.md');
{
  const s = await shell();
  t.same(await onDisk('damaged.md'), DAMAGED, 'typing + debounce leaves damaged.md byte-identical');
  t.equal([s.dirty, s.edited, $('#save').classList.contains('is-on')], [true, true, true], 'edited dot and Save icon stay lit');
  t.equal(s.drafts.length, 1, 'edits kept in Drafts');
  t.assert(s.drafts[0].text.includes('Edit1.'), 'draft holds Edit1');
  await t.until(() => Number(getComputedStyle(tip).opacity) > 0.99, 1500, 'held autosave notice to show');
  t.assert(tip.textContent.includes('Not auto-saving') && tip.textContent.includes('saved versions'), `notice explains why not auto-saving: ${tip.textContent}`);
  t.equal((await asked()).length, dialogsAfterOpen, 'no blocking dialog');
  await t.snap('damaged-held');
}

// 2. Focus loss (resignActive): file stays byte-identical, draft updated.
await t.type(' Focus.');
await t.call('test.appEvent', { name: 'resignActive' });
await t.until(async () => (await shell()).drafts[0]?.text.includes('Focus.'), 2000, 'focus loss to flush draft');
t.same(await onDisk('damaged.md'), DAMAGED, 'focus loss leaves damaged.md byte-identical');
t.equal((await asked()).length, dialogsAfterOpen, 'no dialog on focus loss');

// 3. Window close (Cmd+W / test.close): file stays byte-identical, no dialog, draft holds edit.
await t.type(' Close.');
t.equal((await t.call('test.close')).closes, true, 'close succeeds with no dialog');
t.equal((await asked()).length, dialogsAfterOpen, 'no dialog on close');
t.same(await onDisk('damaged.md'), DAMAGED, 'close leaves damaged.md byte-identical');
t.assert((await shell()).drafts[0]?.text.includes('Close.'), 'draft holds pre-close edit');

// 4. Quit (Cmd+Q / test.quit): file stays byte-identical, no dialog, draft kept open for relaunch.
await t.type(' Quit.');
t.equal((await t.call('test.quit')).quits, true, 'quit succeeds with no dialog');
t.equal((await asked()).length, dialogsAfterOpen, 'no dialog on quit');
t.same(await onDisk('damaged.md'), DAMAGED, 'quit leaves damaged.md byte-identical');
{
  const s = await shell();
  t.equal(s.drafts.length, 1, 'draft remains for relaunch');
  t.equal(s.drafts[0].closed, false, 'quit keeps draft open for relaunch');
  t.assert(s.drafts[0].text.includes('Quit.'), 'draft holds last keystroke before quit');
}
