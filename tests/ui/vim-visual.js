// launch: --setting vim=true --setting read=false
// Vim's visual mode: v by character and V by line, the motions that extend it, Esc out of
// it, d c y on it, and that it is a mode of the keymap whose keys the person can change.
const { editor, keys, ui, vim } = window.writeOn;
await document.fonts.ready;

const text = (block) => editor.blocks[block].runs.map((r) => r.text).join('');
const lines = () => editor.blocks.map((_, i) => text(i));
const pos = () => editor.selection().start;
const indicator = () => document.getElementById('vim-mode').textContent;
/** The text the page shows as selected. */
const selected = () => {
  const { start, end } = editor.selection();
  if (start.block === end.block) return text(start.block).slice(start.offset, end.offset);
  const out = [text(start.block).slice(start.offset)];
  for (let b = start.block + 1; b < end.block; b++) out.push(text(b));
  out.push(text(end.block).slice(0, end.offset));
  return out.join('\n');
};
const ORIGINAL = ['one two three four', 'second line here', '', 'last line'];
const fresh = async (block = 0, offset = 0) => {
  editor.setState({ html: '<p>one two three four</p><p>second line here</p><p><br></p><p>last line</p>', groups: {}, overflow: '' });
  await t.settle();
  editor.focus();
  editor.select({ block, offset });
  await t.settle();
};

// --- v: by character ----------------------------------------------------------------------------

await fresh(0, 4);
t.equal(lines(), ORIGINAL, 'the page as the scenario wants it');
t.equal([keys.mode, indicator()], ['normal', 'NORMAL'], 'normal mode to begin with');
await t.key('v');
t.equal([keys.mode, indicator(), document.documentElement.dataset.keys], ['visual', 'VISUAL', 'visual'], 'v: visual mode, and the indicator says so');
t.equal(selected(), 't', 'the character under the caret is selected');
t.assert(getComputedStyle(document.getElementById('vim-caret')).display !== 'none', 'the block caret is still shown, on the cursor');
await t.key('e');
t.equal(selected(), 'two', 'e extends to the end of the word');
await t.key('w');
t.equal(selected(), 'two t', 'w to the start of the next');
await t.key('$');
t.equal(selected(), 'two three four', '$ to the end of the line');
await t.key('0');
t.equal(selected(), 'one t', '0 crosses the anchor: the selection turns round and keeps the anchor’s character');
await t.key('l');
await t.key('l');
t.equal(selected(), 'e t', 'l moves the cursor end');
await t.key('j');
t.equal(selected(), 'two three four\nsec', 'j goes down a line');
await t.snap('charwise');
await t.key('2');
t.equal(indicator(), 'VISUAL · 2', 'a count shows while it is being typed');
await t.key('j');
t.equal(editor.selection().end.block, 3, '2j goes down two');
await t.key('g');
await t.key('g');
t.equal(selected(), 'one t', 'g g to the top');
await t.key('G');
t.equal(editor.selection().end, { block: 3, offset: 1 }, 'G to the last line');
await t.key('Escape');
t.equal([keys.mode, indicator(), editor.selection().collapsed, pos()], ['normal', 'NORMAL', true, { block: 3, offset: 0 }], 'Esc: normal mode, nothing selected, the caret where the cursor was');
t.equal(lines(), ORIGINAL, 'and nothing changed');
t.equal(editor.canUndo, false, 'nor is there anything to undo');

await fresh(0, 4);
await t.key('v');
await t.key('e');
await t.key('v');
t.equal([keys.mode, editor.selection().collapsed, pos()], ['normal', true, { block: 0, offset: 6 }], 'v again leaves it too');

// --- V: by line ---------------------------------------------------------------------------------

await fresh(1, 7);
await t.key('V');
t.equal([keys.mode, indicator(), selected()], ['visual', 'VISUAL LINE', 'second line here'], 'V selects the whole line');
await t.key('k');
t.equal(selected(), 'one two three four\nsecond line here', 'k extends a line up');
await t.snap('linewise');
await t.key('j');
await t.key('j');
t.equal(selected(), 'second line here\n', 'j j: down past the anchor to the blank line');
await t.key('v');
t.equal([indicator(), keys.mode], ['VISUAL', 'visual'], 'v turns it into a selection by character');
await t.key('V');
t.equal(indicator(), 'VISUAL LINE', 'and V back');
await t.key('Escape');
t.equal([keys.mode, lines()], ['normal', ORIGINAL], 'Esc leaves with nothing changed');

// --- d ------------------------------------------------------------------------------------------

await fresh(0, 4);
await t.key('v');
await t.key('e');
await t.key('d');
t.equal([lines()[0], keys.mode, indicator(), pos()], ['one  three four', 'normal', 'NORMAL', { block: 0, offset: 4 }], 'd deletes the selection and returns to normal mode');
await t.key('P');
t.equal(lines()[0], 'one two three four', 'what it took is in the register: P puts it back');
await t.key('u');
await t.key('u');
t.equal(lines(), ORIGINAL, 'u undoes each');

await fresh(0, 4);
await t.key('v');
await t.key('l');
await t.key('x');
t.equal(lines()[0], 'one o three four', 'x deletes it as d does');

await fresh(1, 3);
await t.key('V');
await t.key('j');
await t.key('d');
t.equal([lines(), keys.mode], [['one two three four', 'last line'], 'normal'], 'V j d deletes the two lines');
await t.key('k');
await t.key('p');
t.equal(lines(), ['one two three four', 'second line here', '', 'last line'], 'and p puts them back as lines');

// --- y ------------------------------------------------------------------------------------------

await fresh(0, 8);
await t.key('v');
await t.key('e');
await t.key('y');
t.equal([lines(), keys.mode, editor.selection().collapsed, pos()], [ORIGINAL, 'normal', true, { block: 0, offset: 8 }], 'y changes nothing, and leaves the caret at the start of what it took');
await t.key('$');
await t.key('p');
t.equal(lines()[0], 'one two three fourthree', 'p puts what was yanked');

await fresh(3, 2);
await t.key('V');
await t.key('y');
await t.key('g');
await t.key('g');
await t.key('P');
t.equal(lines(), ['last line', ...ORIGINAL], 'V y then P puts the line above');

// --- c ------------------------------------------------------------------------------------------

await fresh(0, 4);
await t.key('v');
await t.key('e');
await t.key('c');
t.equal([keys.mode, indicator(), lines()[0]], ['insert', 'INSERT', 'one  three four'], 'c deletes the selection and goes into insert mode');
await t.type('2');
await t.until(() => lines()[0] === 'one 2 three four', 2000, 'the typed character to land where the selection was');
await t.key('Escape');
t.equal(keys.mode, 'normal', 'Esc back to normal mode');

await fresh(1, 3);
await t.key('V');
await t.key('c');
t.equal([keys.mode, lines()], ['insert', ['one two three four', '', '', 'last line']], 'V c empties the line and goes into insert mode on it');
await t.type('new');
await t.until(() => lines()[1] === 'new', 2000, 'the typed text to land on the emptied line');
await t.key('Escape');

// --- what else ends it --------------------------------------------------------------------------

await fresh(0, 4);
await t.key('v');
await t.key('e');
{
  const r = editor.root.querySelectorAll('p')[3].getBoundingClientRect();
  await t.click(r.left + 30, r.top + r.height / 2);
  t.equal([keys.mode, vim.visual(), editor.selection().start.block], ['normal', null, 3], 'a click ends it and puts the caret where it landed');
}
await fresh(0, 4);
await t.key('v');
ui.set({ vim: false });
await t.settle();
t.equal([keys.mode, indicator(), vim.visual()], ['insert', '', null], 'turning Vim mode off ends it');
ui.set({ vim: true });
await t.settle();

// --- a mode of the keymap -----------------------------------------------------------------------

{
  const writeKeys = async (content) => {
    let heard = false;
    const stop = keys.on(() => (heard = true));
    await t.call('test.keys', { text: content });
    await t.until(() => heard, 2000, 'the page to read keybindings.json again');
    stop();
  };
  t.equal([keys.keymap.keysFor('vim.visual', 'normal'), keys.keymap.keysFor('vim.visualLine', 'normal'), keys.keymap.keysFor('vim.visualExit', 'visual'), keys.keymap.keysFor('vim.delete', 'visual')], [['v'], ['V'], ['Escape'], ['d', 'x']], 'visual mode’s keys are defaults of named commands');
  await writeKeys(JSON.stringify({ modes: { normal: { 'vim.visual': ['s'] }, visual: { 'vim.wordEnd': ['f'], 'vim.visualExit': ['q'] } } }));
  t.equal((await t.call('test.keys')).problems, [], 'which keybindings.json can change without a problem');
  await fresh(0, 4);
  await t.key('v');
  t.equal(keys.mode, 'normal', 'v, taken from it, does nothing');
  await t.key('s');
  t.equal(keys.mode, 'visual', 'the key given to it starts a selection');
  await t.key('f');
  t.equal(selected(), 'two', 'a motion rebound in visual mode extends it');
  await t.key('q');
  t.equal([keys.mode, lines()], ['normal', ORIGINAL], 'and the new exit key leaves it');
  await writeKeys(null);
}
