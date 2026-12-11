// The font of the text of the piece: one of the short list in Settings, or any font on the
// Mac through "Other…". The writing follows (the piece, its versions in the panel, Overflow,
// the source view); the labels of the page do not. What is measured from the text, the
// marks of alternatives and Vim's block caret, stays with it in a serif and in a font
// whose letters differ in width, small and large. Kept between launches: font-kept.js. A
// font that is not on the Mac: font-missing.js.
const { editor, ui, commands, font, decor, textSize } = window.writeOn;
const { nameFrom, FONTS } = await import('./dist/modules/font.js');
ui.set({ read: false });
await document.fonts.ready;

const settings = (params = {}) => t.call('test.settings', params);
const root = document.getElementById('editor');
// WebKit writes a family back with or without its quotes: the first name is what counts.
const first = (value) => value.split(',')[0].trim().replace(/^"|"$/g, '');
const family = (selector) => first(getComputedStyle(document.querySelector(selector)).fontFamily);
const saved = async () => (await t.call('settings.get', {})).font ?? null;

editor.setState({
  html: '<p data-h="1"><span data-vid="s1">A heading</span></p><p>One <span data-vid="w1">plain</span> word here, with an <span data-vid="w2">illimitable</span> one and a <span data-vid="w3">WWMMWW</span> one, and then a good many more of them so that the paragraph runs on to a second line and a third at any size there is.</p><p data-vid="p1">Another paragraph, with a version of its own, and long enough to run over a line or two at the smallest size as well as the largest.</p>',
  groups: {
    s1: { scope: 'sentence', active: 0, variants: ['A heading', 'A title'] },
    w1: { scope: 'word', active: 0, variants: ['plain', 'simple'] },
    w2: { scope: 'word', active: 0, variants: ['illimitable', 'endless'] },
    w3: { scope: 'word', active: 0, variants: ['WWMMWW', 'wide'] },
    p1: { scope: 'paragraph', active: 0, variants: ['Another paragraph, with a version of its own, and long enough to run over a line or two at the smallest size as well as the largest.', 'Another.'] },
  },
  overflow: 'Kept for later.',
});
await t.settle();

// Where the mark of a word is, measured from its text.
const under = (vid) => {
  const word = root.querySelector(`[data-vid="${vid}"]`).getBoundingClientRect();
  const line = document.querySelector(`#decor .mark[data-vid="${vid}"] .line`).getBoundingClientRect();
  const dots = [...document.querySelectorAll(`#decor .mark[data-vid="${vid}"] .dot`)].map((dot) => dot.getBoundingClientRect());
  return {
    below: line.top - word.bottom,
    left: line.left - word.left,
    right: line.right - word.right,
    dotsBelow: dots[0].top - word.bottom,
    dotsInside: dots.every((dot) => dot.left >= word.left - 1 && dot.right <= word.right + 1),
    wordWidth: word.width,
  };
};
const marks = () => Object.fromEntries(['w1', 'w2', 'w3'].map((vid) => [vid, under(vid)]));

// --- as the app comes --------------------------------------------------------------------------

{
  const shown = await settings({ section: 'appearance' });
  t.equal([font.chosen, font.shown, await saved()], ['IBM Plex Mono', 'IBM Plex Mono', null], 'the text is in IBM Plex Mono, and nothing is kept about it');
  t.equal(shown.font, 'IBM Plex Mono', 'Settings shows it');
  t.equal(shown.fonts, [...FONTS.map((f) => f.name), 'Other…'], `and offers the short list, then Other…: ${shown.fonts.join(', ')}`);
  t.assert(family('#editor') === 'IBM Plex Mono', `the piece is set in it: ${family('#editor')}`);
  // Every name on the short list is a font this Mac can set text in.
  const { resolves } = await import('./dist/modules/features/font.js');
  const { familyOf } = await import('./dist/modules/font.js');
  t.equal(FONTS.filter((f) => !resolves(familyOf(f.name))).map((f) => f.name), [], 'every font on the short list is on this Mac');
}
decor.draw();
const usual = marks();
t.log(`marks in IBM Plex Mono at 20px: ${JSON.stringify(usual)}`);

// --- one of the short list -----------------------------------------------------------------------

{
  const shown = await settings({ font: 'Charter' });
  await t.until(() => font.shown === 'Charter', 1500, 'the window to follow Settings');
  t.equal([shown.font, await saved()], ['Charter', 'Charter'], 'Charter is chosen, and kept');
  t.assert(family('#editor') === 'Charter', `the piece is set in it: ${family('#editor')}`);
  t.assert(family('#overflow .text') === 'Charter', 'and so is Overflow');
  t.assert(family('#source .body') === 'Charter', 'and the source view');
  t.assert(family('#wordcount') === 'IBM Plex Mono' && family('#menu') === 'IBM Plex Mono', 'the labels of the page keep their own');
  t.assert(document.documentElement.style.getPropertyValue('--write').endsWith('"IBM Plex Mono", ui-monospace, Menlo, monospace'), 'with the usual font behind it, for a letter Charter lacks');
  // A serif whose letters differ in width: narrow letters make a narrower word than wide ones.
  await t.settle();
  decor.draw();
  const now = marks();
  t.log(`marks in Charter at 20px: ${JSON.stringify(now)}`);
  t.assert(now.w2.wordWidth < usual.w2.wordWidth * 0.75 && now.w3.wordWidth > now.w2.wordWidth, `the words are as wide as their letters (${now.w2.wordWidth.toFixed(1)}, ${now.w3.wordWidth.toFixed(1)})`);
  for (const vid of ['w1', 'w2', 'w3']) {
    t.near(now[vid].left, usual[vid].left, 0.6, `the line under ${vid} begins where it did against its word`);
    t.near(now[vid].right, usual[vid].right, 0.6, `and ends where it did`);
    t.near(now[vid].below, usual[vid].below, 1.6, `as far under the text`);
    t.assert(now[vid].dotsInside, `and its dots are under the word (${vid})`);
  }
  await t.snap('font-charter');
}

// The versions in the panel are in the font too.
{
  editor.select({ block: 1, offset: 5 });
  commands.run('alternatives');
  // The panel slides in from the left: it is in the picture once it has come to rest.
  const panelEl = document.getElementById('panel');
  await t.until(() => document.body.classList.contains('is-panel') && panelEl.getBoundingClientRect().left >= 0, 1500, 'the panel to slide in');
  const row = document.querySelector('#panel .row .text') ?? document.querySelector('#panel .row');
  if (row) t.assert(first(getComputedStyle(row).fontFamily) === 'Charter', `the versions in the panel are set in it: ${getComputedStyle(row).fontFamily}`);
  else t.assert(false, 'the panel did not open');
  await t.snap('font-charter-panel');
  await t.key('Escape');
  await t.settle();
}

// --- small and large, serif and sans -------------------------------------------------------------

for (const [name, starts] of [['New York', 'ui-serif'], ['SF Pro', 'system-ui'], ['Charter', 'Charter']]) {
  await settings({ font: name });
  await t.until(() => font.shown === name, 1500, `${name} to show`);
  t.equal(family('#editor'), starts, `${name} is asked for as ${starts}`);
  for (const size of [12, 40]) {
    textSize.set(size);
    await t.settle();
    decor.draw();
    const now = marks();
    const scale = size / 20;
    for (const vid of ['w1', 'w2', 'w3']) {
      const word = root.querySelector(`[data-vid="${vid}"]`).getBoundingClientRect();
      const line = document.querySelector(`#decor .mark[data-vid="${vid}"] .line`).getBoundingClientRect();
      t.assert(line.top >= word.top + word.height * 0.55 && line.top <= word.bottom + 14 * scale, `${name} ${size}px: the line is under ${vid}'s letters, not through them or far below (${(line.top - word.bottom).toFixed(1)})`);
      t.assert(Math.abs(line.left - word.left) <= 3 * scale + 1 && Math.abs(line.right - word.right) <= 3 * scale + 1, `${name} ${size}px: and as wide as the word (${(line.left - word.left).toFixed(1)}, ${(line.right - word.right).toFixed(1)})`);
      t.assert(now[vid].dotsInside && now[vid].dotsBelow > now[vid].below - 1, `${name} ${size}px: with its dots under the line and the word`);
    }
    await t.snap(`font-${name.toLowerCase().replace(/ /g, '-')}-${size}`);
  }
  textSize.set(20);
  await t.settle();
}

// --- Vim's block caret covers one letter, whatever its width ---------------------------------------

{
  await settings({ vim: true });
  await t.until(() => ui.get('vim') === true, 1500, 'Vim mode');
  editor.focus();
  await t.key('Escape');
  const caret = document.getElementById('vim-caret');
  const text = root.querySelectorAll('p')[1].textContent;
  // (Not on the first letter of a line the paragraph has wrapped to: see the PR's findings.)
  for (const [what, offset] of [['i', text.indexOf('illimitable')], ['W', text.indexOf('WWMMWW')], ['p', text.indexOf('plain')]]) {
    editor.select({ block: 1, offset });
    await t.settle();
    const letter = editor.rangeFor(1, offset, offset + 1).getBoundingClientRect();
    const block = caret.getBoundingClientRect();
    t.equal(text[offset], what, `the caret is on ${what}`);
    t.near(block.left, letter.left, 0.6, `the block begins where ${what} does`);
    // The block is never narrower than 8px (features/vim.js), which an i in Charter is.
    t.near(block.width, Math.max(8, letter.width), 0.6, `and is as wide as ${what} (${letter.width.toFixed(1)}px), or 8px for a letter narrower than that`);
    t.assert(block.right <= editor.rangeFor(1, offset + 1, offset + 2).getBoundingClientRect().right, 'and does not reach past the letter after it');
    t.log(`block caret on ${what}: ${block.width.toFixed(2)}px`);
  }
  const widths = ['illimitable', 'WWMMWW'].map((word) => editor.rangeFor(1, text.indexOf(word), text.indexOf(word) + 1).getBoundingClientRect().width);
  t.assert(widths[1] > widths[0] * 2, `a W is more than twice an i in Charter (${widths.map((w) => w.toFixed(1)).join(', ')})`);
  await t.snap('font-charter-vim-caret');
  await settings({ vim: false });
  await t.until(() => ui.get('vim') === false, 1500, 'Vim mode off');
}

// --- Other…: any font on this Mac -------------------------------------------------------------------

{
  let shown = await settings({ otherFont: true });
  t.assert(shown.chooserFonts > 50, `Other… lists the fonts on this Mac (${shown.chooserFonts})`);
  t.equal([shown.font, font.shown], ['Charter', 'Charter'], 'and nothing has changed for having asked');
  shown = await settings({ fontSearch: 'georg' });
  t.equal([shown.chooserFirst, shown.chooserPicked, shown.chooserCanChoose], [['Georgia'], 'Georgia', true], 'typing narrows the list, and the one left is taken');
  shown = await settings({ fontSearch: 'no font is called this' });
  t.equal([shown.chooserFonts, shown.chooserCanChoose], [0, false], 'a name no font has leaves nothing to choose');
  shown = await settings({ fontCancel: true });
  t.equal([shown.font, font.shown, await saved()], ['Charter', 'Charter', 'Charter'], 'Cancel leaves the font as it was');

  await settings({ otherFont: true });
  await settings({ fontSearch: 'georg', chooserPicture: 'font-chooser-search' });
  shown = await settings({ fontChoose: true });
  await t.until(() => font.shown === 'Georgia', 1500, 'the window to follow');
  t.equal([shown.font, await saved()], ['Georgia', 'Georgia'], 'Choose sets the text in it, and it is kept');
  t.assert(shown.fonts.includes('Georgia') && shown.fonts.at(-1) === 'Other…', `Settings now lists it with the others: ${shown.fonts.join(', ')}`);
  t.assert(family('#editor') === 'Georgia', `the piece is set in it: ${family('#editor')}`);
  await t.settle();
  decor.draw();
  t.assert(marks().w1.dotsInside, 'and the marks are under their words');
  await t.snap('font-georgia');
  await settings({ section: 'appearance', picture: 'settings-font-georgia' });
}

// --- Other…, by the keyboard alone: type a name, and Return takes it -------------------------------

{
  // The field looks for what was typed a moment after the key, as it does for a person.
  const listed = async (count) => {
    let shown;
    await t.until(async () => (shown = await settings({ section: 'appearance' })).chooserFonts === count, 1500, `the list to come down to ${count}`);
    return shown;
  };
  await settings({ otherFont: true });
  await settings({ fontKeys: 'palat' });
  let shown = await listed(1);
  t.equal([shown.chooserFirst, shown.chooserPicked, shown.chooserCanChoose], [['Palatino'], 'Palatino', true], 'typing in the field narrows the list and picks out the font left');
  t.equal([shown.font, font.shown], ['Georgia', 'Georgia'], 'and nothing has changed yet');
  shown = await settings({ fontReturn: true });
  await t.until(() => font.shown === 'Palatino', 1500, 'Return in the field to choose the font');
  t.equal([shown.font, await saved()], ['Palatino', 'Palatino'], 'Return in the field chooses it, and it is kept');
  t.equal(family('#editor'), 'Palatino', 'the piece is set in it');

  // Return with nothing to take leaves everything as it was.
  await settings({ otherFont: true });
  await settings({ fontKeys: 'no font is called this' });
  shown = await listed(0);
  t.equal(shown.chooserCanChoose, false, 'a name no font has leaves nothing');
  shown = await settings({ fontReturn: true });
  t.equal([shown.font, font.shown, await saved()], ['Palatino', 'Palatino', 'Palatino'], 'and Return then chooses nothing');
  await settings({ fontCancel: true });

  // Typed and Return at once, before the field has looked: it is what was typed that is taken.
  await settings({ otherFont: true });
  shown = await settings({ fontKeys: 'georg', fontReturn: true });
  await t.until(() => font.shown === 'Georgia', 1500, 'Return straight after typing to choose');
  t.equal([shown.font, await saved()], ['Georgia', 'Georgia'], 'Return straight after the last letter takes the font typed, not the one picked out before');
}

// --- back to the usual -------------------------------------------------------------------------------

{
  const shown = await settings({ font: 'IBM Plex Mono' });
  await t.until(() => font.shown === 'IBM Plex Mono', 1500, 'the usual font');
  t.equal([shown.font, await saved(), document.documentElement.style.getPropertyValue('--write')], ['IBM Plex Mono', 'IBM Plex Mono', ''], 'IBM Plex Mono again, with nothing said to the stylesheets');
  t.assert(!shown.fonts.includes('Georgia') && !shown.fonts.includes('Palatino'), 'and the list is the short one again');
  await t.settle();
  decor.draw();
  t.equal(JSON.stringify(marks()), JSON.stringify(usual), 'the marks are where they were to begin with');
}

// --- the shell and the page read what is kept alike ----------------------------------------------

{
  const kept = ['Charter', '  Georgia ', '', '   ', 12, true, null, 'two\nlines', 'x'.repeat(100), 'x'.repeat(101), 'Odd"name'];
  const shell = [];
  for (const value of kept) shell.push((await t.call('test.font', { kept: value })).name);
  t.equal(shell, kept.map(nameFrom), 'the shell makes the same name of what is kept as the page does');
}
t.equal((await settings()).shown, false, 'and all of it without a window on the screen');
