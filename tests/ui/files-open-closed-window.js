// launch: --multi-window --setting welcomed=true
// Opening into a window that is closing or closed (M3): a file chosen in an Open panel from a
// window that closed meanwhile opens in a new live window (Finding 2), and so does a file handed
// over by Finder while a blank window is mid-close (Finding 20).
const { editor, ui } = window.writeOn;
ui.set({ read: false });
await document.fonts.ready;

const shell = () => t.call('test.shell');
const onDisk = async (name) => (await t.call('test.readFile', { name })).text;
const base64 = (text) => btoa(String.fromCharCode(...new TextEncoder().encode(text)));
const inWindow = (index, js) => t.call('test.window', { index, action: 'eval', js });
const newWindow = async (count) => {
  await t.chord('Cmd+N');
  await t.until(async () => {
    const s = await shell();
    return s.openWindows.length === count && s.openWindows[count - 1].ready;
  }, 4000, `window ${count} to open and become ready`);
};
const indexOf = async (file) => (await shell()).openWindows.findIndex((w) => w.file === file);
const typeIn = (index, text) => inWindow(index, `
  const { editor } = window.writeOn;
  const last = editor.blocks.length - 1;
  const end = editor.blocks[last].runs.map((r) => r.text).join('').length;
  editor.select({ block: last, offset: end });
  document.execCommand('insertText', false, ${JSON.stringify(text)});
`);

// Window 0 has work in it, so it is never the window a file opens into.
editor.focus();
await t.type('# Busy\nNot pristine.');
await t.writeFile('reopen.md', base64('# Reopen\nFrom disk.\n'));
await t.writeFile('finder.md', base64('# Finder\nHanded over.\n'));

// --- Finding 2: the Open panel answers after its window closed ----------------------------------
await newWindow(2);
const blankId = (await shell()).openWindows[1].id;
await t.call('test.dialogs', { answers: [{ open: ['reopen.md'], after: 400 }] });
await inWindow(1, `window.writeOn.commands.run('open')`);
await t.call('test.window', { index: 1, action: 'close' });
await t.until(async () => !(await shell()).openWindows.some((w) => w.id === blankId), 2000, 'the blank window to close');
await t.until(async () => (await indexOf('reopen.md')) >= 0, 3000, 'reopen.md to open');
{
  const s = await shell();
  const opened = s.openWindows.find((w) => w.file === 'reopen.md');
  t.assert(opened.id !== blankId, 'reopen.md opened in a new window, not the closed one');
  t.equal([opened.open, opened.closing], [true, false], 'and that window is live');
  t.equal(s.closingWindows.length, 0, 'nothing is left half-closed');
}
await t.until(async () => (await shell()).openWindows[await indexOf('reopen.md')].ready, 3000, 'reopen.md window to be ready');
await typeIn(await indexOf('reopen.md'), ' Typed later.');
await t.until(async () => (await onDisk('reopen.md')).includes('Typed later.'), 4000, 'the edit in reopen.md to autosave');
t.same(await onDisk('reopen.md'), '# Reopen\nFrom disk. Typed later.\n', 'typing in it autosaves to reopen.md');

// --- Finding 20: Finder hands a file over while a blank window is mid-close --------------------
const before = (await shell()).openWindows.length;
await newWindow(before + 1);
const closingIndex = before;
const closingId = (await shell()).openWindows[closingIndex].id;
await inWindow(closingIndex, `
  const real = window.__writeon.answer;
  window.__writeon.answer = async (question, params) => {
    if (question === 'flush' && params && params.closing) await new Promise((r) => setTimeout(r, 500));
    return real(question, params);
  };
`);
await t.call('test.window', { index: closingIndex, action: 'close' });
await t.until(async () => (await shell()).openWindows.find((w) => w.id === closingId)?.closing === true, 1000, 'the blank window to be mid-close');
await t.call('test.openFiles', { names: ['finder.md'] });
await t.until(async () => (await indexOf('finder.md')) >= 0, 3000, 'finder.md to open');
t.assert((await shell()).openWindows.find((w) => w.file === 'finder.md').id !== closingId, 'finder.md did not go into the closing window');
await t.until(async () => !(await shell()).openWindows.some((w) => w.id === closingId), 3000, 'the blank window to finish closing');
{
  const s = await shell();
  const finder = s.openWindows.find((w) => w.file === 'finder.md');
  t.assert(finder !== undefined, 'finder.md survives the other window closing');
  t.equal([finder?.open, finder?.closing], [true, false], 'and its window is live');
}
