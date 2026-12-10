// launch: --setting vim=true --setting read=false
// Vim wrapped-line vertical navigation toggle in Settings ▸ Shortcuts ▸ Vim:
// off keeps logical-paragraph j/k; on steps one visual screen line at a time in Normal and
// Visual character mode (with counts, preferred x position, and paragraph boundaries), while
// keeping Visual Line (V) and operator motions predictable and syncing across open windows.
const { editor, ui, keys, vim } = window.writeOn;
await document.fonts.ready;

const settings = (params = {}) => t.call('test.settings', params);
const pos = () => editor.selection().start;
const text = (block) => editor.blocks[block].runs.map((r) => r.text).join('');
const lines = () => editor.blocks.map((_, i) => text(i));
const caretEl = document.getElementById('vim-caret');

const charRect = (p) => {
  const t0 = text(p.block);
  if (!t0.length) return editor.blockElement(p.block).getBoundingClientRect();
  const boxes = [...editor.rangeFor(p.block, p.offset, p.offset + 1).getClientRects()].filter((b) => b.height > 0);
  return boxes.findLast((b) => b.width > 0) ?? boxes[boxes.length - 1];
};
const centerX = (r) => r.left + r.width / 2;

const P0 =
  'Alpha bravo charlie delta echo foxtrot golf hotel india juliet kilo lima mike november oscar papa quebec romeo sierra tango uniform victor whiskey xray yankee zulu again.';
const P2 =
  'Second wrapped paragraph with enough words to span at least two visual screen lines inside the usual writing column so we can step cleanly across it.';
const P3 = 'Short tail.';

const setupDoc = async () => {
  editor.setState({
    html: `<p>${P0.replace('hotel india', '<strong>hotel india</strong>')}</p><p><br></p><p>${P2}</p><p>${P3}</p>`,
    groups: {},
    overflow: '',
  });
  await t.settle();
  editor.focus();
  editor.select({ block: 0, offset: 12 });
  await t.settle();
};

await setupDoc();

// Confirm block 0 wraps to >= 3 visual lines and block 2 wraps to >= 2 visual lines.
const visualLineTops = (blockIdx) => {
  const t0 = text(blockIdx);
  const tops = [];
  for (let i = 0; i < t0.length; i++) {
    const r = charRect({ block: blockIdx, offset: i });
    if (!tops.length || r.top > tops.at(-1) + 10) tops.push(r.top);
  }
  return tops;
};
const p0Tops = visualLineTops(0);
const p2Tops = visualLineTops(2);
t.assert(p0Tops.length >= 3, `block 0 wraps to ${p0Tops.length} visual lines`);
t.assert(p2Tops.length >= 2, `block 2 wraps to ${p2Tops.length} visual lines`);

// --- toggle OFF by default: logical paragraph j/k unchanged -------------------------------------

t.equal(ui.get('vimVisualLines'), false, 'vimVisualLines starts off');
const initialSettings = await settings({ section: 'shortcuts' });
t.equal([initialSettings.vim, initialSettings.vimVisualLines, initialSettings.clipped], [true, false, []], 'Settings shows toggle off beside Vim mode with no clipping');

await t.key('j');
t.equal(pos(), { block: 1, offset: 0 }, 'with toggle off, j jumps the whole wrapped paragraph to block 1');
await t.key('j');
t.equal(pos(), { block: 2, offset: 12 }, 'next j goes to block 2 preserving goalCol');
await t.key('2');
await t.key('k');
t.equal(pos(), { block: 0, offset: 12 }, '2k jumps back to block 0');

// --- toggle ON via Settings ---------------------------------------------------------------------

const onSettings = await settings({ section: 'shortcuts', vimVisualLines: true, picture: 'settings-vim-visual-lines' });
t.equal(onSettings.vimVisualLines, true, 'Settings turns vimVisualLines on');
await t.until(() => ui.get('vimVisualLines') === true, 1500, 'page receives vimVisualLines=true');
t.equal((await t.call('settings.get', {})).vimVisualLines, true, 'setting is persisted');

// Normal mode: j/k step one visual line at a time, keeping preferred x position.
editor.select({ block: 0, offset: 12 });
await t.settle();
const startRect = charRect(pos());
const wantX = centerX(startRect);

await t.key('j');
const line1Pos = pos();
const line1Rect = charRect(line1Pos);
t.equal(line1Pos.block, 0, 'j stays inside wrapped block 0');
t.assert(line1Pos.offset > 12, 'j advances offset into visual line 2');
t.near(line1Rect.top, p0Tops[1], 2, 'caret moves to visual line 2');
t.near(centerX(line1Rect), wantX, 13, 'keeps preferred horizontal x on visual line 2');
t.near(caretEl.getBoundingClientRect().top, line1Rect.top, 1.5, 'block caret tracks visual line 2');

await t.key('j');
const line2Pos = pos();
const line2Rect = charRect(line2Pos);
t.equal(line2Pos.block, 0, 'second j stays in block 0');
t.near(line2Rect.top, p0Tops[2], 2, 'caret moves to visual line 3');
t.near(centerX(line2Rect), wantX, 13, 'keeps preferred horizontal x on visual line 3');

await t.key('k');
t.equal(pos(), line1Pos, 'k steps back up one visual line inside block 0');

// Counts: 2j and 3k across wrapped lines and paragraph boundaries.
editor.select({ block: 0, offset: 12 });
await t.settle();
await t.key('2');
await t.key('j');
t.equal(pos(), line2Pos, '2j moves down two visual lines inside block 0');

// Step from last visual line of block 0 across blank block 1 onto block 2 top visual line.
const remainingInP0 = p0Tops.length - 1 - 2;
for (let i = 0; i < remainingInP0; i++) await t.key('j');
await t.key('j');
t.equal(pos(), { block: 1, offset: 0 }, 'j from bottom visual line of block 0 steps onto blank block 1');

await t.key('j');
const p2Line0Pos = pos();
const p2Line0Rect = charRect(p2Line0Pos);
t.equal(p2Line0Pos.block, 2, 'j from blank block 1 steps onto block 2');
t.near(p2Line0Rect.top, p2Tops[0], 2, 'lands on top visual line of block 2');
t.near(centerX(p2Line0Rect), wantX, 13, 'restores preferred horizontal x across blank paragraph');

// Step down to visual line 2 of block 2, then 3k climbs back into block 0's bottom visual line.
await t.key('j');
const p2Line1Pos = pos();
t.equal(p2Line1Pos.block, 2, 'j steps to visual line 2 of block 2');
t.near(charRect(p2Line1Pos).top, p2Tops[1], 2, 'on visual line 2 of block 2');

await t.key('3');
await t.key('k');
const backInP0 = pos();
t.equal(backInP0.block, 0, '3k climbs across block 2 line 0 and blank block 1 into block 0');
t.near(charRect(backInP0).top, p0Tops.at(-1), 2, 'lands on bottom visual line of block 0');

// --- Visual character mode (v) steps by visual line ---------------------------------------------

editor.select({ block: 0, offset: 12 });
await t.settle();
await t.key('v');
t.equal([keys.mode, vim.visual().linewise], ['visual', false], 'v enters visual character mode');
await t.key('j');
t.equal(vim.visual().cursor, line1Pos, 'v then j extends visual selection by one visual line inside block 0');
await t.key('j');
t.equal(vim.visual().cursor, line2Pos, 'second j in visual char mode extends to visual line 3');
await t.key('k');
t.equal(vim.visual().cursor, line1Pos, 'k in visual char mode shrinks back one visual line');
await t.snap('vim-visual-lines-char');
await t.key('Escape');
t.equal(keys.mode, 'normal', 'Escape leaves visual mode');

// --- Visual Line mode (V) stays linewise across whole paragraphs --------------------------------

editor.select({ block: 0, offset: 12 });
await t.settle();
await t.key('V');
t.equal([keys.mode, vim.visual().linewise], ['visual', true], 'V enters visual line mode');
await t.key('j');
t.equal([editor.selection().start.block, editor.selection().end.block], [0, 1], 'V then j extends to the next paragraph (block 1)');
await t.key('Escape');

// --- Operators (yj, dj) stay linewise and predictable -------------------------------------------

editor.select({ block: 0, offset: 12 });
await t.settle();
await t.key('y');
await t.key('j');
t.equal(vim.register(), { text: `${P0}\n`, linewise: true }, 'yj yanks whole paragraphs 0 and 1 linewise');

await t.key('d');
await t.key('j');
t.equal(lines(), [P2, P3], 'dj deletes whole paragraphs 0 and 1 linewise');
await t.key('u');
t.equal(lines(), [P0, '', P2, P3], 'u restores deleted paragraphs');

// --- live sync across open windows --------------------------------------------------------------

await t.call('test.multiWindow', { enabled: true });
await t.call('test.pick', { path: ['File', 'New'] });
await t.until(async () => {
  const shell = await t.call('test.shell', {});
  return shell.openWindows.length === 2 && shell.openWindows[1].ready;
}, 4000, 'second window to open');

const otherFlag = async () =>
  (await t.call('test.window', { index: 1, action: 'eval', js: 'return window.writeOn.ui.get("vimVisualLines");' })).value;

t.equal(await otherFlag(), true, 'second window opens with vimVisualLines enabled');

await settings({ vimVisualLines: false });
await t.until(() => ui.get('vimVisualLines') === false, 1500, 'first window turns vimVisualLines off');
await t.until(async () => (await otherFlag()) === false, 1500, 'second window turns vimVisualLines off live');

// With toggle off again, j returns to jumping the whole wrapped paragraph.
editor.focus();
editor.select({ block: 0, offset: 12 });
await t.settle();
await t.key('j');
t.equal(pos(), { block: 1, offset: 0 }, 'with toggle turned off again, j jumps whole wrapped paragraph');
