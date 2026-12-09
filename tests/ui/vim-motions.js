// launch: --setting vim=true --setting read=false
// Vim motions (h j k l, w b e, 0 ^ $, gg G, counts), insert entries (i a I A o O),
// fields of their own staying in insert, and rebinding via keys.load.
const { editor, ui, keys, panel } = window.writeOn;
await document.fonts.ready;

const indicator = document.getElementById('vim-mode');
const text = (block) => editor.blocks[block].runs.map((r) => r.text).join('');
const pos = () => editor.selection().start;

t.equal([ui.get('vim'), keys.mode, indicator.textContent], [true, 'normal', 'NORMAL'], 'launches in Vim normal mode');

editor.setState({
  html:
    '<p>  alpha beta, gamma delta</p>' +
    '<p>hi</p>' +
    '<p><br></p>' +
    '<p>one two <span data-vid="w1">three</span> four five</p>',
  groups: { w1: { scope: 'word', variants: ['three', 'fourish'], active: 0 } },
  overflow: '',
});
await t.settle();
editor.focus();
editor.select({ block: 0, offset: 0 });
await t.settle();

// --- basic motions, counts, goalCol ---------------------------------------------------------

await t.key('l');
t.equal(pos(), { block: 0, offset: 1 }, 'l moves right');
await t.key('3');
t.equal(indicator.textContent, 'NORMAL · 3', 'pending count shows in indicator');
await t.key('l');
t.equal(pos(), { block: 0, offset: 4 }, '3l moves right 3');
t.equal(indicator.textContent, 'NORMAL', 'indicator clears after motion');

await t.key('h');
t.equal(pos(), { block: 0, offset: 3 }, 'h moves left');

// Multi-digit count containing 0 (10l): 0 extends count rather than jumping to lineStart.
await t.key('1');
await t.key('0');
await t.key('l');
t.equal(pos(), { block: 0, offset: 13 }, '10l uses 0 as part of count');

// Vertical movement remembers goalCol across short and blank lines.
await t.key('j');
t.equal(pos(), { block: 1, offset: 1 }, 'j clamps on short line');
await t.key('j');
t.equal(pos(), { block: 2, offset: 0 }, 'j lands at 0 on blank line');
await t.key('j');
t.equal(pos(), { block: 3, offset: 13 }, 'j restores goalCol on longer line');
await t.key('3');
await t.key('k');
t.equal(pos(), { block: 0, offset: 13 }, '3k jumps back up with goalCol');

// 0, ^, $
await t.key('0');
t.equal(pos(), { block: 0, offset: 0 }, '0 moves to column 0');
await t.key('^');
t.equal(pos(), { block: 0, offset: 2 }, '^ moves to first non-blank');
await t.key('$');
t.equal(pos(), { block: 0, offset: text(0).length - 1 }, '$ moves to last character');

// w, b, e with counts
await t.key('0');
await t.key('w');
t.equal(pos(), { block: 0, offset: 2 }, 'w from leading spaces goes to alpha');
await t.key('3');
await t.key('w');
t.equal(pos(), { block: 0, offset: 14 }, '3w advances across beta and comma to gamma');
await t.key('e');
t.equal(pos(), { block: 0, offset: 18 }, 'e goes to end of gamma');
await t.key('2');
await t.key('b');
t.equal(pos(), { block: 0, offset: 12 }, '2b goes back to comma');

// gg, G, line counts, pending key display, and Esc cancelling pending count
await t.key('G');
t.equal(pos(), { block: 3, offset: 0 }, 'G jumps to last line');
await t.key('g');
t.equal(indicator.textContent, 'NORMAL · g', 'pending g shows in indicator');
await t.key('g');
t.equal(pos(), { block: 0, offset: 2 }, 'gg jumps to first non-blank of first line');
await t.key('2');
await t.key('G');
t.equal(pos(), { block: 1, offset: 0 }, '2G jumps to line 2');
await t.key('4');
await t.key('g');
await t.key('g');
t.equal(pos(), { block: 3, offset: 0 }, '4gg jumps to line 4');

await t.key('5');
t.equal(indicator.textContent, 'NORMAL · 5', 'count 5 pending');
await t.key('Escape');
t.equal(indicator.textContent, 'NORMAL', 'Esc clears pending count');

// --- insert entries: i a I A o O ------------------------------------------------------------

editor.select({ block: 1, offset: 0 });
await t.settle();
await t.key('i');
t.equal([keys.mode, document.documentElement.dataset.keys, indicator.textContent], ['insert', 'insert', 'INSERT'], 'i enters insert mode');
await t.snap('vim-insert');
await t.key('!');
await t.key('Escape');
t.equal([text(1), keys.mode, pos()], ['!hi', 'normal', { block: 1, offset: 0 }], 'i inserted before char and Esc stepped back');

await t.key('a');
await t.key('?');
await t.key('Escape');
t.equal([text(1), pos()], ['!?hi', { block: 1, offset: 1 }], 'a inserted after char');

await t.key('A');
await t.key('!');
await t.key('Escape');
t.equal([text(1), pos()], ['!?hi!', { block: 1, offset: 4 }], 'A appended at end of line');

editor.select({ block: 0, offset: 8 });
await t.settle();
await t.key('I');
await t.key('*');
await t.key('Escape');
t.equal(text(0).startsWith('  *alpha'), true, 'I inserted at first non-blank');

// o and O open lines below and above
editor.select({ block: 1, offset: 1 });
await t.settle();
await t.key('o');
await t.key('b');
await t.key('Escape');
t.equal(text(2), 'b', 'o opened a line below');

await t.key('O');
await t.key('a');
await t.key('Escape');
t.equal([text(2), text(3)], ['a', 'b'], 'O opened a line above');

// --- fields of their own stay in insert while editor is in normal ---------------------------

t.equal(keys.mode, 'normal', 'editor is in normal mode');
ui.set({ overflow: true });
await t.settle();
const overflowField = document.querySelector('#overflow textarea');
overflowField.focus();
await t.settle();
await t.key('j');
await t.key('k');
t.equal(overflowField.value, 'jk', 'Overflow textarea accepts typing while Vim mode is normal');
ui.set({ overflow: false });
await t.settle();

// Alternatives panel row also stays in insert
editor.focus();
const lastBlock = editor.blocks.length - 1;
editor.select({ block: lastBlock, offset: text(lastBlock).indexOf('three') + 1 });
await t.settle();
t.equal(panel.open(), true, 'panel opens on marked word');
await t.until(() => ui.get('panel'), 1500, 'panel to open');
const row = document.querySelector('#panel .row.active .text');
row.focus();
await t.settle();
await t.key('Enter');
await t.key('h');
await t.key('j');
t.equal(editor.groups.w1.variants.includes('hj'), true, 'panel row types h/j as text in normal mode');
await t.key('Escape');
await t.until(() => !ui.get('panel'), 1500, 'panel closes on Esc');

// --- key rebinding via keybindings.json (test.keys + keys.changed) --------------------------

editor.focus();
editor.select({ block: 0, offset: 0 });
await t.settle();
t.equal(keys.mode, 'normal', 'back in normal mode');
{
  const writeKeys = async (content) => {
    let heard = false;
    const stop = keys.on(() => (heard = true));
    await t.call('test.keys', { text: content });
    await t.until(() => heard, 2000, 'the page to reload keybindings.json');
    stop();
  };
  await writeKeys(JSON.stringify({ modes: { normal: { 'vim.wordForward': ['f'] } } }));
  t.equal((await t.call('test.keys')).problems, [], 'rebinding a Vim command in keybindings.json produces no problems');
  await t.key('f');
  t.equal(pos(), { block: 0, offset: 2 }, 'rebound key f moves forward a word');
  await writeKeys(null);
}
