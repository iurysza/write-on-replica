// Ctrl+N and Ctrl+P on the group the caret is on, with Vim mode off: the caret is a line in
// the text. The group is tinted once a key has moved the caret there. Tab is no key for
// versions here: it does what it always did, and takes the keyboard to the next control.
// Off a group, Ctrl+N and Ctrl+P are the text's: down a line and up one.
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
t.equal([keys.keymap.keysFor('alternatives.next'), keys.keymap.keysFor('alternatives.previous')], [['Ctrl+N'], ['Ctrl+P']], 'Ctrl+N and Ctrl+P are the keys of two commands');
t.equal([keys.keymap.keysFor('alternatives.next', 'insert'), keys.keymap.keysFor('alternatives.next', 'normal'), keys.keymap.keysFor('alternatives.next', 'visual')], [['Ctrl+N'], ['Tab', 'Ctrl+N'], ['Tab', 'Ctrl+N']], 'Ctrl+N in every mode, and Vim normal and visual modes add Tab');

// --- away from any group: as before -------------------------------------------------------------

await fresh(4);
await t.key('Tab');
t.equal([inText(), text(0), commands.can('alternatives.next')], [true, 'Most\t of the tension in a draft is in one word.', false], 'in plain text Tab writes a tab, and the keyboard stays in the text');
await fresh(4);
await t.key('n', { ctrl: true });
t.equal([editor.selection().start.block, text(0), showing('w1')], [1, plain, 'tension'], 'in plain text Ctrl+N goes down a line, as in any Mac text field');
await t.key('p', { ctrl: true });
t.equal([editor.selection().start.block, inText()], [0, true], 'and Ctrl+P up one');

// --- the caret walked onto a group --------------------------------------------------------------

await fresh(AT - 2);
t.equal(tints(), 0, 'nothing is tinted with the caret in plain text');
await t.key('ArrowRight');
await t.key('ArrowRight');
await t.key('ArrowRight');
t.equal([alternatives.careted(), tints()], ['w1', 1], 'an arrow key takes the caret into the word, and it is tinted');
await t.snap('caret-tint-insert');
await t.key('n', { ctrl: true });
t.equal([showing('w1'), text(0)], ['pressure', 'Most of the pressure in a draft is in one word.'], 'Ctrl+N shows the next');
t.equal([alternatives.careted(), tints(), editor.selection().start], ['w1', 1, { block: 0, offset: AT + 8 }], 'the caret stays on the group, at the end of the new text');
await t.key('n', { ctrl: true });
t.equal(showing('w1'), 'strain', 'again');
await t.key('n', { ctrl: true });
t.equal(showing('w1'), 'tension', 'and round');
await t.key('p', { ctrl: true });
t.equal(showing('w1'), 'strain', 'Ctrl+P goes back');
t.equal([inText(), editor.selection().start.block], [true, 0], 'and the caret never left the line');
await t.key('Tab');
t.equal([inText(), showing('w1'), text(0)], [true, 'strain', 'Most of the strain\t in a draft is in one word.'], 'Tab on the group is not a key for versions: it writes a tab, here after the group, whose versions are as they were');
await fresh(AT - 1);
await t.key('ArrowRight');
await t.key('ArrowRight');
t.equal(alternatives.careted(), 'w1', 'the caret on the group again');
await t.key('Tab', { shift: true });
t.equal([showing('w1'), text(0), inText()], ['tension', plain, true], 'nor is Shift+Tab: it writes nothing, and the keyboard stays in the text');
await fresh(AT - 1);
await t.key('ArrowRight');
await t.key('ArrowRight');
for (let i = 0; i < 8; i++) await t.key('ArrowRight');
t.equal([alternatives.careted(), tints()], [null, 0], 'the caret walked off it: the tint goes');
await t.key('n', { ctrl: true });
t.equal([showing('w1'), editor.selection().start.block], ['tension', 1], 'and Ctrl+N is the text’s again: down a line');

// --- typing in a group is typing ----------------------------------------------------------------

await fresh(AT + 3);
await t.type('x');
t.equal([editor.groups.w1.variants[0], tints()], ['tenxsion', 0], 'a letter typed into the word does not tint it');
await t.key('Tab');
t.equal([inText(), showing('w1'), tints()], [true, 'tenx\tsion', 0], 'and Tab after it writes a tab, with nothing tinted: it is typing too');
await fresh(AT + 3);
await t.type('x');
await t.key('n', { ctrl: true });
t.equal([showing('w1'), tints(), inText()], ['pressure', 1, true], 'Ctrl+N after a letter still shows the next version: the key is asked for, and the group is tinted from then');

// --- the pointer keeps what it had --------------------------------------------------------------

await fresh(AT + 3);
{
  const r = editor.elementFor('w1').getClientRects()[0];
  await t.click(r.left + 14, r.top + r.height / 2);
  t.equal([alternatives.hovered(), tints()], ['w1', 1], 'a click on the word tints it once, as under the pointer');
  await t.key('Tab');
  t.equal(inText() && /\t/.test(showing('w1')) && editor.groups.w1.active === 0, true, 'Tab after a click is not the group’s: it writes a tab where the caret is, and no other version shows');
  await t.key('z', { meta: true });
  t.equal(showing('w1'), 'tension', 'one undo takes the tab away');
  await t.click(r.left + 14, r.top + r.height / 2);
  await t.key('ArrowRight');
  t.equal(showing('w1'), 'pressure', 'and the arrows are still the hovered word’s');
  await t.key('n', { ctrl: true });
  t.equal(showing('w1'), 'strain', 'Ctrl+N goes through the group a click put the caret in');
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
t.equal(commands.can('alternatives.next'), false, 'in the panel the keys are the panel’s');
await t.key('Tab');
t.assert(document.activeElement.closest('#panel'), 'Tab goes from row to row, and the keyboard stays in the panel');
{
  // A row of the panel is a text field: Ctrl+N and Ctrl+P are its own, as in any Mac field.
  const row = document.querySelector('#panel .row .text');
  row.focus();
  await t.settle();
  const was = showing('w1');
  let prevented = null;
  const see = (event) => (prevented = event.defaultPrevented);
  document.addEventListener('keydown', see);
  await t.key('n', { ctrl: true });
  const next = prevented;
  await t.key('p', { ctrl: true });
  document.removeEventListener('keydown', see);
  t.equal([next, prevented, showing('w1'), Boolean(document.activeElement.closest('#panel'))], [false, false, was, true], 'Ctrl+N and Ctrl+P in a row of the panel are left to the field, and no version changes');
}
await t.key('Escape');
await t.settle();
t.equal([inText(), alternatives.careted(), tints()], [true, 'w1', 1], 'Esc: back in the text, on the group');
commands.run('shortcuts');
await t.settle();
t.equal(commands.can('alternatives.next'), false, 'nor behind a card');
{
  const labels = [...document.querySelectorAll('#card .shortcut')].map((row) => [row.querySelector('.label').textContent, row.querySelector('.keys').textContent]);
  t.assert(labels.some(([label, key]) => key === 'Ctrl+N' && /Next Alternative|next version/i.test(label)), 'the shortcuts card lists Ctrl+N');
  t.assert(labels.some(([label, key]) => key === 'Ctrl+P' && /Previous Alternative|one before/i.test(label)), 'and Ctrl+P');
  t.assert(!labels.some(([, key]) => key === 'Tab' || key === 'Shift+Tab'), 'and no row for Tab');
  t.assert(/Normal or Visual mode, use Tab and Shift\+Tab/i.test(document.querySelector('#card .note').textContent), 'its note says where Tab is a key for versions');
  await t.snap('shortcuts-card');
}
await t.key('Escape');

// Overflow is a field of its own too.
{
  await fresh(AT - 1);
  ui.set({ overflow: true });
  await t.settle();
  const field = document.querySelector('#overflow textarea, #overflow [contenteditable]');
  field.focus();
  await t.settle();
  let prevented = null;
  const see = (event) => (prevented = event.defaultPrevented);
  document.addEventListener('keydown', see);
  await t.key('n', { ctrl: true });
  document.removeEventListener('keydown', see);
  t.equal([prevented, commands.can('alternatives.next'), showing('w1')], [false, false, 'tension'], 'in Overflow Ctrl+N is the field’s');
  ui.set({ overflow: false });
  await t.settle();
}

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
  await t.key('n', { ctrl: true });
  t.equal([showing('w1'), editor.selection().start.block], ['pressure', 1], 'and Ctrl+N, taken from it, is the text’s: down a line');

  // Tab can be given back to the commands, here in the mode the keyboard is in with Vim off.
  heard = false;
  const again = keys.on(() => (heard = true));
  await t.call('test.keys', { text: '{ "modes": { "insert": { "alternatives.next": ["Tab"], "alternatives.previous": ["Shift+Tab"] } } }' });
  await t.until(() => heard, 2000, 'the page to read the keys again');
  again();
  await fresh(AT - 1);
  await t.key('ArrowRight');
  await t.key('ArrowRight');
  await t.key('Tab');
  t.equal([showing('w1'), inText()], ['pressure', true], 'a person’s own "modes" table gives Tab back to the command');
  await t.key('Tab', { shift: true });
  t.equal(showing('w1'), 'tension', 'and Shift+Tab');
  await t.key('n', { ctrl: true });
  t.equal(showing('w1'), 'pressure', 'while Ctrl+N keeps working beside it');
}

// --- typed, then the panel by its key: the caret comes back on the group -------------------------

await t.call('test.keys', { text: null });
await t.until(() => keys.keymap.keysFor('alternatives.next').includes('Ctrl+N') && !keys.keymap.keysFor('alternatives.next', 'insert').includes('Tab'), 2000, 'the keys to be the defaults again');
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
  await t.key('n', { ctrl: true });
  t.equal([showing(vid), inText()], ['word', true], 'and Ctrl+N goes through it');
  await t.key('p', { ctrl: true });
  t.equal(showing(vid), 'term', 'Ctrl+P back');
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
  t.equal(alternatives.armed(), true, 'the arrows are the pointer’s group’s');
  await t.key('n', { ctrl: true });
  t.equal([showing('a1'), showing('b1')], ['prime', 'other'], 'Ctrl+N turns the group the caret is in, not the pointer’s');
  t.equal([tints(), alternatives.armed()], [1, false], 'and the keyboard is at work: one group is tinted, the caret’s, and the arrows are no longer the pointer’s');
  {
    const at = editor.selection().start.offset;
    await t.key('ArrowLeft');
    t.equal([showing('a1'), showing('b1'), editor.selection().start.offset], ['prime', 'other', at - 1], 'an arrow now moves the caret, and turns nothing');
  }
  await t.hover(700, 700);
  t.equal(tints(), 0, 'the pointer moved away: nothing is tinted, the pointer was the last at work');
}
