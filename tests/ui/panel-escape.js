// Escape closes the alternatives panel even after focus moves out of it (design spec 6.5):
// clicking the target word itself, a blank line or the bare page margin moves focus to the
// editor while keeping the panel open, and Esc must still close it — after any topmost
// overlay (context menu, cards, source view, Lab popover or walkthrough) has had its own
// Esc first, and never while an input method is composing.
const { editor, ui, panel, cards, lab } = window.writeOn;
ui.set({ read: false });
await document.fonts.ready;

editor.setState({
  html:
    '<p><br></p><p># A short test page</p><p><br></p>' +
    '<p>Most of the <span data-vid="tens10n">tension</span> in a draft is in one word.</p>' +
    '<p><br></p><p>Another line with a plain word.</p>',
  groups: {
    tens10n: { scope: 'word', variants: ['tension', 'pressure'], active: 0 },
  },
  overflow: 'Spare note in overflow.',
});
await t.settle();

const P1 = 3;
const BLANK = 4;
const P2 = 5;

const openOn = async (block, needle) => {
  const text = editor.blocks[block].runs.map((r) => r.text).join('');
  editor.select({ block, offset: text.indexOf(needle) + 2 });
  await t.settle();
  t.equal(panel.open(), true, `the panel opens on "${needle}"`);
  await t.until(() => ui.get('panel') && panel.target() !== null, 1500, 'the panel to open');
};

// Clicking the target word itself leaves focus in the editor; Esc still closes the panel.
await openOn(P1, 'tension');
await t.click(...t.pointOfText('tension'));
t.equal(document.activeElement, editor.root, 'clicking the target word moves focus to the editor');
t.equal(ui.get('panel'), true, 'while the panel stays open');
await t.key('Escape');
await t.until(() => !ui.get('panel'), 1500, 'Esc to close the panel after clicking the target word');
t.equal(panel.target(), null, 'nothing is targeted');

// Clicking a blank line moves focus to the editor; Esc closes the panel and dissolves a fresh target.
await openOn(P2, 'plain');
const freshVid = panel.target();
const blank = editor.blockElement(BLANK).getBoundingClientRect();
await t.click(blank.left + 200, blank.top + 18);
t.equal([document.activeElement === editor.root, ui.get('panel')], [true, true], 'clicking a blank line keeps the panel open with focus in the editor');
await t.key('Escape');
await t.until(() => !ui.get('panel'), 1500, 'Esc to close the panel after clicking a blank line');
t.equal(editor.groups[freshVid], undefined, 'and the untouched target dissolves back to plain text');

// Clicking the bare page margin beside the text moves focus to the editor; Esc still closes the panel.
await openOn(P1, 'tension');
await t.click(innerWidth - 40, editor.blockElement(P1).getBoundingClientRect().top + 12);
t.equal([document.activeElement === editor.root, ui.get('panel')], [true, true], 'clicking the page margin moves focus to the editor while keeping the panel open');
await t.key('Escape');
await t.until(() => !ui.get('panel'), 1500, 'Esc to close the panel after clicking the margin');

// Topmost overlays still get Escape first: one Esc closes the overlay, the next closes the panel.
await openOn(P1, 'tension');
await t.click(...t.center('#lab'));
await t.until(() => ui.get('lab'), 1500, 'the Lab popover to open');
await t.key('Escape');
t.equal([ui.get('lab'), ui.get('panel')], [false, true], 'first Esc closes the Lab popover and leaves the panel open');
await t.key('Escape');
t.equal(ui.get('panel'), false, 'second Esc closes the panel');

await openOn(P1, 'tension');
await t.rightClick(...t.pointOfText('tension'));
await t.until(() => document.getElementById('menu').classList.contains('is-open'), 1500, 'the context menu to open');
await t.key('Escape');
t.equal([document.getElementById('menu').classList.contains('is-open'), ui.get('panel')], [false, true], 'first Esc closes the context menu and leaves the panel open');
await t.key('Escape');
t.equal(ui.get('panel'), false, 'second Esc closes the panel');

// Cards (shortcuts, lab-guide) take Escape first.
await openOn(P1, 'tension');
cards.open('lab-guide');
t.equal(cards.showing(), 'lab-guide', 'the Lab guide card opens over the panel');
await t.key('Escape');
t.equal([cards.showing(), ui.get('panel')], [null, true], 'first Esc closes the card and leaves the panel open');
await t.key('Escape');
t.equal(ui.get('panel'), false, 'second Esc closes the panel');

await openOn(P1, 'tension');
await t.click(...t.center('#open-shortcuts'));
t.equal(cards.showing(), 'shortcuts', 'the shortcuts card opens over the panel');
await t.key('Escape');
t.equal([cards.showing(), ui.get('panel')], [null, true], 'first Esc closes the shortcuts card and leaves the panel open');
await t.key('Escape');
t.equal(ui.get('panel'), false, 'second Esc closes the panel');

// Source view (Ctrl+U) takes Escape first.
await openOn(P1, 'tension');
await t.key('u', { ctrl: true });
await t.until(() => ui.get('source'), 1500, 'the source view to open');
await t.key('Escape');
t.equal([ui.get('source'), ui.get('panel')], [false, true], 'first Esc closes the source view and leaves the panel open');
await t.key('Escape');
t.equal(ui.get('panel'), false, 'second Esc closes the panel');

// Lab trim walkthrough takes Escape first (returning to the trim summary), then the next Esc closes the panel.
{
  const SAID = [
    { s: 1, text: 'The tension in a draft is in one word.', need: 5 },
    { s: 2, text: 'Another line with a plain word.', need: 5 },
  ];
  lab.forget();
  await t.call('test.ai', { set: { chunks: [JSON.stringify({ sentences: SAID })], firstMs: 40, everyMs: 20 } });
  await t.click(...t.center('#lab'));
  await t.until(() => document.getElementById('labmenu').getAnimations({ subtree: false }).length === 0, 1500, 'the Lab popover to open');
  const slight = [...document.querySelectorAll('#labmenu .level')].find((b) => b.querySelector('.name').textContent === 'Slight trim');
  await t.click(...t.center(slight));
  await t.until(() => lab.pass() === 'proposal', 4000, 'the trim proposal to arrive');
  const walkBtn = [...document.querySelectorAll('#labcard .actions button')].find((b) => (b.querySelector('.label')?.textContent ?? b.textContent) === 'Walk through');
  await t.click(...t.center(walkBtn));
  t.equal(lab.pass(), 'walking', 'the Lab enters walk-through mode');
  await openOn(P1, 'tension');
  await t.key('Escape');
  t.equal([lab.pass(), ui.get('panel')], ['proposal', true], 'first Esc exits Lab walkthrough back to summary and leaves the panel open');
  await t.key('Escape');
  t.equal(ui.get('panel'), false, 'second Esc closes the panel');
  lab.dismiss();
}

// Esc in the Overflow textarea closes the open panel and returns focus to the page; with no panel open, Esc stays in Overflow.
{
  const field = document.querySelector('#overflow textarea');
  ui.set({ overflow: true });
  await openOn(P1, 'tension');
  field.focus();
  t.equal(document.activeElement, field, 'focus is in the Overflow textarea');
  await t.key('Escape');
  t.equal([ui.get('panel'), document.activeElement === editor.root], [false, true], 'Esc in Overflow closes the panel and returns focus to the editor');
  field.focus();
  await t.key('Escape');
  t.equal(document.activeElement, field, 'with no panel open, Esc in Overflow leaves focus in Overflow');
  ui.set({ overflow: false });
}

// Esc during IME composition does not close the panel (in a panel row or in the editor).
{
  await openOn(P1, 'tension');
  const inRow = new KeyboardEvent('keydown', { key: 'Escape', isComposing: true, bubbles: true, cancelable: true });
  document.activeElement.dispatchEvent(inRow);
  t.equal([ui.get('panel'), inRow.defaultPrevented], [true, false], 'composing Esc in a panel row leaves the panel open and is not consumed');
  await t.click(...t.pointOfText('tension'));
  const inEditor = new KeyboardEvent('keydown', { key: 'Escape', isComposing: true, bubbles: true, cancelable: true });
  editor.root.dispatchEvent(inEditor);
  t.equal([ui.get('panel'), inEditor.defaultPrevented], [true, false], 'composing Esc in the editor leaves the panel open and is not consumed');
  await t.key('Escape');
  t.equal(ui.get('panel'), false, 'non-composing Esc still closes the panel');
}
