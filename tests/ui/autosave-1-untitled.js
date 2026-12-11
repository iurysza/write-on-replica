// launch: --setting welcomed=true
// Auto Save untitled lifecycle, part one:
// - closing an EMPTY untitled document discards it (even if it previously had text)
// - closing a NON-EMPTY untitled document keeps it in Drafts (closed=true) and lists it in Open Recent ▸ Drafts
// - Clear Menu clears recent files without deleting closed drafts
// - an untitled document left open on quit comes back on next launch
const { editor, ui } = window.writeOn;
ui.set({ read: false });
await document.fonts.ready;

const shell = () => t.call('test.shell');
const asked = async () => (await t.call('test.dialogs')).asked;
const menu = async (...path) => (await t.call('test.menu', { path })).items;

// 1. Closing an empty untitled doc leaves nothing in Drafts.
t.equal((await t.call('test.close')).closes, true, 'empty untitled closes with no prompt');
t.equal([(await shell()).drafts.length, (await asked()).length], [0, 0], 'nothing kept, nothing asked');

// 2. Typing, letting it autosave, then emptying it and closing discards the draft.
editor.focus();
await t.type('Temporary');
await t.until(async () => (await shell()).drafts.length === 1, 2500, 'temporary untitled draft to autosave');
editor.setState({ html: '<p><br></p>', groups: {}, overflow: '' });
await t.settle();
t.equal((await t.call('test.close')).closes, true, 'emptied untitled closes with no prompt');
t.equal((await shell()).drafts.length, 0, 'emptied untitled draft is discarded');

// 3. A non-empty untitled document closed on purpose stays in Drafts (closed=true).
window.writeOn.commands.run('heading.1');
await t.type('Closed Thought\nSaved even after closing.');
t.equal((await t.call('test.close')).closes, true, 'non-empty untitled closes with no prompt');
t.equal((await asked()).length, 0, 'no dialog on close');
{
  const s = await shell();
  t.equal(s.drafts.length, 1, 'closed untitled draft stays in Drafts');
  t.equal([s.drafts[0].name, s.drafts[0].closed], ['Closed Thought', true], 'marked closed with its heading');
  t.assert(s.drafts[0].text.includes('Saved even after closing.'), 'with the text typed right before close');
}

// 4. Plant a closed draft under its own id, verify Open Recent ▸ Drafts shows it and Clear Menu keeps it.
await t.call('test.writeDraft', { id: 'closed-thought-id', name: 'Closed Thought', text: '# Closed Thought\nSaved even after closing.\n', closed: true });
{
  const recentTitles = (await menu('File', 'Open Recent')).map((i) => (i.separator ? '-' : i.title));
  t.equal(recentTitles, ['Drafts', 'Closed Thought', '-', 'Clear Menu'], 'closed draft is reachable in File ▸ Open Recent');
}
// Put a fresh untitled doc in the open window and quit so session.json records it as open.
editor.setState({ html: '<p># Open At Quit</p><p>Comes right back.</p>', groups: {}, overflow: '' });
await t.settle();
await t.call('test.quit');
{
  const s = await shell();
  t.equal(s.session?.clean, true, 'quit writes clean session');
  t.assert(s.drafts.some((d) => d.id === 'closed-thought-id' && d.closed), 'closed draft remains closed');
  t.assert(s.drafts.some((d) => d.name === 'Open At Quit' && !d.closed), 'open untitled draft is kept open');
}
