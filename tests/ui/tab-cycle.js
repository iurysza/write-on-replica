// Tab and Shift+Tab on the group the caret is on, with Vim mode off: the caret is a line in
// the text. The group is tinted, and Tab is its own, once a key has moved the caret there.
// Everywhere else Tab does what it did before: it takes the keyboard to the next control.
const { editor, ui, keys, panel, alternatives, commands } = window.writeOn;
ui.set({ read: false });
await document.fonts.ready;

const text = (block) => editor.blocks[block].runs.map((r) => r.text).join('');
const tints = () => document.querySelectorAll('#underlay .tint').length;
const showing = (vid) => editor.groups[vid].variants[editor.groups[vid].active];
const fresh = async (offset) => {
  editor.setState({
    html: '<p>Most of the <span data-vid="w1">tension</span> in a draft is in one word.</p><p>Plain second line.</p>',
    groups: { w1: { scope: 'word', variants: ['tension', 'pressure', 'strain'], active: 0 } },
    overflow: 'Spare note.',
  });
  await t.settle();
  await t.hover(700, 700); // the pointer on nothing
  editor.focus();
  editor.select({ block: 0, offset });
  await t.settle();
};
const AT = 'Most of the '.length;
const inText = () => document.activeElement === editor.root;
const plain = 'Most of the tension in a draft is in one word.';

t.equal([keys.mode, ui.get('vim')], ['insert', false], 'Vim mode is off');
t.equal([keys.keymap.keysFor('alternatives.next'), keys.keymap.keysFor('alternatives.previous')], [['Tab'], ['Shift+Tab']], 'Tab and Shift+Tab are the keys of two commands');

// --- Tab away from any group: as before ---------------------------------------------------------

await fresh(4);
await t.key('Tab');
t.equal([inText(), text(0), commands.can('alternatives.next')], [false, plain, false], 'in plain text Tab leaves the text for the next control, as it always has');

// --- the caret walked onto a group --------------------------------------------------------------

await fresh(AT - 2);
t.equal(tints(), 0, 'nothing is tinted with the caret in plain text');
await t.key('ArrowRight');
await t.key('ArrowRight');
await t.key('ArrowRight');
t.equal([alternatives.careted(), tints()], ['w1', 1], 'an arrow key takes the caret into the word, and it is tinted');
await t.snap('caret-tint-insert');
await t.key('Tab');
t.equal([showing('w1'), text(0)], ['pressure', 'Most of the pressure in a draft is in one word.'], 'Tab shows the next');
t.equal([alternatives.careted(), tints(), editor.selection().start], ['w1', 1, { block: 0, offset: AT + 8 }], 'the caret stays on the group, at the end of the new text');
await t.key('Tab');
t.equal(showing('w1'), 'strain', 'again');
await t.key('Tab');
t.equal(showing('w1'), 'tension', 'and round');
await t.key('Tab', { shift: true });
t.equal(showing('w1'), 'strain', 'Shift+Tab goes back');
t.assert(inText(), 'and the keyboard never left the text');
for (let i = 0; i < 3; i++) await t.key('ArrowRight');
t.equal([alternatives.careted(), tints()], [null, 0], 'the caret walked off it: the tint goes');
await t.key('Tab');
t.equal([inText(), showing('w1')], [false, 'strain'], 'and Tab is the next control’s again');

// --- typing in a group is typing ----------------------------------------------------------------

await fresh(AT + 3);
await t.type('x');
t.equal([editor.groups.w1.variants[0], tints()], ['tenxsion', 0], 'a letter typed into the word does not tint it');
await t.key('Tab');
t.equal([inText(), showing('w1')], [false, 'tenxsion'], 'and Tab after it leaves the text, as before');

// --- the pointer keeps what it had --------------------------------------------------------------

await fresh(AT + 3);
{
  const r = editor.elementFor('w1').getClientRects()[0];
  await t.click(r.left + 14, r.top + r.height / 2);
  t.equal([alternatives.hovered(), tints()], ['w1', 1], 'a click on the word tints it once, as under the pointer');
  await t.key('Tab');
  t.equal([inText(), showing('w1')], [false, 'tension'], 'Tab after a click is not the group’s: the pointer, not a key, put the caret there');
  await t.click(r.left + 14, r.top + r.height / 2);
  await t.key('ArrowRight');
  t.equal(showing('w1'), 'pressure', 'and the arrows are still the hovered word’s');
  await t.hover(700, 700);
  t.equal(tints(), 0, 'the pointer gone, nothing is tinted');
}

// --- where Tab is someone else's ----------------------------------------------------------------

await fresh(AT - 1);
await t.key('ArrowRight');
await t.key('ArrowRight');
t.equal(tints(), 1, 'the caret is on the group');
await t.key('a', { ctrl: true, shift: true });
t.assert(ui.get('panel') && document.activeElement.closest('#panel'), 'the panel has the keyboard');
t.equal(commands.can('alternatives.next'), false, 'in the panel Tab is the panel’s: it goes from row to row');
await t.key('Tab');
t.assert(document.activeElement.closest('#panel'), 'and the keyboard stays in the panel');
await t.key('Escape');
await t.settle();
t.equal([inText(), alternatives.careted(), tints()], [true, 'w1', 1], 'Esc: back in the text, on the group');
commands.run('shortcuts');
await t.settle();
t.equal(commands.can('alternatives.next'), false, 'nor behind a card');
{
  const labels = [...document.querySelectorAll('#card .shortcut')].map((row) => [row.querySelector('.label').textContent, row.querySelector('.keys').textContent]);
  t.assert(labels.some(([label, key]) => key === 'Tab' && /next version/.test(label)), 'the shortcuts card lists Tab');
  t.assert(labels.some(([label, key]) => key === 'Shift+Tab' && /one before/.test(label)), 'and Shift+Tab');
  await t.snap('shortcuts-card');
}
await t.key('Escape');

// --- read mode ----------------------------------------------------------------------------------

await fresh(AT - 1);
await t.key('ArrowRight');
await t.key('ArrowRight');
ui.set({ read: true });
await t.settle();
t.equal([tints(), commands.can('alternatives.next')], [0, false], 'read mode: no tint, no cycling');
ui.set({ read: false });

// --- the keys are the person's to change --------------------------------------------------------

{
  let heard = false;
  const stop = keys.on(() => (heard = true));
  await t.call('test.keys', { text: '{ "keys": { "alternatives.next": ["Ctrl+."], "alternatives.previous": [] } }' });
  await t.until(() => heard, 2000, 'the page to read the keys again');
  stop();
  await fresh(AT - 1);
  await t.key('ArrowRight');
  await t.key('ArrowRight');
  await t.key('.', { ctrl: true });
  t.equal(showing('w1'), 'pressure', 'another key given to the command cycles');
  await t.key('Tab');
  t.equal([inText(), showing('w1')], [false, 'pressure'], 'and Tab, taken from it, leaves the text');
}

// --- typed, then the panel by its key: the caret comes back on the group -------------------------

await t.call('test.keys', { text: null });
await t.until(() => keys.keymap.keysFor('alternatives.next').includes('Tab'), 2000, 'Tab to be the command’s again');
{
  editor.setState({ html: '<p>A plain </p><p>Second.</p>', groups: {}, overflow: '' });
  await t.settle();
  await t.hover(700, 700);
  editor.focus();
  editor.select({ block: 0, offset: 8 });
  await t.settle();
  await t.type('word');
  await t.until(() => text(0) === 'A plain word', 2000, 'the word to be typed');
  t.equal(tints(), 0, 'a word just typed, nothing tinted');
  await t.key('a', { ctrl: true, shift: true });
  t.assert(ui.get('panel') && document.activeElement.closest('#panel'), 'Ctrl+Shift+A straight after typing opens the panel on it');
  const vid = panel.target();
  await t.type('term');
  await t.until(() => editor.groups[vid]?.variants.includes('term'), 2000, 'the variant to be typed');
  await t.key('Escape');
  await t.settle();
  t.equal([inText(), alternatives.careted(), tints()], [true, vid, 1], 'Esc: the caret is on the group, and it is tinted, though the last key in the text was a letter');
  await t.key('Tab');
  t.equal([showing(vid), inText()], ['word', true], 'and Tab goes through it');
  await t.key('Tab', { shift: true });
  t.equal(showing(vid), 'term', 'Shift+Tab back');
}

// --- an arrow that turns the group under the pointer does not tint the one under the caret -------

{
  editor.setState({
    html: '<p>One <span data-vid="a1">first</span> and <span data-vid="b1">second</span> here.</p><p>Plain.</p>',
    groups: {
      a1: { scope: 'word', variants: ['first', 'prime'], active: 0 },
      b1: { scope: 'word', variants: ['second', 'other'], active: 0 },
    },
    overflow: '',
  });
  await t.settle();
  const rb = editor.elementFor('b1').getClientRects()[0];
  await t.click(rb.left + 14, rb.top + rb.height / 2); // the caret in b1, put there by the pointer
  const ra = editor.elementFor('a1').getClientRects()[0];
  await t.hover(ra.left + 10, ra.top + ra.height / 2);
  t.equal([alternatives.hovered(), alternatives.careted(), tints()], ['a1', 'b1', 1], 'the pointer on one group, the caret in another: only the pointer’s is tinted');
  await t.key('ArrowRight');
  t.equal([showing('a1'), showing('b1'), tints()], ['prime', 'second', 1], 'an arrow turns the pointer’s group, and the caret’s is still not tinted');
  t.equal(commands.can('alternatives.next'), false, 'nor is Tab the caret’s group’s');
  await t.hover(700, 700);
  t.equal(tints(), 0, 'the pointer gone, nothing is tinted');
}
