// The width of the writing column: chosen in Settings ▸ Appearance ▸ Text, from narrow up
// to wide and full; live-synced across open windows; marks, block caret and source view
// re-measure immediately when the width changes.
const { editor, ui, textWidth } = window.writeOn;
ui.set({ read: false, vim: true });
await document.fonts.ready;

const settings = (params = {}) => t.call('test.settings', params);
const pageEl = document.getElementById('page');
const root = document.getElementById('editor');
const caretEl = document.getElementById('vim-caret');
const pageWidth = () => pageEl.getBoundingClientRect().width;
const saved = async () => (await t.call('settings.get', {})).textWidth ?? null;

editor.setState({
  html:
    '<p data-h="1"><span data-vid="s1">A heading</span></p>' +
    '<p>One <span data-vid="w1">plain</span> word here, and then a good many more of them so that the paragraph wraps differently at every column width we pick from narrow all the way up to full.</p>' +
    '<p data-vid="p1">Another paragraph, with a version of its own, long enough to wrap over several lines at narrow and usual widths and widen cleanly when given more room.</p>',
  groups: {
    s1: { scope: 'sentence', active: 0, variants: ['A heading', 'A title'] },
    w1: { scope: 'word', active: 0, variants: [{ text: 'plain' }, { text: 'simple' }] },
    p1: { scope: 'paragraph', active: 0, variants: ['Another paragraph, with a version of its own, long enough to wrap over several lines at narrow and usual widths and widen cleanly when given more room.', 'Another.'] },
  },
  overflow: '',
});
await t.settle();
editor.focus();
editor.select({ block: 1, offset: 60 });
await t.settle();

// --- default ------------------------------------------------------------------------------------

t.equal([textWidth.width, await saved()], ['usual', null], 'starts at usual width with nothing written to settings');
t.equal(document.documentElement.style.getPropertyValue('--column'), '', 'no inline --column override at default');
t.near(pageWidth(), 780, 0.5, 'default column is 780px');

const shown = await settings({ section: 'appearance' });
t.equal(shown.textWidth, 'usual', 'Settings shows usual selected');
t.equal(shown.clipped, [], 'Settings Appearance has no clipped text');
t.assert(
  shown.textWidths[0].startsWith('Narrow') &&
    shown.textWidths.includes('Default (780 px)') &&
    shown.textWidths.at(-1) === 'Full',
  `Settings offers widths from narrow to full with usual marked: ${shown.textWidths.join(', ')}`,
);

// --- Swift and JS agree on kept values ----------------------------------------------------------
{
  const { widthFrom } = await import('./dist/modules/textwidth.js');
  const kept = ['narrow', 'compact', 'usual', 'wide', 'wider', 'full', true, false, 780, '780', 'huge', null];
  const shell = [];
  for (const value of kept) shell.push((await t.call('test.textWidth', { kept: value })).width);
  t.equal(shell, kept.map(widthFrom), `shell and page agree on kept textWidth values: ${JSON.stringify(kept)}`);
  t.equal([shell[0], shell[5], shell[6], shell[10]], ['narrow', 'full', 'usual', 'usual'], 'known ids pass, odd values fall back to usual');
}

// --- width changes relayout marks and block caret immediately -----------------------------------

const checkAlignment = (label) => {
  const pageBox = pageEl.getBoundingClientRect();
  t.near(pageBox.left, innerWidth - pageBox.right, 1, `${label}: column stays centered`);
  t.assert(document.documentElement.scrollWidth <= window.innerWidth, `${label}: nothing overflows horizontally`);

  // Word underline stays under its word (without calling decor.draw() manually).
  const wordBox = root.querySelector('[data-vid="w1"]').getBoundingClientRect();
  const wordLine = document.querySelector('#decor .mark[data-vid="w1"] .line').getBoundingClientRect();
  t.near(wordLine.left, wordBox.left, 1.5, `${label}: word underline left stays aligned`);
  t.near(wordLine.top, wordBox.bottom, 5, `${label}: word underline stays beneath word`);

  // Paragraph bar stays 19.1px left of its paragraph and inside the window.
  const paraBox = root.querySelector('[data-vid="p1"]').getBoundingClientRect();
  const paraBar = document.querySelector('#decor .mark[data-vid="p1"] .line').getBoundingClientRect();
  t.near((paraBar.left + paraBar.right) / 2, paraBox.left - 19.1, 1.5, `${label}: paragraph bar tracks column edge`);
  t.assert(paraBar.left >= 4, `${label}: paragraph bar stays inside window (${paraBar.left})`);

  // Vim block caret stays on top of its character.
  const pos = editor.selection().start;
  const charBoxes = [...editor.rangeFor(pos.block, pos.offset, pos.offset + 1).getClientRects()].filter((b) => b.height > 0);
  const charBox = charBoxes.findLast((b) => b.width > 0) ?? charBoxes[charBoxes.length - 1];
  const caretBox = caretEl.getBoundingClientRect();
  t.assert(caretEl.classList.contains('is-showing'), `${label}: block caret stays visible`);
  t.near(caretBox.left, charBox.left, 1, `${label}: block caret left aligns with character`);
  t.near(caretBox.top, charBox.top, 1, `${label}: block caret top aligns with character`);
};

for (const [id, expected] of [
  ['narrow', 600],
  ['wide', 920],
  ['wider', 1120],
  ['full', innerWidth - 88],
]) {
  const res = await settings({ textWidth: id });
  t.equal(res.textWidth, id, `Settings selects ${id}`);
  await t.until(() => textWidth.width === id, 2000, `page width to become ${id}`);
  await t.settle();
  t.near(pageWidth(), expected, 1, `${id}: column width is ${expected}px`);
  t.equal(await saved(), id, `${id}: persisted in settings`);
  checkAlignment(id);
  if (id === 'narrow' || id === 'wide' || id === 'full') await t.snap(`textwidth-${id}`);
}

// Source view relayout stays clean while open across width change.
await t.key('u', { ctrl: true });
await t.until(() => ui.get('source'), 1500, 'source view to open');
await settings({ textWidth: 'compact' });
await t.until(() => textWidth.width === 'compact', 2000, 'page width to become compact while source open');
await t.settle();
const sourceLines = [...document.querySelectorAll('#source .line')];
t.assert(sourceLines.length > 0 && sourceLines.every((el) => parseFloat(el.style.height) > 0), 'source view lines keep valid fitted heights');
await t.key('Escape');
await t.until(() => !ui.get('source'), 1500, 'source view to close');

// Returning to usual clears inline --column property.
await settings({ textWidth: 'usual' });
await t.until(() => textWidth.width === 'usual', 2000, 'page width to return to usual');
await t.settle();
t.equal(document.documentElement.style.getPropertyValue('--column'), '', 'usual removes inline --column override');
t.near(pageWidth(), 780, 0.5, 'back to 780px');
checkAlignment('usual');

// --- live sync across open windows --------------------------------------------------------------

await t.call('test.multiWindow', { enabled: true });
await t.call('test.pick', { path: ['File', 'New'] });
await t.until(async () => {
  const shell = await t.call('test.shell', {});
  return shell.openWindows.length === 2 && shell.openWindows[1].ready;
}, 4000, 'second window to open');

const otherWidth = async () =>
  (
    await t.call('test.window', {
      index: 1,
      action: 'eval',
      js: 'return [window.writeOn.textWidth.width, Math.round(document.getElementById("page").getBoundingClientRect().width)];',
    })
  ).value;

t.equal(await otherWidth(), ['usual', 780], 'second window opens at usual width');

await settings({ textWidth: 'wide' });
await t.until(() => textWidth.width === 'wide', 2000, 'first window becomes wide');
await t.until(async () => (await otherWidth())[0] === 'wide', 2000, 'second window becomes wide');
t.equal(await otherWidth(), ['wide', 920], 'second window column updates live to 920px');

// A third window opened afterward opens with the chosen width.
await t.call('test.pick', { path: ['File', 'New'] });
await t.until(async () => {
  const shell = await t.call('test.shell', {});
  return shell.openWindows.length === 3 && shell.openWindows[2].ready;
}, 4000, 'third window to open');
const third = (
  await t.call('test.window', {
    index: 2,
    action: 'eval',
    js: 'return [window.writeOn.textWidth.width, Math.round(document.getElementById("page").getBoundingClientRect().width)];',
  })
).value;
t.equal(third, ['wide', 920], 'new window opens with the persisted text width');
