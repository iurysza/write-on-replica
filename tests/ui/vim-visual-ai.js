// launch: --setting vim=true --setting read=false
// AI alternatives by keys alone, Vim mode on, against the scripted provider: a visual
// selection, Ctrl+Shift+G, and the caret back on the new group in normal mode with Ctrl+N to
// go through what came.
const { editor, keys, ui, panel, alternatives } = window.writeOn;
await document.fonts.ready;

const answer = (script) => t.call('test.ai', { set: script });
const provider = () => t.call('test.ai', {});
const lines = (...items) => ({ chunks: items.map((item) => `${item}\n`), firstMs: 40, everyMs: 20 });
const text = (block) => editor.blocks[block].runs.map((r) => r.text).join('');
const tints = () => document.querySelectorAll('#underlay .tint').length;
const asking = () => document.querySelector('#panel .row.asking');

editor.setState({ html: '<p>The quick brown fox jumps over the lazy dog.</p><p>A second line here.</p>', groups: {}, overflow: '' });
await t.settle();
editor.focus();
editor.select({ block: 0, offset: 0 });
await t.settle();

// --- a visual selection -------------------------------------------------------------------------

await answer(lines('fast red', 'nimble', 'swift tawny', 'speedy', 'brisk'));
await t.key('w');
await t.key('v');
await t.key('e');
await t.key('e');
t.equal(keys.mode, 'visual', 'two words selected in visual mode');
await t.key('g', { ctrl: true, shift: true });
t.assert(ui.get('panel') && asking() !== null, 'Ctrl+Shift+G opens the panel and asks at once');
const vid = panel.target();
t.equal(editor.groups[vid].variants, ['quick brown'], 'for exactly what was selected');
await t.until(async () => (await provider()).requests.length === 1, 3000, 'the request to reach the provider');
{
  const said = (await provider()).requests[0].messages.map((m) => m.content).join('\n');
  t.assert(said.includes('The [[quick brown]] fox'), 'the request marks exactly that range');
}
await t.snap('asking');
await t.until(() => editor.groups[vid]?.variants.length === 6 && asking() === null, 5000, 'the batch to come in');
t.assert(ui.get('panel') && panel.target() === vid, 'the panel stays open once AI suggestions finish');
t.equal(editor.groups[vid].variants, ['quick brown', 'fast red', 'nimble', 'swift tawny', 'speedy', 'brisk'], 'the suggestions are its variants');
await t.key('a', { ctrl: true, shift: true });
await t.until(() => !ui.get('panel'), 1500, 'Ctrl+Shift+A toggles the panel closed');
t.equal([document.activeElement === editor.root, keys.mode, document.getElementById('vim-mode').textContent], [true, 'normal', 'NORMAL'], 'the keyboard is the text’s, in normal mode');
await t.settle();
t.equal([editor.selection().collapsed, editor.selection().start, alternatives.careted(), tints()], [true, { block: 0, offset: 4 }, vid, 1], 'with the caret on the group, tinted');
await t.key('n', { ctrl: true });
t.equal(text(0), 'The fast red fox jumps over the lazy dog.', 'Ctrl+N shows the first suggestion');
await t.key('n', { ctrl: true });
t.equal(text(0), 'The nimble fox jumps over the lazy dog.', 'and the next');
await t.key('p', { ctrl: true });
await t.key('p', { ctrl: true });
t.equal([text(0), alternatives.careted()], ['The quick brown fox jumps over the lazy dog.', vid], 'Ctrl+P back to what was written');
await t.snap('after-ai');
await t.key('u');
t.equal(editor.groups[vid], undefined, 'u takes the whole batch away, and the word is plain again');

// --- the word under the caret, no selection -----------------------------------------------------

await answer(lines('hound', 'mutt', 'pup', 'cur', 'pooch'));
await t.key('$');
await t.key('b');
await t.key('g', { ctrl: true, shift: true });
await t.until(() => Object.keys(editor.groups).length === 1 && Object.values(editor.groups)[0].variants.length === 6 && asking() === null, 5000, 'the suggestions for the word under the caret');
t.assert(ui.get('panel'), 'the panel stays open after generating word suggestions in normal mode');
await t.key('Escape');
await t.until(() => !ui.get('panel'), 1500, 'Esc closes the panel back to normal mode');
{
  const [dog] = Object.keys(editor.groups);
  t.equal(editor.groups[dog].variants, ['dog', 'hound', 'mutt', 'pup', 'cur', 'pooch'], 'with no selection it is the word under the caret');
  t.equal([alternatives.careted(), keys.mode], [dog, 'normal'], 'and the caret is on it');
  await t.key('n', { ctrl: true });
  t.equal(text(0), 'The quick brown fox jumps over the lazy hound.', 'Ctrl+N goes through them');
}

// --- when it fails, the panel stays to say why --------------------------------------------------

await answer({ error: 'The gateway is not answering (503).', firstMs: 40 });
await t.key('j');
await t.key('V');
await t.key('g', { ctrl: true, shift: true });
await t.until(() => !asking(), 3000, 'the failure to come back');
t.assert(ui.get('panel'), 'the panel stays open on a failure');
t.equal(document.querySelector('#panel .hint').textContent, 'The gateway is not answering (503).', 'and says why');
await t.key('Escape');
t.equal([ui.get('panel'), keys.mode, text(1), Object.keys(editor.groups).length], [false, 'normal', 'A second line here.', 1], 'Esc closes it, and the line is as it was');
