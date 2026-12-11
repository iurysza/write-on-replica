// launch: --setting vim=true --setting read=false
// The alternatives flow by keys alone, Vim mode on: a visual selection (v, V and motions),
// the panel opened on exactly that range, variants typed and added with Return, Escape back
// to the text with the caret on the new group in normal mode, and Ctrl+N / Ctrl+P or
// Tab / Shift+Tab to go through them in both normal and visual modes.
const { editor, keys, ui, panel, vim, alternatives } = window.writeOn;
await document.fonts.ready;

const text = (block) => editor.blocks[block].runs.map((r) => r.text).join('');
const indicator = () => document.getElementById('vim-mode').textContent;
const selected = () => {
  const s = editor.selection();
  return s.start.block === s.end.block ? text(s.start.block).slice(s.start.offset, s.end.offset) : `${s.start.block}:${s.start.offset}-${s.end.block}:${s.end.offset}`;
};
const rows = () => [...document.querySelectorAll('#panel .row .text')].map((r) => r.textContent);
const tints = () => document.querySelectorAll('#underlay .tint').length;
const showing = (vid) => editor.groups[vid].variants[editor.groups[vid].active];
// Keys sent to a row of the panel can land a moment after t.type returns.
const typed = (what) => t.until(() => rows().includes(what), 2000, `"${what}" to be typed into the panel`);
const groupOf = (word) => Object.keys(editor.groups).find((vid) => editor.groups[vid].variants.includes(word));

const fresh = async () => {
  editor.setState({ html: '<p>The quick brown fox jumps over the lazy dog.</p><p>A second line here.</p><p>Third and last.</p>', groups: {}, overflow: '' });
  await t.settle();
  editor.focus();
  editor.select({ block: 0, offset: 0 });
  await t.settle();
};
await fresh();

// --- v: charwise, with every motion -----------------------------------------------------------

await t.key('w');
await t.key('v');
t.equal([keys.mode, indicator(), selected()], ['visual', 'VISUAL', 'q'], 'v starts a selection of the character under the caret');
await t.key('e');
t.equal(selected(), 'quick', 'e extends it to the end of the word');
await t.key('w');
t.equal(selected(), 'quick b', 'w to the start of the next');
await t.key('2');
t.equal(indicator(), 'VISUAL · 2', 'a count shows while it is typed');
await t.key('e');
t.equal(selected(), 'quick brown fox', 'and 2e takes two more words');
await t.key('b');
t.equal(selected(), 'quick brown f', 'b goes back');
await t.key('h');
await t.key('h');
t.equal(selected(), 'quick brown', 'h shrinks it');
await t.key('l');
t.equal(selected(), 'quick brown ', 'l grows it');
await t.key('$');
t.equal(selected(), 'quick brown fox jumps over the lazy dog.', '$ to the end of the line');
await t.key('0');
t.equal(selected(), 'The q', '0 crosses the anchor: the selection turns round, and keeps the character it began on');
await t.key('j');
t.equal(selected(), '0:4-1:1', 'j takes it into the next line');
await t.key('G');
t.equal(selected(), '0:4-2:1', 'G to the last line');
await t.key('g');
await t.key('g');
t.equal(selected(), 'The q', 'gg back to the first');
t.equal(vim.visual().anchor, { block: 0, offset: 4 }, 'the anchor has not moved');
const beforeEsc = editor.getState().html;
await t.key('Escape');
t.equal([keys.mode, indicator(), editor.selection().collapsed, editor.selection().start], ['normal', 'NORMAL', true, { block: 0, offset: 0 }], 'Esc leaves it, the caret where the cursor was');
t.equal([editor.getState().html, editor.canUndo], [beforeEsc, false], 'with nothing changed');

// --- V: linewise ------------------------------------------------------------------------------

await t.key('V');
t.equal([keys.mode, indicator(), selected()], ['visual', 'VISUAL LINE', text(0)], 'V selects the whole line');
await t.key('j');
t.equal(selected(), `0:0-1:${text(1).length}`, 'j takes the next line whole');
await t.key('v');
t.equal([indicator(), selected()], ['VISUAL', '0:0-1:1'], 'v turns it charwise, between the same two places');
await t.key('v');
t.equal(keys.mode, 'normal', 'and v again ends it');

// --- d, c, y on the selection -----------------------------------------------------------------

await t.key('g');
await t.key('g');
await t.key('w');
await t.key('v');
await t.key('e');
await t.key('d');
t.equal([keys.mode, text(0)], ['normal', 'The  brown fox jumps over the lazy dog.'], 'd deletes what is selected and is back in normal');
await t.key('u');
t.equal(text(0), 'The quick brown fox jumps over the lazy dog.', 'u undoes it');
await t.key('v');
await t.key('e');
await t.key('y');
t.equal([keys.mode, vim.register().text, editor.selection().start], ['normal', 'quick', { block: 0, offset: 4 }], 'y yanks it, the caret at its start');
await t.key('v');
await t.key('e');
await t.key('c');
t.equal([keys.mode, text(0)], ['insert', 'The  brown fox jumps over the lazy dog.'], 'c deletes it and goes to insert');
await t.type('slow');
await t.key('Escape');
t.equal([keys.mode, text(0)], ['normal', 'The slow brown fox jumps over the lazy dog.'], 'what is typed takes its place');
await t.key('j');
await t.key('V');
await t.key('d');
t.equal([editor.blocks.length, text(1), vim.register().linewise], [2, 'Third and last.', true], 'V d deletes the line');
await fresh();

// --- the panel on exactly the selection, by keys ------------------------------------------------

await t.key('w');
await t.key('v');
await t.key('e');
await t.key('e');
t.equal(selected(), 'quick brown', 'two words selected');
await t.key('a', { ctrl: true, shift: true });
t.assert(ui.get('panel'), 'Ctrl+Shift+A opens the panel');
const vid = panel.target();
t.equal([editor.groups[vid].variants, editor.groups[vid].scope], [['quick brown'], 'word'], 'on exactly what was selected');
t.equal(rows(), ['quick brown', ''], 'its text in the first row, and an empty one');
t.assert(document.activeElement.closest('#panel .row'), 'the keyboard is in the panel');
t.equal(keys.mode, 'normal', 'the selection is over: the mode is normal');
await t.type('fast red');
await typed('fast red');
await t.key('Enter');
await t.type('nimble');
await typed('nimble');
await t.key('Enter');
await t.type('swift tawny');
await typed('swift tawny');
t.equal(editor.groups[vid].variants, ['quick brown', 'fast red', 'nimble', 'swift tawny'], 'each Return adds another');
await t.snap('panel-from-visual');
await t.key('Escape');
t.assert(!ui.get('panel'), 'Esc closes the panel');
t.equal([document.activeElement === editor.root, keys.mode, indicator()], [true, 'normal', 'NORMAL'], 'the keyboard is the text’s again, in normal mode');
t.equal([editor.selection().collapsed, editor.selection().start, alternatives.careted()], [true, { block: 0, offset: 4 }, vid], 'the caret is on the group');
t.equal(text(0), 'The swift tawny fox jumps over the lazy dog.', 'which shows the last one typed');
t.equal(tints(), 1, 'and the group is tinted, as under the pointer');
await t.snap('caret-on-group');

// --- Ctrl+N and Ctrl+P in normal mode -----------------------------------------------------------

await t.key('n', { ctrl: true });
t.equal([showing(vid), editor.selection().start, tints()], ['quick brown', { block: 0, offset: 4 }, 1], 'Ctrl+N shows the next, the caret still on the group');
await t.key('n', { ctrl: true });
await t.key('n', { ctrl: true });
t.equal([showing(vid), alternatives.careted()], ['nimble', vid], 'and goes on');
await t.key('p', { ctrl: true });
t.equal([showing(vid), text(0)], ['fast red', 'The fast red fox jumps over the lazy dog.'], 'Ctrl+P shows the one before');
await t.key('p', { ctrl: true });
await t.key('p', { ctrl: true });
t.equal(showing(vid), 'swift tawny', 'round the other way');
t.equal(editor.canUndo, true, 'the variants are steps to undo');
{
  await t.key('Tab');
  t.equal([showing(vid), keys.mode, document.activeElement === editor.root], ['quick brown', 'normal', true], 'in normal mode Tab on the group shows the next version and stays in normal mode');
  await t.key('Tab', { shift: true });
  t.equal([showing(vid), keys.mode, document.activeElement === editor.root], ['swift tawny', 'normal', true], 'in normal mode Shift+Tab shows the previous version');
}

// --- visual mode: Tab, Shift+Tab, Ctrl+N and Ctrl+P ---------------------------------------------

await t.key('v');
t.equal([keys.mode, selected(), tints()], ['visual', 's', 1], 'v on the group: the group under the cursor end is tinted');
await t.key('Tab');
t.equal([showing(vid), keys.mode, indicator(), selected()], ['quick brown', 'visual', 'VISUAL', 'quick brown'], 'Tab shows the next, and the selection is the group as it now reads, still in visual mode');
t.equal([vim.visual().anchor, vim.visual().cursor, vim.visual().linewise], [{ block: 0, offset: 4 }, { block: 0, offset: 14 }, false], 'its anchor on the first character and its cursor on the last');
await t.snap('visual-on-group');
await t.key('Tab');
t.equal([showing(vid), selected()], ['fast red', 'fast red'], 'Tab again: the next');
await t.key('Tab', { shift: true });
t.equal([showing(vid), selected()], ['quick brown', 'quick brown'], 'Shift+Tab: the one before');
await t.key('n', { ctrl: true });
await t.key('n', { ctrl: true });
t.equal([showing(vid), selected(), keys.mode], ['nimble', 'nimble', 'visual'], 'Ctrl+N does the same in visual mode');
await t.key('p', { ctrl: true });
t.equal([showing(vid), selected()], ['fast red', 'fast red'], 'and Ctrl+P');
await t.key('y');
t.equal([keys.mode, vim.register().text], ['normal', 'fast red'], 'an operator acts on the version that shows');
// A selection that begins outside the group or extends past it into plain text still acts
// on that group whenever it is the only multi-variant group intersecting the selection.
await t.key('0');
await t.key('v');
await t.key('w');
t.equal([selected(), tints()], ['The f', 1], 'a selection from plain text whose cursor has come onto the group');
await t.key('Tab');
t.equal([showing(vid), selected(), keys.mode], ['nimble', 'nimble', 'visual'], 'Tab acts on the single intersecting group, and the selection becomes that group');
await t.key('w');
t.equal([selected(), tints()], ['nimble f', 1], 'extending into plain text still tints the single intersecting group even with cursor on plain text');
await t.key('Tab');
t.equal([showing(vid), keys.mode, selected()], ['swift tawny', 'visual', 'swift tawny'], 'Tab cycles it without requiring exact full-text selection');
await t.key('Tab', { shift: true });
t.equal([showing(vid), selected()], ['nimble', 'nimble'], 'Shift+Tab cycles back');
await t.key('Escape');
// V (Visual Line) on a line containing a single inline group triggers it even from plain text.
await t.key('0');
await t.key('V');
t.equal([indicator(), selected(), tints()], ['VISUAL LINE', text(0), 1], 'V on a line with one inline group tints that group');
await t.key('Tab');
t.equal([showing(vid), keys.mode, indicator(), selected()], ['swift tawny', 'visual', 'VISUAL', 'swift tawny'], 'Tab from V cycles that single group and selects it');
await t.key('Escape');
await t.key('0');
await t.key('w');
// By line, on a line that is a group.
{
  const line = groupOf('swift tawny');
  t.equal(line, vid, 'the same group');
}
while (showing(vid) !== 'swift tawny') await t.key('n', { ctrl: true });
t.equal(alternatives.careted(), vid, 'back in normal mode on the group, showing the last');
await t.key('w');
await t.key('w');
t.equal([alternatives.careted(), tints()], [null, 0], 'moving the caret off the group drops the tint');
const off = editor.getState().html;
await t.key('Tab');
t.equal([editor.getState().html, keys.mode, document.activeElement === editor.root], [off, 'normal', true], 'and Tab off a group does nothing in normal mode: no tab is written and focus stays in the text');
t.equal(window.writeOn.commands.can('alternatives.next'), false, 'off a group the command cannot run, so Ctrl+N is left to the text as before');
await t.key('b');
t.equal([alternatives.careted(), tints()], [vid, 1], 'back on it, it is tinted again');

// A word under the caret, with no selection.
await t.key('$');
await t.key('b');
await t.key('a', { ctrl: true, shift: true });
t.equal(rows(), ['dog', ''], 'with no selection the panel is on the word under the caret');
await t.type('hound');
await typed('hound');
await t.key('Escape');
t.equal([alternatives.careted(), groupOf('hound') !== undefined, keys.mode], [groupOf('hound'), true, 'normal'], 'and Esc leaves the caret on that group');
await t.key('n', { ctrl: true });
t.equal(text(0), 'The swift tawny fox jumps over the lazy dog.', 'Ctrl+N turns it back');

// --- 2-group overlap requires narrowing or exact full-text selection ----------------------------
{
  const dog = groupOf('hound');
  // Line 0 now has two multi-variant groups: `vid` ("swift tawny") and `dog` ("dog").
  await t.key('V');
  t.equal([indicator(), tints()], ['VISUAL LINE', 0], 'V across two groups shows no tint (ambiguous overlap)');
  const wasLine = editor.getState().html;
  await t.key('Tab');
  await t.key('Tab', { shift: true });
  t.equal([editor.getState().html, keys.mode, indicator()], [wasLine, 'visual', 'VISUAL LINE'], 'Tab and Shift+Tab refuse while two groups overlap');
  await t.key('Escape');

  // Charwise span touching both groups also refuses.
  await t.key('0');
  await t.key('w');
  await t.key('v');
  await t.key('$');
  t.equal(tints(), 0, 'charwise selection spanning both groups shows no tint');
  const wasSpan = editor.getState().html;
  await t.key('Tab');
  t.equal([editor.getState().html, keys.mode], [wasSpan, 'visual'], 'Tab refuses on charwise 2-group overlap');
  await t.key('Escape');

  // Selecting exact full text of one group resolves it cleanly.
  await t.key('0');
  await t.key('w');
  await t.key('v');
  await t.key('e');
  await t.key('e');
  t.equal([selected(), tints()], ['swift tawny', 1], 'exact full-text selection of the first group tints it');
  await t.key('Tab');
  t.equal([showing(vid), selected()], ['quick brown', 'quick brown'], 'Tab cycles the first group once selected cleanly');
  await t.key('Tab', { shift: true });
  t.equal([showing(vid), selected()], ['swift tawny', 'swift tawny'], 'Shift+Tab returns it');
  await t.key('Escape');

  // Same for the second group.
  await t.key('$');
  await t.key('b');
  await t.key('v');
  await t.key('e');
  t.equal([selected(), tints()], ['dog', 1], 'exact full-text selection of the second group tints it');
  await t.key('Tab');
  t.equal([showing(dog), selected()], ['hound', 'hound'], 'Tab cycles the second group');
  await t.key('Tab', { shift: true });
  t.equal([showing(dog), selected()], ['dog', 'dog'], 'Shift+Tab returns it');
  await t.key('Escape');
}

// V and the panel: a whole line.
await t.key('j');
await t.key('V');
await t.key('a', { ctrl: true, shift: true });
t.equal([rows(), editor.groups[panel.target()].scope], [['A second line here.', ''], 'sentence'], 'V then the command takes the whole line');
await t.type('Another line.');
await typed('Another line.');
await t.key('Escape');
t.equal([text(1), alternatives.careted() !== null, tints()], ['Another line.', true, 1], 'and the caret is on it afterward');
await t.key('n', { ctrl: true });
t.equal(text(1), 'A second line here.', 'Ctrl+N turns it back too');
await t.key('V');
t.equal([indicator(), tints()], ['VISUAL LINE', 1], 'V on a line that is a group: it is tinted');
await t.key('Tab');
t.equal([text(1), keys.mode, indicator(), selected()], ['Another line.', 'visual', 'VISUAL', 'Another line.'], 'Tab shows its next version; the selection is then the group, by character');
await t.key('Tab', { shift: true });
t.equal([text(1), selected()], ['A second line here.', 'A second line here.'], 'and Shift+Tab the one before');
await t.key('Escape');
t.equal(keys.mode, 'normal', 'Esc: normal mode');

// Read mode: nothing is tinted, and the keys do not cycle.
ui.set({ read: true });
await t.settle();
t.equal([tints(), alternatives.careted()], [0, null], 'read mode tints nothing');
await t.key('n', { ctrl: true });
t.equal(text(1), 'A second line here.', 'and Ctrl+N does not swap');
ui.set({ read: false });
await t.settle();

// --- a selection over more than one paragraph is not a target -----------------------------------

{
  const { commands, vim, overflow } = window.writeOn;
  const plainDoc = async () => {
    editor.setState({ html: '<p>The quick brown fox.</p><p>A second line here.</p><p>Third.</p>', groups: {}, overflow: 'Spare note.' });
    await t.settle();
    editor.focus();
    editor.select({ block: 0, offset: 4 });
    await t.settle();
  };
  for (const [start, chord, name] of [['v', 'a', 'Ctrl+Shift+A'], ['V', 'a', 'Ctrl+Shift+A'], ['v', 'g', 'Ctrl+Shift+G'], ['V', 'g', 'Ctrl+Shift+G']]) {
    await plainDoc();
    // The pointer rests on a word: a refusal must not fall back to it.
    await t.hover(...t.pointOfText('Third'));
    await t.key(start);
    await t.key('j');
    const before = editor.selection();
    await t.key(chord, { ctrl: true, shift: true });
    await t.settle();
    t.equal([ui.get('panel'), Object.keys(editor.groups).length], [false, 0], `${start} j then ${name}: no panel and no group, not even for the word under the pointer`);
    t.equal([keys.mode, vim.visual()?.linewise, editor.selection()], ['visual', start === 'V', before], 'and the selection is still there, in visual mode');
    await t.key('Escape');
    t.equal([keys.mode, editor.selection().collapsed], ['normal', true], 'Esc leaves it');
  }
  await t.hover(700, 700);

  // --- off any group, the keys for versions leave a selection as it is ----------------------------

  // Ctrl+N and Ctrl+P are the Mac's "down a line" and "up a line". Left to the text in visual
  // mode they put a caret in place of the selection, while the mode still held the old one.
  for (const start of ['v', 'V']) {
    for (const [key, options, name] of [['n', { ctrl: true }, 'Ctrl+N'], ['p', { ctrl: true }, 'Ctrl+P'], ['Tab', {}, 'Tab'], ['Tab', { shift: true }, 'Shift+Tab']]) {
      await plainDoc();
      await t.key('j');
      await t.key(start);
      if (start === 'v') await t.key('e');
      const before = [editor.selection(), vim.visual(), editor.getState().html];
      t.equal([keys.mode, before[0].collapsed, before[0].start.block], ['visual', false, 1], `${start}: a selection on the middle line, on no group`);
      await t.key(key, options);
      await t.settle();
      t.equal([keys.mode, editor.selection(), vim.visual(), editor.getState().html], ['visual', ...before], `${name} changes nothing: the selection and the mode are as they were`);
      await t.key('Escape');
      t.equal([keys.mode, editor.selection().start.block], ['normal', 1], 'and Esc leaves it on its line');
    }
  }

  // --- Tab away from the text is not the mode's ---------------------------------------------------

  /** Presses a key with `element` focused, and says whether anything kept it from the browser. */
  const kept = async (element, key, options) => {
    element.focus();
    await t.settle();
    t.assert(document.activeElement === element, `focus is on ${element.id || element.className}`);
    let prevented = null;
    const see = (event) => (prevented = event.defaultPrevented);
    document.addEventListener('keydown', see);
    await t.key(key, options);
    document.removeEventListener('keydown', see);
    return prevented;
  };
  await plainDoc();
  t.equal(keys.mode, 'normal', 'normal mode');
  await t.key('a', { ctrl: true, shift: true });
  t.assert(ui.get('panel'), 'the panel is open');
  {
    const tab = document.querySelector('#panel .tab[data-scope="sentence"]');
    t.equal([await kept(tab, 'Tab'), await kept(tab, 'Tab', { shift: true })], [true, true], 'on a tab of the panel, Tab and Shift+Tab cycle panel scope');
    t.equal(await kept(document.querySelector('#panel .row .text'), 'Tab'), true, 'in a panel row, Tab cycles scope forward');
    t.equal(await kept(document.querySelector('#panel .row .text'), 'Tab', { shift: true }), true, 'and Shift+Tab cycles scope back');
  }
  await t.key('Escape');
  if (ui.get('panel')) await t.key('Escape');
  ui.set({ overflow: true });
  await t.settle();
  {
    const field = document.querySelector('#overflow textarea, #overflow [contenteditable]');
    t.equal([await kept(field, 'Tab'), await kept(field, 'Tab', { shift: true })], [false, false], 'in Overflow too');
  }
  ui.set({ overflow: false });
  await t.settle();
  t.equal([await kept(document.getElementById('open-shortcuts'), 'Tab'), await kept(document.getElementById('lab'), 'Tab', { shift: true })], [false, false], 'and on a button of the chrome');
  commands.run('source');
  await t.settle();
  {
    const body = document.querySelector('#source .body');
    t.equal([ui.get('source'), await kept(body, 'Tab'), await kept(body, 'Tab', { shift: true })], [true, false, false], 'and in the source view');
    t.equal(await kept(document.querySelector('#source .copy'), 'Tab'), false, 'and on its Copy button');
  }
  await t.key('Escape');
  await t.settle();
  editor.focus();
  editor.select({ block: 1, offset: 2 });
  await t.settle();
  t.equal(keys.mode, 'normal', 'back in the text, in normal mode');
  await t.key('Tab');
  t.equal([document.activeElement === editor.root, editor.blocks[1].runs.map((r) => r.text).join('')], [true, 'A second line here.'], 'where Tab off any group writes nothing and goes nowhere');

  // --- insert mode: typed, the panel, Esc, Tab ----------------------------------------------------

  await plainDoc();
  await t.key('G');
  await t.key('A');
  t.equal(keys.mode, 'insert', 'A: insert mode at the end of the last line');
  await t.type(' Done');
  await t.until(() => editor.blocks[2].runs.map((r) => r.text).join('') === 'Third. Done', 2000, 'the word to be typed');
  await t.key('a', { ctrl: true, shift: true });
  t.assert(ui.get('panel') && document.activeElement.closest('#panel'), 'Ctrl+Shift+A from insert mode opens the panel on the word just typed');
  const vid = panel.target();
  await t.type('Over');
  await t.until(() => editor.groups[vid]?.variants.includes('Over'), 2000, 'the variant to be typed');
  await t.key('Escape');
  await t.settle();
  t.equal([document.activeElement === editor.root, alternatives.careted(), document.querySelectorAll('#underlay .tint').length], [true, vid, 1], 'Esc: back in the text with the caret on the group, tinted');
  await t.key('n', { ctrl: true });
  t.equal(editor.groups[vid].variants[editor.groups[vid].active], 'Done', 'and Ctrl+N goes through it, in insert mode');
  t.equal(keys.mode, 'insert', 'still insert mode');
  await t.key('p', { ctrl: true });
  t.equal(editor.groups[vid].variants[editor.groups[vid].active], 'Over', 'Ctrl+P back');
  // Tab in insert mode writes a tab, on a group as anywhere: it is no key for versions.
  await t.key('Tab');
  t.equal([editor.groups[vid].active, /\t/.test(editor.blocks[2].runs.map((r) => r.text).join('')), document.activeElement === editor.root, keys.mode], [1, true, true, 'insert'], 'Tab in insert mode with the caret on a group writes a tab and shows no other version');
  await t.key('z', { meta: true });
  t.equal(editor.groups[vid].variants[editor.groups[vid].active], 'Over', 'and one undo takes it away');

  // --- Tab given back to normal mode, in the person's own file ------------------------------------

  let heard = false;
  const stop = keys.on(() => (heard = true));
  await t.call('test.keys', { text: '{ "modes": { "normal": { "alternatives.next": ["Tab"], "alternatives.previous": ["Shift+Tab"] } } }' });
  await t.until(() => heard, 2000, 'the page to read the keys again');
  stop();
  t.equal([keys.keymap.keysFor('alternatives.next', 'normal'), keys.keymap.keysFor('alternatives.next', 'visual'), keys.keymap.keysFor('alternatives.next')], [['Tab', 'Ctrl+N'], ['Tab', 'Ctrl+N'], ['Ctrl+N']], 'a "normal" table gives Tab to the command in normal mode, as visual mode has it, beside the global Ctrl+N');
  editor.focus();
  editor.select({ block: 2, offset: 8 });
  await t.settle();
  await t.key('Escape');
  await t.settle();
  t.equal([keys.mode, alternatives.careted(), showing(vid)], ['normal', vid, 'Over'], 'normal mode, on the group');
  await t.key('Tab');
  t.equal([showing(vid), keys.mode, document.activeElement === editor.root], ['Done', 'normal', true], 'Tab shows the next version in normal mode');
  await t.key('Tab', { shift: true });
  t.equal([showing(vid), alternatives.careted()], ['Over', vid], 'Shift+Tab the one before, the caret still on the group');
  await t.key('n', { ctrl: true });
  t.equal(showing(vid), 'Done', 'and Ctrl+N beside them');
  await t.key('i');
  await t.key('Tab');
  t.equal([editor.groups[vid].active, /\t/.test(editor.blocks[2].runs.map((r) => r.text).join('')), keys.mode], [0, true, 'insert'], 'in insert mode Tab is still no key for versions: it writes a tab');
}
