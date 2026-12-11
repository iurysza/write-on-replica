const { editor, ui, lab, cards } = window.writeOn;
ui.set({ read: false });
await document.fonts.ready;

const $ = (s) => document.querySelector(s);
const menu = $('#labmenu');
const shown = (node) => getComputedStyle(node).visibility === 'visible';
const html = () => editor.getState().html;
const rows = () => [...menu.querySelectorAll('.row')];
const levels = () => [...menu.querySelectorAll('.level')];
const litRows = () => rows().filter((row) => row.classList.contains('is-current')).map((row) => row.querySelector('.label').textContent);
const litLevels = () => levels().filter((level) => level.classList.contains('is-current')).map((level) => level.querySelector('.name').textContent);
const pendingLevel = () => levels().find((level) => level.classList.contains('is-pending'))?.querySelector('.name').textContent;
const waitMenuOpen = () => t.until(() => ui.get('lab') && menu.getAnimations({ subtree: false }).length === 0, 1500, 'the Lab menu to open');
const waitMenuClosed = () => t.until(() => !ui.get('lab') && !shown(menu), 1500, 'the Lab menu to close');

const P1 = 'Teh first paragraph, in my view, has has a slip and really quite a lot of padding.';
const P2 = 'Keep what earns its place and honestly nothing else, then stop.';
const DOC = `<p><br></p><p># Lab menu test</p><p><br></p><p>${P1}</p><p><br></p><p>${P2}</p>`;

const load = async () => {
  lab.dismiss();
  lab.forget();
  editor.setState({ html: DOC, groups: {}, overflow: 'Overflow note.' });
  await t.settle();
  editor.focus();
  editor.select({ block: 3, offset: 10 });
  await t.settle();
};
await load();
const before = html();

t.equal($('#lab').dataset.tip, 'Cmd+K', 'the LAB button shows Cmd+K as its tooltip');
{
  const tools = (await t.call('test.menu', { path: ['Tools'] })).items;
  t.equal(tools.find((item) => item.title === 'The Lab')?.key, '⌘K', 'Tools ▸ The Lab shows ⌘K');
}

await t.chord('Cmd+K');
await waitMenuOpen();
t.equal([litRows(), litLevels(), pendingLevel()], [['The Lab guide…'], [], 'Original'], 'opening lights the guide row and marks Original as pending');
t.equal(document.activeElement, menu, 'the open menu holds focus so IME cannot type into the editor');
await t.chord('Cmd+K');
await waitMenuClosed();
t.equal([document.activeElement === editor.root, editor.selection()?.start], [true, { block: 3, offset: 10 }], 'Cmd+K closes the menu and puts the caret back');
await t.type('X');
t.equal(editor.blocks[3].runs.map((r) => r.text).join('').slice(8, 15), 't Xpara', 'typing after closing lands at the body caret');
await t.key('z', { meta: true });

editor.focus();
editor.select({ block: 1, offset: 4 });
await t.settle();
await t.chord('Cmd+K');
await waitMenuOpen();
await t.key('Escape');
await waitMenuClosed();
await t.type('X');
t.equal(editor.blocks[1].runs.map((r) => r.text).join(''), 'Lab Xmenu test', 'typing after Escape lands at the exact caret in the title');
await t.key('z', { meta: true });
editor.select({ block: 3, offset: 10 });
await t.settle();

editor.select({ block: 3, offset: 20 }, { block: 3, offset: 4 });
await t.settle();
const rangeBefore = editor.selection();
await t.chord('Cmd+K');
await waitMenuOpen();
await t.key('ArrowDown');
await t.key('Escape');
await waitMenuClosed();
t.equal(editor.selection(), rangeBefore, 'Escape restores a backward range selection exactly');

ui.set({ read: true });
await t.settle();
editor.focus();
editor.select({ block: 3, offset: 14 });
await t.settle();
await t.chord('Cmd+K');
await waitMenuOpen();
t.equal([ui.get('lab'), ui.get('read')], [true, false], 'Cmd+K opens the Lab and leaves read mode');
await t.key('Escape');
await waitMenuClosed();
t.equal([document.activeElement === editor.root, editor.selection()?.start], [true, { block: 3, offset: 14 }], 'Escape closes and restores the caret after read mode');

ui.set({ overflow: true });
await t.settle();
const overflowField = $('#overflow textarea');
overflowField.focus();
overflowField.setSelectionRange(8, 8); // right after "Overflow"
await t.settle();
await t.chord('Cmd+K');
await waitMenuOpen();
await t.key('Escape');
await waitMenuClosed();
t.equal([document.activeElement === overflowField, overflowField.selectionStart, overflowField.selectionEnd], [true, 8, 8], 'Escape returns focus and caret to Overflow');
await t.type('ab');
t.equal(overflowField.value, 'Overflowab note.', 'typing after Escape lands at the caret in Overflow');
t.same(html(), before, 'and does not land in the title or body');
ui.set({ overflow: false });
await t.settle();

editor.focus();
editor.select({ block: 3, offset: 10 });
await t.settle();
await t.chord('Ctrl+U');
await t.until(() => ui.get('source'), 1500, 'the Markdown view to open');
await t.chord('Cmd+K');
await waitMenuOpen();
t.equal([ui.get('lab'), ui.get('source')], [true, false], 'Cmd+K closes the Markdown view before opening the Lab menu');
await t.snap('over-source');
await t.key('Escape');
await waitMenuClosed();
t.equal([ui.get('lab'), ui.get('source'), document.activeElement === editor.root, editor.selection()?.start], [false, false, true, { block: 3, offset: 10 }], 'one Escape closes the menu and puts the caret back');

cards.open('shortcuts');
t.equal(cards.showing(), 'shortcuts', 'shortcuts card is open');
await t.chord('Cmd+K');
await waitMenuOpen();
t.equal([ui.get('lab'), cards.showing()], [true, null], 'Cmd+K closes an open card before opening the Lab menu');
await t.key('Escape');
await waitMenuClosed();

editor.focus();
editor.select({ block: 3, offset: 4 }, { block: 3, offset: 9 });
await t.settle();
await t.chord('Ctrl+Shift+A');
await t.until(() => ui.get('panel'), 1500, 'alternatives panel to open');
await t.type('uno');
const panelRow = document.activeElement;
t.assert($('#panel').contains(panelRow), 'typing stays in the active panel row');
await t.chord('Cmd+K');
await waitMenuOpen();
t.equal([ui.get('lab'), ui.get('panel')], [true, true], 'with the alternatives panel open, Cmd+K opens the Lab menu beside it');
await t.chord('Ctrl+J');
await t.key('Escape');
await waitMenuClosed();
t.equal([ui.get('lab'), ui.get('panel'), document.activeElement === panelRow], [false, true, true], 'first Escape closes the menu and returns focus to the same panel row');
await t.type('X');
t.equal(panelRow.textContent, 'unoX', 'typing after Escape continues at the caret at the end of the panel row');
await t.key('Escape');
await t.until(() => !ui.get('panel'), 1500, 'second Escape to close the panel');

await load();
await t.chord('Cmd+K');
await waitMenuOpen();

await t.chord('Ctrl+J');
t.equal(litRows(), ['Fix punctuation and typos'], 'Ctrl+J moves the lit row down');
await t.key('ArrowDown');
t.equal(litRows(), ['Mark the weakest sentences'], 'ArrowDown moves the lit row down');
await t.chord('Ctrl+K');
t.equal(litRows(), ['Fix punctuation and typos'], 'Ctrl+K moves the lit row up');
await t.key('ArrowUp');
t.equal(litRows(), ['The Lab guide…'], 'ArrowUp moves the lit row up');
await t.key('ArrowUp');
t.equal(litRows(), ['Mark hedges and filler'], 'ArrowUp wraps from top to bottom');
await t.chord('Ctrl+J');
t.equal(litRows(), ['The Lab guide…'], 'Ctrl+J wraps from bottom to top');
await t.chord('Ctrl+K');
t.equal(litRows(), ['Mark hedges and filler'], 'Ctrl+K wraps from top to bottom');
await t.chord('Ctrl+K');
t.equal(litRows(), ['Mark words that don’t fit the tone'], 'one step up to tone');
await t.snap('menu-row');

await t.hover(...t.center(rows()[3]));
t.equal(litRows(), ['Mark sentences that run long'], 'pointer hover moves the single lit row');
await t.chord('Ctrl+J');
t.equal(litRows(), ['Mark convoluted sentences'], 'keys continue from the hovered row');

await t.key('Tab');
t.equal([litRows(), litLevels()], [[], ['Slight trim']], 'first Tab moves from pending Original to Slight trim and clears the lit row');
await t.key('Tab');
t.equal(litLevels(), ['Tighten more'], 'Tab advances to Tighten more');
await t.snap('menu-level');
await t.key('Tab');
t.equal(litLevels(), ['Even sharper'], 'Tab advances to Even sharper');
await t.key('Tab');
t.equal(litLevels(), ['Cut in half'], 'Tab advances to Cut in half');
await t.key('Tab');
t.equal(litLevels(), ['Original'], 'Tab wraps from Cut in half back to Original');
await t.key('Tab', { shift: true });
t.equal(litLevels(), ['Cut in half'], 'Shift+Tab wraps from Original back to Cut in half');
await t.key('ArrowUp');
t.equal([litRows(), litLevels()], [['Mark hedges and filler'], []], 'ArrowUp returns from levels to the bottom idea row');
await t.key('Tab');
t.equal(litLevels(), ['Slight trim'], 'Tab re-enters levels from pending Original');

await t.type('xyz');
await t.key('Backspace');
await t.key(' ');
for (const chord of ['Cmd+Z', 'Cmd+B', 'Ctrl+D', 'Ctrl+U', 'Ctrl+Shift+A']) await t.chord(chord);
await t.chord('Alt+E');
await t.type('e');
{
  const composing = new KeyboardEvent('keydown', { key: 'a', isComposing: true, bubbles: true, cancelable: true });
  document.activeElement.dispatchEvent(composing);
  t.equal(composing.defaultPrevented, true, 'a composing keydown while the menu is open is blocked');
}
await t.key('Escape');
await waitMenuClosed();
t.same(html(), before, 'Ctrl+K, Tab, typing, chords, dead keys and composing events never touched the text');
t.equal([document.activeElement === editor.root, editor.selection()?.start], [true, { block: 3, offset: 10 }], 'caret is still right at offset 10');
