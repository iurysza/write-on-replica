// UI font size (Settings ▸ Appearance ▸ Interface): Small, Default, Large.
// Scales all web chrome (cards, Lab menu/card/tip, Command Palette, Review sidebar,
// Overflow, Alternatives panel, Source view, context menu, tooltips, word count, Vim badge)
// while leaving editor prose size controlled solely by Text size. Syncs live across windows.
const { editor, ui, uiSize, cards, palette, review, theme } = window.writeOn;
ui.set({ read: false, vim: true });
await document.fonts.ready;

const settings = (params = {}) => t.call('test.settings', params);
const $ = (s) => document.querySelector(s);
const px = (el) => parseFloat(getComputedStyle(el).fontSize);
const saved = async () => (await t.call('settings.get', {})).uiSize ?? null;

editor.setState({
  html:
    '<p data-h="1">UI font size check</p>' +
    '<p>The editor prose stays at 20px while chrome controls, cards, and panels scale cleanly.</p>',
  groups: {},
  overflow: 'Notes kept in Overflow.',
});
await t.settle();
editor.focus();
editor.select({ block: 1, offset: 4 });
await t.settle();

// --- 1. Default state & Settings control ---------------------------------------------------------

t.equal([uiSize.size, await saved()], ['usual', null], 'starts at default UI size with nothing persisted');
t.equal(document.documentElement.style.getPropertyValue('--ui-scale'), '', 'no inline --ui-scale at default');
t.near(px($('#editor')), 20, 0.2, 'editor prose starts at 20px');

const shown = await settings({ section: 'appearance', dark: true, size: [780, 1140], picture: 'settings-appearance-uisize-dark' });
await settings({ section: 'appearance', dark: false, size: [780, 1140], picture: 'settings-appearance-uisize-light' });
t.equal(shown.uiSize, 'usual', 'Settings selects Default');
t.equal(shown.uiSizes, ['Small', 'Default', 'Large'], 'Settings offers Small, Default, Large');
t.equal(shown.clipped, [], 'Appearance has no clipped text');

// --- 2. Swift and JS parity on kept values -------------------------------------------------------
{
  const { uiSizeFrom } = await import('./dist/modules/uisize.js');
  const kept = ['small', 'usual', 'default', 'large', true, false, 14, 'xl', '', null];
  const shell = [];
  for (const value of kept) shell.push((await t.call('test.uiSize', { kept: value })).size);
  t.equal(shell, kept.map(uiSizeFrom), `shell and page agree on kept uiSize values: ${JSON.stringify(kept)}`);
  t.equal([shell[0], shell[2], shell[3], shell[7]], ['small', 'usual', 'large', 'usual'], 'known ids pass, default alias resolves, odd values fall back');
}

// --- 3. Measure chrome scaling vs fixed editor prose across Small / Default / Large --------------

const measureAll = async (id) => {
  const res = await settings({ uiSize: id });
  t.equal(res.uiSize, id, `Settings selects ${id}`);
  await t.until(() => uiSize.size === id, 2000, `page uiSize to become ${id}`);
  await t.settle();

  const editorSize = px($('#editor'));
  const wordcountSize = px($('#wordcount'));
  const vimSize = px($('#vim-mode'));

  // Open Lab guide card for measurement and visual comparison snapshot.
  cards.open('lab-guide');
  await t.until(() => $('#card').getAnimations({ subtree: false }).length === 0, 1500, `${id}: card entrance animation`);
  await t.settle();
  const cardTitleSize = px($('#card .title'));
  const cardEntrySize = px($('#card .entry .label'));
  const cardAboutSize = px($('#card .entry .about'));
  const cardBox = $('#card').getBoundingClientRect();
  t.assert(cardBox.top >= 16 && cardBox.bottom <= innerHeight - 16, `${id}: Lab guide card stays inside window`);
  if (id === 'small') await t.snap('uisize-small');
  else if (id === 'usual') await t.snap('uisize-default');
  else if (id === 'large') await t.snap('uisize-large');
  cards.close();
  await t.settle();

  // Command palette scales too.
  palette.open();
  await t.settle();
  const paletteQuerySize = px($('#palette .query'));
  const paletteRowSize = px($('#palette .row'));
  palette.close();
  await t.settle();

  // Review sidebar scales too.
  review.open();
  await t.settle();
  const reviewEmptySize = px($('#review .review-empty'));
  review.close();
  await t.settle();

  // Overflow and Source view scale too.
  ui.set({ overflow: true });
  await t.settle();
  const overflowSize = px($('#overflow .text'));
  ui.set({ overflow: false });
  await t.settle();

  await t.key('u', { ctrl: true });
  await t.until(() => ui.get('source'), 1500, 'source view to open');
  const sourceSize = px($('#source .body'));
  await t.key('Escape');
  await t.until(() => !ui.get('source'), 1500, 'source view to close');

  return {
    editorSize,
    wordcountSize,
    vimSize,
    cardTitleSize,
    cardEntrySize,
    cardAboutSize,
    paletteQuerySize,
    paletteRowSize,
    reviewEmptySize,
    overflowSize,
    sourceSize,
  };
};

const small = await measureAll('small');
const usual = await measureAll('usual');
const large = await measureAll('large');

// Editor prose stays strictly 20px across every UI font size!
t.near(small.editorSize, 20, 0.2, 'editor prose unchanged at Small');
t.near(usual.editorSize, 20, 0.2, 'editor prose unchanged at Default');
t.near(large.editorSize, 20, 0.2, 'editor prose unchanged at Large');

// Every measured chrome surface grows strictly Small < Default < Large.
for (const key of [
  'wordcountSize',
  'vimSize',
  'cardTitleSize',
  'cardEntrySize',
  'cardAboutSize',
  'paletteQuerySize',
  'paletteRowSize',
  'reviewEmptySize',
  'overflowSize',
  'sourceSize',
]) {
  t.assert(
    small[key] < usual[key] && usual[key] < large[key],
    `${key} scales Small (${small[key]}) < Default (${usual[key]}) < Large (${large[key]})`,
  );
}

// Returning to default removes inline --ui-scale override.
await settings({ uiSize: 'usual' });
await t.until(() => uiSize.size === 'usual', 2000, 'page uiSize to return to usual');
t.equal(document.documentElement.style.getPropertyValue('--ui-scale'), '', 'default clears inline --ui-scale');

// --- 4. Visual snapshots of redesigned Lab guide (Tokyo Night dark + Write On Light) & Shortcuts ---

await settings({ section: 'appearance', themeMode: 'dark', themeList: 'dark', theme: 'tokyo-night' });
await t.until(() => theme.shown === 'tokyo-night', 3000, 'Tokyo Night dark theme to apply');
cards.open('lab-guide');
await t.until(() => $('#card').getAnimations({ subtree: false }).length === 0, 1500, 'card animation');
await t.snap('lab-guide-tokyo-night');
cards.close();

cards.open('shortcuts');
await t.until(() => $('#card').getAnimations({ subtree: false }).length === 0, 1500, 'shortcuts card animation');
await t.snap('shortcuts-tokyo-night');
cards.close();

await settings({ section: 'appearance', themeMode: 'light' });
await t.until(() => theme.shown === 'write-on-light', 3000, 'Write On Light theme to apply');
cards.open('lab-guide');
await t.until(() => $('#card').getAnimations({ subtree: false }).length === 0, 1500, 'light card animation');
await t.snap('lab-guide-light');
cards.close();

await settings({ section: 'appearance', themeMode: 'dark', themeList: 'dark', theme: 'write-on' });
await t.until(() => theme.shown === 'write-on', 3000, 'Write On dark theme restored');

// --- 5. Live sync across open windows + new window inherits persisted uiSize ---------------------

await t.call('test.multiWindow', { enabled: true });
await t.call('test.pick', { path: ['File', 'New'] });
await t.until(async () => {
  const shell = await t.call('test.shell', {});
  return shell.openWindows.length === 2 && shell.openWindows[1].ready;
}, 4000, 'second window to open');

const otherState = async (index = 1) =>
  (
    await t.call('test.window', {
      index,
      action: 'eval',
      js: 'return [window.writeOn.uiSize.size, parseFloat(getComputedStyle(document.getElementById("wordcount")).fontSize), parseFloat(getComputedStyle(document.getElementById("editor")).fontSize)];',
    })
  ).value;

const secondBefore = await otherState(1);
t.equal(secondBefore[0], 'usual', 'second window opens at default uiSize');

await settings({ uiSize: 'large' });
await t.until(() => uiSize.size === 'large', 2000, 'first window becomes large');
await t.until(async () => (await otherState(1))[0] === 'large', 2000, 'second window becomes large');
const secondAfter = await otherState(1);
t.assert(secondAfter[1] > secondBefore[1], 'second window chrome font size grew live');
t.near(secondAfter[2], 20, 0.2, 'second window editor prose stayed 20px');

await t.call('test.pick', { path: ['File', 'New'] });
await t.until(async () => {
  const shell = await t.call('test.shell', {});
  return shell.openWindows.length === 3 && shell.openWindows[2].ready;
}, 4000, 'third window to open');
const third = await otherState(2);
t.equal(third[0], 'large', 'new window inherits persisted large uiSize');
t.near(third[2], 20, 0.2, 'new window editor prose stays 20px');
