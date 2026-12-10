// launch: --multi-window --setting welcomed=true
// Closing a window (M3, DocumentLifecycle): a slow page answer is never dropped (Finding 1), a
// window closed while its write is queued stays alive until the write lands (Finding 11), and
// closing while the AI answers seals the page first, so nothing changes after the flush (Finding 7).
const { editor, ui } = window.writeOn;
ui.set({ read: false });
await document.fonts.ready;

const shell = (light = false) => t.call('test.shell', { light });
const onDisk = async (name) => (await t.call('test.readFile', { name })).text;
const inWindow = (index, js) => t.call('test.window', { index, action: 'eval', js });
const newWindow = async (count) => {
  await t.chord('Cmd+N');
  await t.until(async () => {
    const s = await shell();
    return s.openWindows.length === count && s.openWindows[count - 1].ready;
  }, 4000, `window ${count} to open and become ready`);
};
// Saves window `index` as `name` with Cmd+S from its own page.
const saveAs = async (index, name) => {
  await t.call('test.dialogs', { answers: [{ save: name }] });
  await inWindow(index, `window.writeOn.commands.run('save')`);
  await t.until(async () => (await shell()).openWindows.some((w) => w.file === name && !w.dirty), 3000, `${name} to be saved`);
};
const typeIn = (index, text) => inWindow(index, `
  const { editor } = window.writeOn;
  const last = editor.blocks.length - 1;
  const end = editor.blocks[last].runs.map((r) => r.text).join('').length;
  editor.select({ block: last, offset: end });
  document.execCommand('insertText', false, ${JSON.stringify(text)});
`);

// This window stays open the whole run, so closing the others never quits the app.
editor.focus();
await t.type('# Anchor\nStays open.');

// --- Finding 1: a page that answers the close after 3.3 s ---------------------------------------
await newWindow(2);
await inWindow(1, `window.writeOn.editor.setState({ html: '<p># Slow</p><p>Base.</p>', groups: {}, overflow: '' });`);
await saveAs(1, 'slow.md');
// The page's close answer comes late, as from a page busy with something long.
await inWindow(1, `
  const real = window.__writeon.answer;
  window.__writeon.answer = async (question, params) => {
    if (question === 'flush' && params && params.closing) await new Promise((r) => setTimeout(r, 3300));
    return real(question, params);
  };
`);
await typeIn(1, ' SlowFlush.');
const slowId = (await shell()).openWindows[1].id;
await t.call('test.dialogs', { answers: [{ unresponsive: 'wait' }] });
await t.call('test.window', { index: 1, action: 'close' });
await t.wait(3100);
{
  const s = await shell();
  t.assert(s.openWindows.some((w) => w.id === slowId), 'past 3 s the slow window is still there, not closed without its text');
  t.assert(!(await onDisk('slow.md')).includes('SlowFlush.'), 'and nothing was written without the page');
}
await t.until(async () => !(await shell()).openWindows.some((w) => w.id === slowId), 3000, 'the slow window to close once the page answers');
t.same(await onDisk('slow.md'), '# Slow\nBase. SlowFlush.\n', 'the late answer is on disk: no silent loss');

// --- Finding 11: closing while the write is held on the I/O queue -------------------------------
await newWindow(2);
await inWindow(1, `window.writeOn.editor.setState({ html: '<p># Queued</p><p>Base.</p>', groups: {}, overflow: '' });`);
await saveAs(1, 'queued.md');
const queuedId = (await shell()).openWindows[1].id;
await t.call('test.holdIO', { hold: true });
await typeIn(1, ' Queued edit.');
await t.call('test.window', { index: 1, action: 'close' });
await t.until(async () => !(await shell(true)).openWindows.some((w) => w.id === queuedId), 3000, 'the window to close while its write waits');
{
  const s = await shell(true);
  const kept = s.closingWindows.find((w) => w.id === queuedId);
  t.assert(kept !== undefined, 'its controller is kept alive while the write is queued');
  t.equal([kept?.lifecycle, kept?.visible], ['closedPendingWrite', false], 'closed on screen, write still pending');
}
await t.call('test.holdIO', { hold: false });
await t.until(async () => !(await shell()).closingWindows.some((w) => w.id === queuedId), 3000, 'the queued write to land and the controller to go');
t.same(await onDisk('queued.md'), '# Queued\nBase. Queued edit.\n', 'the queued edit is on disk');

// --- Finding 7: closing while the AI answers ----------------------------------------------------
await newWindow(2);
await inWindow(1, `window.writeOn.editor.setState({ html: '<p># Asking</p><p>It keeps going.</p>', groups: {}, overflow: '' });`);
await saveAs(1, 'asking.md');
const askingId = (await shell()).openWindows[1].id;
// The answer is held, so it is surely under way when the window closes.
await t.call('test.ai', { set: { chunks: ['late\n'], hold: true } });
const sent = (await t.call('test.ai', {})).requests.length;
// An answer that, like AI alternatives, writes into the document as it arrives.
await inWindow(1, `
  const { editor, ai } = window.writeOn;
  window.__asking = ai.start({ kind: 'alternatives', text: 'keeps' }, (piece) => {
    const last = editor.blocks.length - 1;
    const end = editor.blocks[last].runs.map((r) => r.text).join('').length;
    editor.select({ block: last, offset: end });
    document.execCommand('insertText', false, piece);
  });
  window.__asking.done.catch(() => {});
`);
await t.until(async () => (await t.call('test.ai', {})).requests.length > sent, 3000, 'the AI request to start');
const asked = (await t.call('test.ai', {})).requests.at(-1).id;
await t.call('test.window', { index: 1, action: 'close' });
await t.until(async () => !(await shell()).openWindows.some((w) => w.id === askingId), 4000, 'the asking window to close');
t.assert((await t.call('test.ai', {})).canceled.includes(asked), 'closing called the AI request off');
const closedText = await onDisk('asking.md');
// The held answer arrives after the close: it must change nothing.
await t.call('test.ai', { release: true });
await t.wait(300);
t.same(await onDisk('asking.md'), closedText, 'the late AI answer changes nothing on disk');
t.assert(!closedText.includes('late'), 'and never made it into the file');
{
  const s = await shell();
  t.equal(s.closingWindows.length, 0, 'no window is left half-closed');
  t.equal(s.openWindows.length, 1, 'only the anchor window remains');
}
