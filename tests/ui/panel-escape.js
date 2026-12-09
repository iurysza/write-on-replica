// Escape closes the alternatives panel even after focus moves out of it (design spec 6.5):
// clicking the target word itself, a blank line or the bare page margin moves focus to the
// editor while keeping the panel open, and Esc must still close it — after any topmost
// overlay (context menu, Lab popover, source view) has had its own Esc first.
const { editor, ui, panel } = window.writeOn;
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
  overflow: '',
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
