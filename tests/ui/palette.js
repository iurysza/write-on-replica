// Command Palette (Cmd+P): trigger & toggle from Read/Normal/Insert/Visual/Overflow/cards,
// live search & match highlighting, keyboard navigation (Arrows, Ctrl+N/P, Ctrl+J/K),
// Escape focus/selection/Visual preservation, command execution with selection & Read-mode
// handling, Overflow `use`, custom keybinding overrides, and dark/light visual snapshots.
const { editor, ui, keys, cards, palette, vim, theme } = window.writeOn;
await document.fonts.ready;

const $ = (s) => document.querySelector(s);
const el = $('#palette');
const input = $('#palette .query');
const list = $('#palette .list');
const shown = () => getComputedStyle(el).visibility === 'visible';
const rows = () => [...list.querySelectorAll('.row')];
const activeRow = () => list.querySelector('.row.is-current');
const activeCmd = () => activeRow()?.dataset.command ?? null;
const html = () => editor.getState().html;
const waitOpen = () => t.until(() => ui.get('palette') && shown() && el.getAnimations({ subtree: false }).length === 0, 1500, 'palette to open');
const waitClosed = () => t.until(() => !ui.get('palette') && !shown(), 1500, 'palette to close');

const DOC = '<p># Palette test</p><p><br></p><p>One plain sentence to test commands on.</p><p><br></p><p>Second paragraph stays intact.</p>';
const resetDoc = async () => {
  editor.setState({ html: DOC, groups: {}, overflow: 'Stashed thought from overflow.' });
  await t.settle();
  editor.focus();
  editor.select({ block: 2, offset: 6 }); // inside "plain"
  await t.settle();
};

// --- Menu bar integration ----------------------------------------------------------------------

{
  const viewMenu = (await t.call('test.menu', { path: ['View'] })).items;
  const item = viewMenu.find((entry) => entry.title === 'Command Palette');
  t.equal(item?.key, '⌘P', 'View ▸ Command Palette shows ⌘P');
}

// --- Open & toggle in Read mode, snap open & filtered states -----------------------------------

await resetDoc();
ui.set({ read: true });
await t.settle();
editor.focus();
editor.select({ block: 2, offset: 6 });
await t.settle();

await t.chord('Cmd+P');
await waitOpen();
t.equal([ui.get('palette'), ui.get('read'), document.activeElement === input], [true, true, true], 'Cmd+P opens in Read mode without leaving Read mode and focuses search');
t.assert(rows().length >= 20, `palette lists global commands (${rows().length})`);
t.assert(!rows().some((r) => ['palette', 'text.tab', 'text.tabBack', 'vim.left'].includes(r.dataset.command)), 'excludes internal and Vim motion commands');
t.assert(rows().some((r) => r.dataset.command === 'vim.toggle'), 'keeps vim.toggle');
t.assert(!rows().some((r) => r.dataset.command.startsWith('lab.')), 'hides contextual lab.* pass actions when no pass is active');
// Disabled items appear dimmed at the bottom.
{
  const all = rows();
  const firstDisabled = all.findIndex((r) => r.getAttribute('aria-disabled') === 'true');
  t.assert(firstDisabled > 0, 'runnable commands precede disabled commands');
  t.assert(all.slice(firstDisabled).every((r) => r.getAttribute('aria-disabled') === 'true'), 'disabled commands are grouped at the bottom');
}
await t.snap('palette-open');

// Typing filters commands, highlights matched characters, and supports empty state.
await t.type('alt');
await t.settle();
t.equal(activeCmd(), 'alternatives', 'typing "alt" ranks Alternatives first');
{
  const marks = [...activeRow().querySelectorAll('.label mark')].map((m) => m.textContent).join('').toLowerCase();
  t.equal(marks, 'alt', 'matched characters are highlighted in the label');
}
await t.snap('palette-filtered');

await t.type('zzzznotacommand');
await t.settle();
t.equal(list.querySelector('.empty')?.textContent, 'No matching commands', 'non-matching query shows quiet empty state');

// Cmd+P toggles palette closed even while search input has focus, restoring focus & caret.
await t.chord('Cmd+P');
await waitClosed();
t.equal([document.activeElement === editor.root, editor.selection()?.start, ui.get('read')], [true, { block: 2, offset: 6 }, true], 'Cmd+P toggles closed and restores editor focus and caret');

// --- Keyboard navigation (ArrowDown/Up, Ctrl+N/P, Ctrl+J/K) & Escape restoration ---------------

ui.set({ read: false });
await resetDoc();
// Backward range selection must survive Escape untouched.
editor.select({ block: 2, offset: 18 }, { block: 2, offset: 4 });
await t.settle();
const backwardBefore = editor.selection();
t.equal(backwardBefore.backward, true, 'backward selection set');

await t.chord('Cmd+P');
await waitOpen();
const enabledCmds = rows().filter((r) => r.getAttribute('aria-disabled') !== 'true').map((r) => r.dataset.command);
t.equal(activeCmd(), enabledCmds[0], 'first enabled command is active initially');

await t.key('ArrowDown');
t.equal(activeCmd(), enabledCmds[1], 'ArrowDown moves to next enabled command');
await t.chord('Ctrl+N');
t.equal(activeCmd(), enabledCmds[2], 'Ctrl+N moves down');
await t.chord('Ctrl+J');
t.equal(activeCmd(), enabledCmds[3], 'Ctrl+J moves down');
await t.chord('Ctrl+K');
t.equal(activeCmd(), enabledCmds[2], 'Ctrl+K moves up');
await t.chord('Ctrl+P');
t.equal(activeCmd(), enabledCmds[1], 'Ctrl+P moves up');
await t.key('ArrowUp');
t.equal(activeCmd(), enabledCmds[0], 'ArrowUp returns to first enabled command');
await t.key('ArrowUp');
t.equal(activeCmd(), enabledCmds.at(-1), 'ArrowUp wraps to last enabled command (skipping disabled rows)');
await t.key('ArrowDown');
t.equal(activeCmd(), enabledCmds[0], 'ArrowDown wraps back to first enabled command');

await t.key('Escape');
await waitClosed();
t.equal([document.activeElement === editor.root, editor.selection()], [true, backwardBefore], 'Escape closes without running anything and restores exact backward selection');
t.same(html(), DOC, 'document unchanged after Escape');

// --- Closing open overlays cleanly before opening palette --------------------------------------

cards.open('shortcuts');
t.equal(cards.showing(), 'shortcuts', 'shortcuts card is open');
await t.chord('Cmd+P');
await waitOpen();
t.equal([cards.showing(), ui.get('palette')], [null, true], 'Cmd+P closes an open card before opening palette');
await t.key('Escape');
await waitClosed();

// Over Lab menu: Cmd+P closes Lab menu cleanly and opens palette.
await t.chord('Cmd+K');
await t.until(() => ui.get('lab'), 1500, 'Lab menu to open');
await t.chord('Cmd+P');
await waitOpen();
t.equal([ui.get('lab'), ui.get('palette')], [false, true], 'Cmd+P closes Lab menu and opens palette');
await t.key('Escape');
await waitClosed();

// --- Executing commands restores selection & leaves Read mode for feature commands -------------

await resetDoc();
ui.set({ read: true });
await t.settle();
editor.focus();
editor.select({ block: 2, offset: 4 }, { block: 2, offset: 9 }); // "plain"
await t.settle();

await t.chord('Cmd+P');
await waitOpen();
await t.type('bold');
await t.settle();
t.equal(activeCmd(), 'bold', 'typing "bold" selects Bold');
await t.key('Enter');
await waitClosed();
t.assert(html().includes('<strong>plain</strong>'), 'running Bold from palette bolds the restored selection');
t.equal(ui.get('read'), false, 'running a feature command from palette leaves Read mode');

// Running `read` toggles Read mode back on and moves `read` to the top of MRU recency.
await t.chord('Cmd+P');
await waitOpen();
t.equal(rows()[0].dataset.command, 'bold', 'most recently used command ("bold") moves to top on empty query');
await t.type('read');
await t.settle();
await t.key('Enter');
await waitClosed();
t.equal(ui.get('read'), true, 'running Read mode toggles Read mode on');
ui.set({ read: false });
await t.settle();

// --- Overflow focus & `use` command preservation -----------------------------------------------

await resetDoc();
ui.set({ overflow: true });
await t.settle();
const overflowField = $('#overflow textarea');
overflowField.focus();
overflowField.setSelectionRange(0, 7); // "Stashed"
await t.settle();

await t.chord('Cmd+P');
await waitOpen();
// Snapshot saw focus in Overflow, so `use` is enabled!
await t.type('use');
await t.settle();
t.equal(activeCmd(), 'use', '`use` is enabled when opened from Overflow');
t.equal(activeRow().getAttribute('aria-disabled'), null, '`use` is not disabled');
// First test Escape restores Overflow focus + selection.
await t.key('Escape');
await waitClosed();
t.equal([document.activeElement === overflowField, overflowField.selectionStart, overflowField.selectionEnd], [true, 0, 7], 'Escape restores Overflow focus and selection');

// Now actually run `use` via palette!
await t.chord('Cmd+P');
await waitOpen();
await t.type('use');
await t.settle();
await t.key('Enter');
await waitClosed();
t.assert(editor.blocks[2].runs.map((r) => r.text).join('').includes('Stashed'), 'running `use` from palette moves Overflow selection into the page');
ui.set({ overflow: false });
await t.settle();

// --- Vim Normal & Visual mode preservation -----------------------------------------------------

await resetDoc();
ui.set({ vim: true });
await t.settle();
editor.focus();
editor.select({ block: 2, offset: 4 }); // 'p' in "plain"
await t.settle();
t.equal([vim.enabled(), vim.mode()], [true, 'normal'], 'Vim starts in normal mode');

// Normal mode: palette hides Vim block caret, typing does not trigger Vim commands, Escape restores normal mode.
await t.chord('Cmd+P');
await waitOpen();
t.equal($('#vim-caret').classList.contains('is-showing'), false, 'Vim block caret hides while palette is open');
await t.type('dd');
await t.settle();
await t.key('Escape');
await waitClosed();
t.same(html(), DOC, 'typing "dd" in palette did not delete a line in Vim normal mode');
t.equal([vim.mode(), document.activeElement === editor.root], ['normal', true], 'Escape returns to Vim normal mode');
t.equal($('#vim-caret').classList.contains('is-showing'), true, 'Vim block caret returns after Escape');

// Visual mode: Escape preserves visual selection & mode untouched!
await t.type('v');
await t.type('e'); // selects "plain"
await t.settle();
t.equal(vim.mode(), 'visual', 'entered Vim visual mode');
const visualBefore = vim.visual();
t.assert(visualBefore !== null, 'visual selection active');

await t.chord('Cmd+P');
await waitOpen();
t.equal($('#vim-caret').classList.contains('is-showing'), false, 'Vim block caret hides in visual mode while palette is open');
await t.key('Escape');
await waitClosed();
t.equal(vim.mode(), 'visual', 'Escape from palette keeps Vim visual mode alive');
t.equal(vim.visual(), visualBefore, 'visual selection anchor & cursor survive Escape untouched');

// Visual mode: executing Ghost from palette ghosts the exact visual selection!
await t.chord('Cmd+P');
await waitOpen();
await t.type('ghost');
await t.settle();
t.equal(activeCmd(), 'ghost', 'typing "ghost" selects Ghost');
await t.key('Enter');
await waitClosed();
t.assert(html().includes('<span data-ghost>plain</span>'), 'executing Ghost from palette in Vim visual mode ghosts the exact visual selection');

ui.set({ vim: false });
await t.settle();

// --- Custom keybinding override reflects live in the palette -----------------------------------

const writeKeys = async (text) => {
  let heard = false;
  const stop = keys.on(() => (heard = true));
  await t.call('test.keys', { text });
  await t.until(() => heard, 2000, 'page to reload keybindings');
  stop();
  await t.wait(50);
};

await writeKeys('{ "keys": { "bold": ["Cmd+Shift+B"] } }');
await t.chord('Cmd+P');
await waitOpen();
await t.type('cmd+shift+b');
await t.settle();
t.equal(activeCmd(), 'bold', 'rebound shortcut is searchable in palette');
t.equal(activeRow().querySelector('.keys')?.textContent, 'Cmd+Shift+B', 'palette shows live overridden shortcut');
await t.key('Escape');
await waitClosed();
await writeKeys(null);

// --- Light theme snapshot for visual contrast inspection ---------------------------------------

await t.call('test.settings', { section: 'appearance', themeMode: 'light' });
await t.until(() => theme.shown === 'write-on-light', 3000, 'light theme to apply');
await resetDoc();
await t.chord('Cmd+P');
await waitOpen();
await t.type('alt');
await t.settle();
await t.snap('palette-light');
await t.key('Escape');
await waitClosed();
