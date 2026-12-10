// The panel, AI alternatives and the Lab's trim cache as explicit machines: what used to
// go wrong when an undo, an edit or a dismissal came while the AI was still answering.
const { editor, ui, panel, lab } = window.writeOn;
ui.set({ read: false });
await document.fonts.ready;
await t.settle();

const el = document.getElementById('panel');
const rows = () => [...el.querySelectorAll('.row')];
const rowTexts = () => rows().map((r) => r.querySelector('.text').textContent);
const docText = (i) => editor.blocks[i].runs.map((r) => r.text).join('');
const provider = () => t.call('test.ai', {});
const release = () => t.call('test.ai', { release: true });
const load = async (html, groups = {}) => {
  if (panel.isOpen()) panel.close();
  editor.setState({ html, groups: structuredClone(groups), overflow: '' });
  editor.focus();
  await t.settle();
};
/** Puts the caret at the end of row `index`'s text, as a click there would. */
const intoRow = (index) => {
  const text = rows()[index].querySelector('.text');
  text.focus({ preventScroll: true });
  getSelection().selectAllChildren(text);
  getSelection().collapseToEnd();
};
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// --- B1: an undo while asking calls the AI off; a late failure writes nothing ---------------------

await load('<p>One plain sentence here.</p>');
editor.select({ block: 0, offset: docText(0).indexOf('plain') + 2 });
panel.open();
t.equal(rowTexts(), ['plain', ''], 'a word with no alternatives waits with an empty row');
await t.call('test.ai', { set: { error: 'The gateway is not answering (503).', firstMs: 10, hold: true } });
let before = (await provider()).requests.length;
await t.type('?');
await t.type('?');
t.equal(panel.state().kind, 'asking', 'typing ?? in the empty row asks the AI');
t.assert(el.querySelector('.row.asking') !== null, 'the row is asking');
await t.until(async () => (await provider()).requests.length === before + 1, 3000, 'the request to reach the provider');
await t.key('z', { meta: true });
t.equal(panel.state().kind, 'browsing', 'Cmd+Z while asking leaves the asking state');
{
  const { requests, canceled } = await provider();
  t.assert(canceled.includes(requests.at(-1).id), 'and calls the request off');
}
t.equal(el.querySelector('.row.asking'), null, 'no row is asking any more');
await release();
await wait(150);
panel.ai.fail('a failure that comes late'); // even if one reached the panel now
await t.settle();
t.equal(rowTexts(), ['plain'], 'the real variant row keeps its own text, not ??');
t.equal(el.querySelector('.row.shake'), null, 'and nothing shakes');
t.equal(editor.groups[panel.target()].variants, ['plain'], 'the document is as it was');

// --- B5: ?? in a real "?" row forgets only the step that made that "?" -----------------------------

await load('<p>It was <span data-vid="qm0000a">fine</span> today.</p>', { qm0000a: { scope: 'word', variants: ['fine', '?'], active: 0 } });
editor.select({ block: 0, offset: docText(0).indexOf('fine') + 1 });
panel.open();
t.equal(rowTexts(), ['fine', '?'], 'a group with a real "?" variant');
await t.key('Enter');
await t.type('Y');
t.equal(editor.groups.qm0000a.variants, ['fine', '?', 'Y'], 'Y is added, its own step to undo');
await t.call('test.ai', { set: { chunks: ['late one\n'], firstMs: 10, hold: true } });
intoRow(1);
await t.settle();
await t.type('?');
t.equal(panel.state().kind, 'asking', 'a second ? in the "?" row asks the AI');
t.equal(editor.groups.qm0000a.variants, ['fine', 'Y'], 'and the "?" row is no longer a variant');
panel.close();
await release();
await wait(150);
t.equal(editor.groups.qm0000a.variants, ['fine', 'Y'], 'nothing came after the panel closed');
editor.undo();
t.equal(editor.groups.qm0000a.variants, ['fine', '?', 'Y'], 'undo brings the real "?" back: its removal was a step');
editor.undo();
t.equal(editor.groups.qm0000a.variants, ['fine', '?'], 'and the next undo takes Y away: its step was not dropped');

// --- B4: an edit around the target while it streams calls it off -----------------------------------

await load('<p>The weather was nice all week.</p>');
editor.select({ block: 0, offset: docText(0).indexOf('nice') + 1 });
panel.open();
await t.call('test.ai', { set: { chunks: ['pleasant\nlovely\nmild\n'], firstMs: 10, hold: true } });
before = (await provider()).requests.length;
t.assert(panel.ai.begin(), 'the panel asks for alternatives');
await t.until(async () => (await provider()).requests.length === before + 1, 3000, 'the request to reach the provider');
const vid = panel.target();
// The writer edits the sentence around the word while the answer is on its way.
editor.focus();
editor.select({ block: 0, offset: 0 });
await t.type('So ');
t.equal(docText(0), 'So The weather was nice all week.', 'the paragraph was edited');
{
  const { requests, canceled } = await provider();
  t.assert(canceled.includes(requests.at(-1).id), 'the stale request is called off');
}
t.equal(panel.state().kind, 'browsing', 'the panel no longer asks');
await release();
await wait(1200);
t.equal(editor.groups[vid]?.variants ?? ['nice'], ['nice'], 'no suggestion written for the old wording is added');
t.equal(el.querySelectorAll('.row.arriving').length, 0, 'and none arrives in the list');
panel.close();

// --- B9: dismiss then trim in the same task asks afresh ----------------------------------------------

const P3 = [
  'A last paragraph that the trim leaves alone, at least to begin with.',
  'It is here so that the piece is long enough for a tenth of it to be worth the taking.',
  'What goes first is padding, and this has none.',
  'What goes next is whatever the piece could do without, like this sentence about nothing much.',
  'Then come the sentences that add a little, of which this is one, though only just.',
  'And last the ones a reader would miss, if not by much.',
  'The rest stays whatever is asked, because without it there would be no piece left to speak of.',
];
const S1 = 'Much of the trouble, in my view, comes from wanting every line to stay.';
const S2 = 'It rarely works out that way.';
const SAID = [
  { s: 1, text: 'The trouble comes from wanting every line to stay.', need: 5 },
  { s: 2, text: 'It rarely works out that way.', need: 1 },
  ...[5, 4, 5, 2, 3, 4, 5].map((need, i) => ({ s: 3 + i, text: P3[i], need })),
];
await load(`<p># The short version</p><p><br></p><p>${S1} ${S2}</p><p><br></p><p>${P3.join(' ')}</p>`);
editor.select({ block: 4, offset: 0 });
lab.forget();
const json = JSON.stringify({ sentences: SAID });
await t.call('test.ai', { set: { chunks: [json.slice(0, 40), json.slice(40)], firstMs: 10, everyMs: 10, hold: true } });
before = (await provider()).requests.length;
const menu = document.getElementById('labmenu');
const level = (name) => [...menu.querySelectorAll('.level')].find((button) => button.querySelector('.name').textContent === name);
if (!ui.get('lab')) await t.click(...t.center('#lab'));
await t.until(() => menu.getAnimations({ subtree: false }).length === 0, 1500, 'the Lab popover to open');
await t.click(...t.center(level('Slight trim')));
t.equal(lab.pass(), 'reading', 'the trim pass is reading');
await t.until(async () => (await provider()).requests.length === before + 1, 3000, 'the first request to reach the provider');
// In one task: the pass is put away, and a trim is chosen again.
lab.dismiss();
level('Slight trim').click();
t.equal(lab.pass(), 'reading', 'the new pass reads');
await t.until(async () => (await provider()).requests.length === before + 2, 3000, 'a fresh request, not the cancelled one');
{
  const { requests, canceled } = await provider();
  t.assert(canceled.includes(requests.at(-2).id), 'the first request was called off');
  t.assert(!canceled.includes(requests.at(-1).id), 'the fresh one was not');
}
await release();
await t.until(() => lab.pass() === 'proposal', 5000, 'the fresh pass to reach its proposal instead of sticking in reading');
t.equal(lab.read(), true, 'and its answer is kept');
lab.dismiss();
