// launch: --setting vim=true --setting read=false
// Vim operators (d c y + motions, dd cc yy, x, p P, u, Ctrl+r) and safe interaction with
// Write On's alternatives, ghosted text, undo history and dirty state.
const { editor, keys } = window.writeOn;
await document.fonts.ready;

const text = (block) => editor.blocks[block].runs.map((r) => r.text).join('');
const lines = () => editor.blocks.map((_, i) => text(i));
const pos = () => editor.selection().start;

editor.setState({
  html:
    '<p>one two three four</p>' +
    '<p>Most of the <span data-vid="w1">tension</span> and <span data-ghost>noise</span> here.</p>' +
    '<p><strong>bold</strong> middle end</p>' +
    '<p>last line</p>',
  groups: { w1: { scope: 'word', variants: ['tension', 'pressure'], active: 0 } },
  overflow: '',
});
await t.settle();
editor.focus();
editor.select({ block: 0, offset: 0 });
await t.settle();

// --- dw, u, Ctrl+r, cw, yw + p/P ------------------------------------------------------------

await t.key('d');
t.equal(document.getElementById('vim-mode').textContent, 'NORMAL · d', 'pending operator d shows in indicator');
await t.key('w');
t.equal(text(0), 'two three four', 'dw deletes first word and space');

await t.key('u');
t.equal(text(0), 'one two three four', 'u undoes dw through app history');

await t.key('r', { ctrl: true });
t.equal(text(0), 'two three four', 'Ctrl+r redoes dw through app history');

// cw keeps trailing space and enters insert mode
await t.key('c');
await t.key('w');
t.equal([keys.mode, text(0)], ['insert', ' three four'], 'cw deletes word only and enters insert');
await t.key('2');
await t.key('Escape');
t.equal([keys.mode, text(0)], ['normal', '2 three four'], 'typing after cw and Esc returns to normal');

// yw + p / P
editor.select({ block: 0, offset: 2 });
await t.settle();
await t.key('y');
await t.key('w');
await t.key('$');
await t.key('p');
t.equal(text(0), '2 three fourthree ', 'yw + $ + p pastes after last char');
await t.key('u');
t.equal(text(0), '2 three four', 'u undoes p');

await t.key('0');
await t.key('P');
t.equal(text(0), 'three 2 three four', '0 + P pastes before first char');
await t.key('u');

// --- d$, d0, x, 2x, de, db, d2w -------------------------------------------------------------

editor.select({ block: 0, offset: 2 });
await t.settle();
await t.key('d');
await t.key('$');
t.equal(text(0), '2 ', 'd$ deletes to end of line');
await t.key('u');

editor.select({ block: 0, offset: 8 });
await t.settle();
await t.key('d');
await t.key('0');
t.equal(text(0), 'four', 'd0 deletes back to column 0');
await t.key('u');

editor.select({ block: 0, offset: 2 });
await t.settle();
await t.key('3');
await t.key('x');
t.equal(text(0), '2 ee four', '3x deletes three characters');
await t.key('u');

editor.select({ block: 0, offset: 2 });
await t.settle();
await t.key('d');
await t.key('e');
t.equal(text(0), '2  four', 'de deletes inclusively to end of word');
await t.key('u');

// --- linewise: dd, yy, p, P, cc, 2dd --------------------------------------------------------

editor.select({ block: 2, offset: 0 });
await t.settle();
await t.key('y');
await t.key('y');
await t.key('p');
t.equal(lines().length, 5, 'yy + p duplicates line below');
t.equal(text(3), 'bold middle end', 'pasted line text matches');
t.assert(editor.getState().html.includes('<p><strong>bold</strong> middle end</p>'), 'yy + p preserves bold formatting');

await t.key('d');
await t.key('d');
t.equal(lines().length, 4, 'dd removes duplicated line');

await t.key('P');
t.equal(lines().length, 5, 'P pastes deleted line above');
await t.key('d');
await t.key('d');

// cc clears line and enters insert
editor.select({ block: 3, offset: 0 });
await t.settle();
await t.key('c');
await t.key('c');
t.equal([keys.mode, text(3)], ['insert', ''], 'cc clears line and enters insert');
await t.key('z');
await t.key('Escape');
t.equal([keys.mode, text(3)], ['normal', 'z'], 'typed replacement on cc line');
await t.key('u');
await t.key('u');
t.equal(text(3), 'last line', 'undo restores original last line');

// --- alternatives & ghosted text stay consistent through Vim edits --------------------------

const tensionAt = text(1).indexOf('tension');
editor.select({ block: 1, offset: tensionAt });
await t.settle();

// Partial edit inside a marked word updates its active variant without breaking the group.
await t.key('x');
t.equal(editor.groups.w1.variants, ['ension', 'pressure'], 'x inside marked word updates active variant and preserves alternatives');
await t.key('u');
t.equal(editor.groups.w1.variants, ['tension', 'pressure'], 'u restores marked word cleanly');

// Deleting the entire marked word removes its group and leaves ghosted text intact.
editor.select({ block: 1, offset: tensionAt });
await t.settle();
await t.key('d');
await t.key('w');
t.equal(editor.groups.w1, undefined, 'dw on whole marked word removes the emptied group');
t.assert(editor.getState().html.includes('<span data-ghost>noise</span>'), 'ghosted text stays intact');

await t.key('u');
t.equal(editor.groups.w1.variants, ['tension', 'pressure'], 'u restores deleted alternative group');

// dd then p moves a line with its alternatives and ghosted text intact; a second p does not duplicate group ids.
editor.select({ block: 1, offset: 0 });
await t.settle();
await t.key('d');
await t.key('d');
t.equal(editor.groups.w1, undefined, 'dd removes line and drops its group while deleted');
await t.key('p');
t.equal(editor.groups.w1.variants, ['tension', 'pressure'], 'dd then p restores the moved line alternatives');
t.assert(editor.getState().html.includes('<span data-ghost>noise</span>'), 'dd then p keeps ghosted text');
await t.key('p');
t.equal(editor.groups.w1.variants, ['tension', 'pressure'], 'a second p leaves the original group intact');
await t.key('d');
await t.key('d');
await t.key('u');
await t.key('u');
await t.key('u');
await t.key('u');

// Emoji / grapheme safety: l steps over whole emoji, x deletes whole emoji, and Ctrl+S writes valid UTF-8 with no U+FFFD.
editor.setState({ html: '<p>a😀b 👨‍👩‍👧‍👦 caf\u0065\u0301 end</p>', groups: {}, overflow: '' });
await t.settle();
editor.focus();
editor.select({ block: 0, offset: 0 });
await t.settle();
await t.key('l');
t.equal(pos(), { block: 0, offset: 1 }, 'l lands on start of emoji');
await t.key('l');
t.equal(pos(), { block: 0, offset: 3 }, 'second l steps past the whole surrogate pair onto b');
await t.key('h');
t.equal(pos(), { block: 0, offset: 1 }, 'h steps back onto emoji');
await t.key('x');
t.equal(text(0), 'ab 👨‍👩‍👧‍👦 caf\u0065\u0301 end', 'x removes whole emoji without leaving a lone surrogate');
await t.call('test.dialogs', { answers: [{ save: 'emoji-vim.md' }] });
await t.key('s', { ctrl: true });
await t.until(async () => (await t.call('test.shell')).file === 'emoji-vim.md', 2500, 'Ctrl+S to save after emoji edit');
{
  const saved = (await t.call('test.readFile', { name: 'emoji-vim.md' })).text;
  t.equal(saved.includes('\uFFFD'), false, 'saved file contains no U+FFFD replacement character');
  t.equal(saved.trim(), 'ab 👨‍👩‍👧‍👦 caf\u0065\u0301 end', 'saved file preserves remaining emoji and combining mark cleanly');
}

// Autosave / dirty tracking sees Vim edits.
editor.select({ block: 0, offset: 0 });
await t.settle();
await t.key('x');
await t.until(async () => (await t.call('test.shell')).dirty === true, 1500, 'shell marks document dirty after Vim edit');

await t.snap('vim-operators');
t.equal(pos().block, 0, 'caret remains valid in normal mode');
