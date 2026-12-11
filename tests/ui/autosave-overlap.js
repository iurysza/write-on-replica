// launch: --setting welcomed=true
// Overlapping writes against an in-flight autosave (held deterministically on FileStore.ioQueue
// with test.holdIO): Close, focus loss, Cmd+S and Save As must never see a false "changed outside
// Write On" conflict or lose the latest words.
const { editor, ui, native, commands } = window.writeOn;
const { serialize } = await import('./dist/modules/doc/format.js');
ui.set({ read: false });
await document.fonts.ready;

const shell = () => t.call('test.shell');
const asked = async () => (await t.call('test.dialogs')).asked;
const onDisk = async (name) => (await t.call('test.readFile', { name })).text;
const asIs = () => serialize(editor.getState());

editor.focus();
await t.type('# Overlap\nBase.');
await t.call('test.dialogs', { answers: [{ save: 'overlap.md' }] });
await t.chord('Cmd+S');
await t.until(async () => (await shell()).file === 'overlap.md' && !(await shell()).dirty, 2500, 'initial save');

// --- 1. Close overlapping an in-flight autosave --------------------------------------------------
{
  await t.insert(' one');
  const older = asIs();
  // The page's own revision for this text, as doc.state told the shell (read before holding I/O).
  const rev = (await shell()).revision;
  await t.call('test.holdIO', { hold: true });
  const inflight = native.call('doc.autosave', { text: older, name: 'Overlap', empty: false, pristine: false, revision: rev });
  await t.insert(' CLOSE_LAST');
  const newest = asIs();
  const closing = t.call('test.close');
  await t.call('test.holdIO', { hold: false });
  await Promise.all([inflight, closing]);
  const s = await shell();
  t.same(await onDisk('overlap.md'), newest, 'close writes the latest words to overlap.md');
  t.equal([s.problem, s.drafts.length], [null, 0], 'no false conflict and no fallback draft on close overlap');
}

// --- 2. Focus loss (resignActive) overlapping an in-flight autosave ------------------------------
{
  await t.insert(' two');
  const older = asIs();
  // The page's own revision for this text, as doc.state told the shell (read before holding I/O).
  const rev = (await shell()).revision;
  await t.call('test.holdIO', { hold: true });
  const inflight = native.call('doc.autosave', { text: older, name: 'Overlap', empty: false, pristine: false, revision: rev });
  await t.insert(' FOCUS_LAST');
  const newest = asIs();
  await t.call('test.appEvent', { name: 'resignActive' });
  await t.call('test.holdIO', { hold: false });
  await inflight;
  await t.until(async () => (await onDisk('overlap.md')) === newest && !(await shell()).dirty, 2500, 'focus-loss flush to finish');
  const s = await shell();
  t.equal([s.problem, s.dirty, s.edited, s.drafts.length], [null, false, false, 0], 'no false conflict on focus-loss overlap');
}

// --- 3. Cmd+S overlapping an in-flight autosave --------------------------------------------------
{
  const dialogsBefore = (await asked()).length;
  await t.call('test.dialogs', { answers: [{ changed: 'cancel' }] });
  await t.insert(' three');
  const older = asIs();
  // The page's own revision for this text, as doc.state told the shell (read before holding I/O).
  const rev = (await shell()).revision;
  await t.call('test.holdIO', { hold: true });
  const inflight = native.call('doc.autosave', { text: older, name: 'Overlap', empty: false, pristine: false, revision: rev });
  await t.insert(' SAVE_LAST');
  const newest = asIs();
  commands.run('save');
  await t.call('test.holdIO', { hold: false });
  await inflight;
  await t.until(async () => (await onDisk('overlap.md')) === newest && !(await shell()).dirty, 2500, 'Cmd+S to finish cleanly');
  const s = await shell();
  t.equal((await asked()).length, dialogsBefore, 'Cmd+S during in-flight autosave shows no false conflict alert');
  t.equal([s.problem, s.dirty, s.edited, s.drafts.length], [null, false, false, 0], 'clean state after Cmd+S overlap');
}

// --- 4. Save As overlapping an in-flight autosave ------------------------------------------------
{
  await t.call('test.dialogs', { answers: [{ save: 'other.md' }] });
  const dialogsBefore = (await asked()).length;
  await t.insert(' four');
  const older = asIs();
  // The page's own revision for this text, as doc.state told the shell (read before holding I/O).
  const rev = (await shell()).revision;
  await t.call('test.holdIO', { hold: true });
  const inflight = native.call('doc.autosave', { text: older, name: 'Overlap', empty: false, pristine: false, revision: rev });
  await t.insert(' SAVEAS_LAST');
  const savedAs = asIs();
  commands.run('save-as');
  await t.until(async () => (await asked()).length === dialogsBefore + 1, 1500, 'Save As panel to be asked');
  await t.call('test.holdIO', { hold: false });
  await inflight;
  await t.until(async () => (await shell()).file === 'other.md' && !(await shell()).dirty, 2500, 'Save As to switch to other.md');
  t.same(await onDisk('other.md'), savedAs, 'other.md has the Save As text');

  // Next edit in other.md must autosave cleanly without a stale knownText conflict from overlap.md.
  await t.insert(' AFTER_SAVEAS');
  const finalText = asIs();
  await t.call('test.appEvent', { name: 'resignActive' });
  await t.until(async () => (await onDisk('other.md')) === finalText && !(await shell()).dirty, 2500, 'next edit in other.md to autosave cleanly');
  const s = await shell();
  t.equal([s.file, s.problem, s.dirty, s.edited, s.drafts.length], ['other.md', null, false, false, 0], 'no false conflict after Save As overlap');
}
