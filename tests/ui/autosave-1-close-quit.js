// launch: --multi-window --setting welcomed=true
const { editor, ui } = window.writeOn;
ui.set({ read: false });
await document.fonts.ready;

const shell = () => t.call('test.shell');

editor.focus();
await t.type('# Stays Open\nKeep me.');
await t.chord('Cmd+N');
await t.until(async () => {
  const s = await shell();
  return s.openWindows.length === 2 && s.openWindows[1].ready;
}, 4000, 'second window to open and become ready');

await t.call('test.window', {
  index: 1,
  action: 'eval',
  js: `window.writeOn.editor.focus(); document.execCommand('insertText', false, '# Closed Before Quit\\nClosed on purpose.');`,
});

const closing = t.call('test.window', { index: 1, action: 'close' });
const quitting = t.call('test.quit');
await Promise.all([closing, quitting]);

const s = await shell();
t.equal(s.openWindows.length, 1, 'window 2 finished closing before quit completed');
t.equal(s.session?.clean, true, 'session is clean');
t.equal(s.session?.windows.length, 1, 'session lists only the still-open window');
const closedDraft = s.drafts.find((d) => d.text.includes('Closed on purpose.'));
t.assert(Boolean(closedDraft), 'closed untitled text was flushed to Drafts');
t.equal(closedDraft?.closed, true, 'closed untitled draft stays marked closed=true');
