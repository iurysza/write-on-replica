// Vim mode is off by default (app behaves as before), can be toggled in Settings, and
// never steals Escape from panels, menus, cards, source view, Lab or Overflow.
const { editor, ui, keys, panel, cards, vim } = window.writeOn;
ui.set({ read: false });
await document.fonts.ready;

const indicator = document.getElementById('vim-mode');
const text = (block) => editor.blocks[block].runs.map((r) => r.text).join('');

// --- off by default -------------------------------------------------------------------------

t.equal(ui.get('vim'), false, 'Vim mode starts off');
t.equal(vim.enabled(), false, 'vim.enabled() is false');
t.equal(keys.mode, 'insert', 'key layer stays in insert');
t.equal(getComputedStyle(indicator).display, 'none', 'the mode indicator is hidden when off');
t.equal((await t.call('test.settings', {})).vim, false, 'Settings shows Vim mode unchecked');

editor.setState({
  html: '<p>Most of the <span data-vid="w1">tension</span> in a draft is in one word.</p>',
  groups: { w1: { scope: 'word', variants: ['tension', 'pressure'], active: 0 } },
  overflow: 'Spare note.',
});
await t.settle();
editor.focus();
editor.select({ block: 0, offset: 0 });
await t.settle();

await t.key('h');
await t.key('j');
await t.key('Escape');
await t.key('d');
await t.key('w');
t.equal(text(0).startsWith('hjdwMost'), true, 'with Vim off, h/j/Esc/d/w type normally and never enter normal mode');
t.equal(keys.mode, 'insert', 'Esc leaves mode in insert when Vim is off');

// --- turning on via Settings ----------------------------------------------------------------

const on = await t.call('test.settings', { vim: true, picture: 'settings-vim' });
t.equal(on.vim, true, 'Settings turns Vim mode on');
await t.until(() => ui.get('vim') === true && keys.mode === 'normal', 1500, 'the page to enter Vim normal mode');
t.equal(document.documentElement.dataset.keys, 'normal', 'html[data-keys] reflects normal mode');
t.equal(getComputedStyle(indicator).display, 'block', 'the mode indicator shows when Vim is on');
t.equal(indicator.textContent, 'NORMAL', 'the mode indicator reads NORMAL');
await t.snap('vim-normal');

// Read mode hides the mode label, while keeping the fixed block caret in both normal and visual mode.
const vimCaret = document.getElementById('vim-caret');
const caretHiddenNative = () => getComputedStyle(editor.root).caretColor === 'rgba(0, 0, 0, 0)';
t.equal([vimCaret.classList.contains('is-showing'), getComputedStyle(vimCaret).display, caretHiddenNative()], [true, 'block', true], 'block caret shows and native caret hides in normal mode with tools on');
ui.set({ read: true });
await t.settle();
t.equal(getComputedStyle(indicator).visibility, 'hidden', 'mode indicator hides in read mode');
t.equal([vimCaret.classList.contains('is-showing'), getComputedStyle(vimCaret).display, caretHiddenNative()], [true, 'block', true], 'block caret stays visible and native caret stays hidden in normal mode with read mode on');
await t.snap('vim-normal-read');
await t.key('v');
await t.key('e');
t.equal([keys.mode, vimCaret.classList.contains('is-showing'), getComputedStyle(vimCaret).display, caretHiddenNative()], ['visual', true, 'block', true], 'block caret stays visible in visual mode with read mode on');
await t.snap('vim-visual-read');
await t.key('Escape');
ui.set({ read: false });
await t.settle();
t.equal(getComputedStyle(indicator).visibility, 'visible', 'mode indicator returns when tools show');
t.equal([vimCaret.classList.contains('is-showing'), getComputedStyle(vimCaret).display, caretHiddenNative()], [true, 'block', true], 'block caret stays visible when tools return');

// --- Escape priority with Vim mode ON -------------------------------------------------------

// 1. Alternatives panel open with focus in the editor: Esc closes panel, stays in insert.
await t.key('i');
t.equal(keys.mode, 'insert', 'i enters insert mode');
editor.select({ block: 0, offset: text(0).indexOf('tension') + 2 });
await t.settle();
t.equal(panel.open(), true, 'alternatives panel opens on tension');
await t.until(() => ui.get('panel'), 1500, 'panel to open');
await t.click(...t.pointOfText('tension'));
t.equal([document.activeElement === editor.root, ui.get('panel')], [true, true], 'focus returns to editor with panel open');
await t.key('Escape');
await t.until(() => !ui.get('panel'), 1500, 'first Esc closes the panel');
t.equal(keys.mode, 'insert', 'closing the panel does not steal Esc into normal mode');
await t.key('Escape');
t.equal(keys.mode, 'normal', 'second Esc with nothing open enters normal mode');

// 2. Context menu open in insert mode: Esc closes menu, stays in insert.
await t.key('i');
await t.rightClick(...t.pointOfText('tension'));
await t.until(() => document.getElementById('menu').classList.contains('is-open'), 1500, 'context menu to open');
await t.key('Escape');
t.equal([document.getElementById('menu').classList.contains('is-open'), keys.mode], [false, 'insert'], 'Esc closes context menu without entering normal mode');

// 3. Shortcuts card open in insert mode: Esc closes card, stays in insert.
await t.click(...t.center('#open-shortcuts'));
t.equal(cards.showing(), 'shortcuts', 'shortcuts card opens');
await t.key('Escape');
t.equal([cards.showing(), keys.mode], [null, 'insert'], 'Esc closes card without entering normal mode');

// Shortcuts card open in normal mode: normal keys do not leak into the editor behind the card.
await t.key('Escape');
t.equal(keys.mode, 'normal', 'back in normal mode');
const beforeCard = text(0);
await t.click(...t.center('#open-shortcuts'));
t.equal(cards.showing(), 'shortcuts', 'shortcuts card opens in normal mode');
await t.key('h');
await t.key('d');
t.equal(text(0), beforeCard, 'normal-mode keys do not leak into editor while a card is open');
await t.key('Escape');
t.equal([cards.showing(), keys.mode], [null, 'normal'], 'Esc closes card and stays in normal mode');
await t.key('i');

// 4. Source view open in insert mode: Esc closes source view, stays in insert.
await t.key('u', { ctrl: true });
await t.until(() => ui.get('source'), 1500, 'source view to open');
await t.key('Escape');
t.equal([ui.get('source'), keys.mode], [false, 'insert'], 'Esc closes source view without entering normal mode');

// 5. Lab popover open in insert mode: Esc closes Lab popover, stays in insert.
await t.click(...t.center('#lab'));
await t.until(() => ui.get('lab'), 1500, 'Lab popover to open');
await t.key('Escape');
t.equal([ui.get('lab'), keys.mode], [false, 'insert'], 'Esc closes Lab popover without entering normal mode');

// 6. Overflow textarea stays in insert mode and ignores Esc when no panel is open.
ui.set({ overflow: true });
await t.settle();
const field = document.querySelector('#overflow textarea');
field.focus();
await t.settle();
await t.key('Escape');
t.equal([document.activeElement === field, keys.mode], [true, 'insert'], 'Esc in Overflow keeps focus in Overflow and stays in insert');
ui.set({ overflow: false });
await t.settle();

// --- turning back off via Settings ----------------------------------------------------------

editor.focus();
await t.key('Escape');
t.equal(keys.mode, 'normal', 'back in normal mode before turning off');

const off = await t.call('test.settings', { vim: false });
t.equal(off.vim, false, 'Settings turns Vim mode off');
await t.until(() => ui.get('vim') === false && keys.mode === 'insert', 1500, 'the page to leave Vim mode');
t.equal(getComputedStyle(indicator).display, 'none', 'the mode indicator hides again');
editor.select({ block: 0, offset: 0 });
await t.settle();
await t.key('l');
t.equal(text(0).startsWith('lhjdw'), true, 'keys type normally again after turning Vim off');

// --- printable insert-mode sequence (`j k`) safety: Vim off, insert typing, timeout, Overflow ---

{
  const writeKeys = async (content) => {
    let heard = false;
    const stop = keys.on(() => (heard = true));
    await t.call('test.keys', { text: content });
    await t.until(() => heard, 2000, 'the page to reload keybindings.json');
    stop();
  };
  await writeKeys(JSON.stringify({ modes: { insert: { 'vim.normal': ['Escape', 'j k'] } } }));

  // 1. With Vim OFF, `j k` in insert bindings never swallows `j` or enters normal mode.
  editor.setState({ html: '<p><br></p>', groups: {}, overflow: '' });
  await t.settle();
  editor.focus();
  editor.select({ block: 0, offset: 0 });
  await t.settle();
  for (const ch of 'jog jk') await t.key(ch);
  t.equal([text(0), keys.mode], ['jog jk', 'insert'], 'with Vim off, j k binding does not swallow j or trigger normal mode');

  // 2. With Vim ON in insert mode: `just a jam` replays every non-matching `j`, pause flushes `j`, and `j k` enters normal.
  await t.call('test.settings', { vim: true });
  await t.until(() => ui.get('vim') === true && keys.mode === 'normal', 1500, 'Vim to turn on');
  editor.setState({ html: '<p><br></p>', groups: {}, overflow: '' });
  await t.settle();
  editor.focus();
  editor.select({ block: 0, offset: 0 });
  await t.settle();
  await t.key('i');
  for (const ch of 'just a jam') await t.key(ch);
  t.equal(text(0), 'just a jam', 'non-completing j replays cleanly in insert mode ("just a jam")');

  // Timeout flushes a lone trailing `j`.
  await t.key(' ');
  await t.key('j');
  await t.wait(500);
  t.equal(text(0), 'just a jam j', 'pending printable j flushes after timeout');

  // `j` then `k` enters normal mode without writing j or k.
  await t.key('j');
  await t.key('k');
  t.equal([keys.mode, text(0)], ['normal', 'just a jam j'], 'j k enters normal mode without inserting j or k');

  // 3. Overflow field ignores insert-mode bindings and never swallows `j`.
  ui.set({ overflow: true });
  await t.settle();
  const box = document.querySelector('#overflow textarea');
  box.focus();
  await t.settle();
  for (const ch of 'jar') await t.key(ch);
  t.equal(box.value, 'jar', 'Overflow field types jar without swallowing j');

  // 4. Programmatic focus move within 400 ms flushes the held `j` without losing it or stealing focus back.
  editor.setState({ html: '<p>word</p>', groups: {}, overflow: '' });
  await t.settle();
  editor.focus();
  editor.select({ block: 0, offset: 0 });
  await t.settle();
  await t.key('A');
  await t.key('j');
  box.focus();
  await t.settle();
  t.equal([text(0), document.activeElement === box], ['wordj', true], 'programmatic focus move flushes held j and keeps focus on the new field');
  ui.set({ overflow: false });
  await t.settle();

  // 5. Paste with no keydown (e.g. Edit -> Paste) flushes the held `j` before the pasted text.
  editor.setState({ html: '<p>pre </p>', groups: {}, overflow: '' });
  await t.settle();
  editor.focus();
  editor.select({ block: 0, offset: 4 });
  await t.settle();
  await t.key('j');
  const paste = new Event('paste', { bubbles: true, cancelable: true });
  paste.clipboardData = { getData: (type) => (type === 'text/plain' ? 'PASTE' : '') };
  editor.root.dispatchEvent(paste);
  await t.settle();
  t.equal(text(0), 'pre jPASTE', 'held j flushes before a menu-driven paste');

  // 6. compositionstart flushes the held `j` immediately and cancels the timeout during composition.
  editor.setState({ html: '<p>pre </p>', groups: {}, overflow: '' });
  await t.settle();
  editor.focus();
  editor.select({ block: 0, offset: 4 });
  await t.settle();
  await t.key('j');
  editor.root.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
  t.equal([text(0), keys.keymap.pending], ['pre j', ''], 'compositionstart flushes held j immediately');
  let changedDuringComp = false;
  const stopChange = editor.on('change', () => (changedDuringComp = true));
  await t.wait(500);
  stopChange();
  editor.root.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }));
  t.equal([changedDuringComp, text(0)], [false, 'pre j'], 'timeout does not write during active composition');

  await writeKeys(null);
  await t.call('test.settings', { vim: false });
  await t.until(() => ui.get('vim') === false, 1500, 'Vim to turn off again');
}
