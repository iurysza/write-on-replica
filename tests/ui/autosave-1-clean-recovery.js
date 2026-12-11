// launch: --multi-window --setting welcomed=true
// Clean recovery, part one (M3, M4). An older write landing never makes the window look clean
// while a newer edit waits (Finding 6). A conflict leaves a fallback draft, and a clean quit
// records the session as clean (Finding 13). A window whose page never answers its close, closed
// with Discard, marks its draft closed so the next launch leaves it alone (Finding 12).
// Part two is autosave-2-clean-recovery-relaunch.js, which starts from this run's state.
const { editor, ui } = window.writeOn;
ui.set({ read: false });
await document.fonts.ready;

const shell = (light = false) => t.call('test.shell', { light });
const onDisk = async (name) => (await t.call('test.readFile', { name })).text;
const base64 = (text) => btoa(String.fromCharCode(...new TextEncoder().encode(text)));
const inWindow = (index, js) => t.call('test.window', { index, action: 'eval', js });

editor.focus();
window.writeOn.commands.run('heading.1');
await t.type('Target\nBase.');
await t.call('test.dialogs', { answers: [{ save: 'target.md' }] });
await t.chord('Cmd+S');
await t.until(async () => !(await shell()).dirty && (await shell()).file === 'target.md', 2500, 'target.md to be saved');

// --- Finding 6: an older write finishing while a newer edit waits ------------------------------
await t.type(' Edit A.');
const revA = (await shell(true)).revision;
await t.call('test.holdIO', { hold: true });
// Let the debounce send A; its write waits on the held queue.
await t.wait(1000);
await t.type(' Edit B.');
const revB = (await shell(true)).revision;
t.assert(revB > revA, `B is newer than A (${revA} < ${revB})`);
await t.call('test.holdIO', { hold: false });
const seen = [];
await t.until(async () => {
  const s = await shell(true);
  seen.push([s.persistedRevision, s.dirty]);
  return !s.dirty && s.persistedRevision >= revB;
}, 5000, 'the window to settle clean after B is written');
t.equal(seen.filter(([persisted, dirty]) => !dirty && persisted < revB).length, 0, `never clean before B is on disk (${JSON.stringify(seen.slice(0, 8))})`);
t.same(await onDisk('target.md'), '# Target\nBase. Edit A. Edit B.\n', 'both edits are on disk');

// --- Finding 13: a conflict leaves a fallback draft --------------------------------------------
const EXTERNAL = '# Target\nChanged by another tool.\n';
await t.writeFile('target.md', base64(EXTERNAL));
await t.type(' Local edit.');
await t.until(async () => (await shell()).problem === 'conflict', 3000, 'autosave to see the conflict');
{
  const s = await shell();
  t.same(await onDisk('target.md'), EXTERNAL, 'the other tool\'s text is left alone');
  t.equal(s.drafts.filter((d) => d.file === 'target.md').length, 1, 'the local edits are kept in a fallback draft');
}

// --- Finding 12: Discard on a page that never answers its close ---------------------------------
await t.chord('Cmd+N');
await t.until(async () => {
  const s = await shell();
  return s.openWindows.length === 2 && s.openWindows[1].ready;
}, 4000, 'second window to open and become ready');
await inWindow(1, `window.writeOn.editor.setState({ html: '<p># Stuck</p><p>Kept in Drafts.</p>', groups: {}, overflow: '' });`);
await t.until(async () => (await shell()).drafts.some((d) => d.name === 'Stuck' && !d.closed), 5000, 'the untitled window to autosave its draft');
await inWindow(1, `
  const real = window.__writeon.answer;
  window.__writeon.answer = (question, params) =>
    question === 'flush' && params && params.closing ? new Promise(() => {}) : real(question, params);
`);
// An edit the draft does not have yet, so the close owes the page an answer.
await inWindow(1, `
  const { editor } = window.writeOn;
  const last = editor.blocks.length - 1;
  editor.select({ block: last, offset: editor.blocks[last].runs.map((r) => r.text).join('').length });
  document.execCommand('insertText', false, ' Never flushed.');
`);
await t.until(async () => (await shell(true)).openWindows[1].dirty, 2000, 'the shell to hear of the unflushed edit');
await t.call('test.dialogs', { answers: [{ unresponsive: 'discard' }] });
await t.call('test.window', { index: 1, action: 'close' });
await t.until(async () => (await shell()).openWindows.length === 1, 5000, 'the stuck window to close after Discard');
t.equal((await t.call('test.dialogs')).asked.filter((q) => q.kind === 'unresponsive').length, 1, 'the person was asked once');
await t.until(async () => (await shell()).drafts.find((d) => d.name === 'Stuck')?.closed === true, 2000, 'its draft to be marked closed');
t.equal((await shell()).session?.windows.map((w) => w.kind), ['file'], 'the session no longer lists it');

// --- Clean quit ---------------------------------------------------------------------------------
// Left quitting, as a real quit is: nothing after it may rewrite the clean session.
t.equal((await t.call('test.quit', { stayTerminating: true })).quits, true, 'quit succeeds');
{
  const s = await shell();
  t.equal(s.session?.clean, true, 'the session is recorded clean');
  t.equal(s.session?.windows.map((w) => [w.kind, w.file]), [['file', 'target.md']], 'with target.md open');
  t.same(await onDisk('target.md'), EXTERNAL, 'quitting still leaves the other tool\'s text alone');
}
