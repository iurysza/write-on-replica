// Command-only rich formatting (Stage 1):
// - Zero raw Markdown auto-triggers when typing `# `, `**word**`, `*word*`, `` `word` ``, `> `, `- `
// - All Format commands via shortcuts, Format menu, and Cmd+P Command Palette
// - Smart Return & Backspace inside code blocks, blockquotes, bulleted and numbered lists
// - Zero Markdown glyphs in #editor DOM; exact standard Markdown + escaping in M↓ Source export
// - Vim motions and Alternatives work cleanly on formatted text
// - Dark (Tokyo Night) + Light (Write On Light) Retina visual verification screenshots
const { editor, ui, commands, palette, theme, vim } = window.writeOn;
const { isTidy } = await import('./dist/modules/editor/dom.js');
const { plainText, serialize, parse } = await import('./dist/modules/doc/format.js');
ui.set({ read: false });
await document.fonts.ready;

const $ = (s) => document.querySelector(s);
const html = () => editor.getState().html;
const tidy = (when) => t.assert([...editor.root.children].every(isTidy), `${when}: every paragraph is tidy`);
const load = (h, groups = {}) => {
  editor.setState({ html: h, groups, overflow: '' });
  editor.focus();
};

// --- 1. Typing Markdown syntax stays literal plain text -------------------------------------------

load('<p><br></p>');
editor.select({ block: 0, offset: 0 });
await t.type('# Not a heading');
await t.key('Enter');
await t.type('Keep `word`, **bold**, and *italic* literal.');
await t.key('Enter');
await t.type('> Not a quote');
await t.key('Enter');
await t.type('- Not a list');
await t.settle();

t.equal(
  editor.blocks.map((b) => b.kind),
  ['p', 'p', 'p', 'p'],
  'typing #, **, *, `, >, and - never auto-converts into rich blocks or runs',
);
t.equal(editor.blocks[0].runs, [{ text: '# Not a heading' }], '# stays literal');
t.equal(editor.blocks[1].runs, [{ text: 'Keep `word`, **bold**, and *italic* literal.' }], '`word`, **bold**, *italic* stay literal');
t.equal(editor.blocks[2].runs, [{ text: '> Not a quote' }], '> stays literal');
t.equal(editor.blocks[3].runs, [{ text: '- Not a list' }], '- stays literal');
tidy('after typing literal syntax');

// Saved .md escapes literal syntax so reopening keeps everything plain prose.
{
  const saved = serialize(editor.getState());
  t.assert(!saved.includes('<!-- write_on '), 'literal syntax saves as pure escaped Markdown');
  t.assert(saved.includes('\\# Not a heading'), 'literal # escaped on save');
  t.assert(saved.includes('\\`word\\`'), 'literal backticks escaped on save');
  t.assert(saved.includes('\\*\\*bold\\*\\*'), 'literal bold asterisks escaped on save');
  const reopened = parse(saved);
  t.equal(reopened.note, null, 'reopened cleanly with no note');
  t.equal(reopened.state.html, html(), 'reopened document stays identical plain prose');
}

// --- 2. Command-driven formatting via shortcuts & Cmd+P Command Palette --------------------------

load('<p><br></p>');
editor.select({ block: 0, offset: 0 });

// Heading 1 via Cmd+Alt+1
await t.key('1', { meta: true, alt: true });
await t.type('Command-Only Rich Formatting');
t.equal(editor.blocks[0], { kind: 'h', level: 1, runs: [{ text: 'Command-Only Rich Formatting' }] }, 'Cmd+Alt+1 creates Heading 1');
t.equal(editor.root.children[0].dataset.h, '1', 'data-h="1" set on <p>');
t.assert(!editor.root.children[0].textContent.startsWith('#'), 'zero # glyphs inside #editor');

// Return after heading gives plain paragraph; toggle Inline Code via Cmd+E
await t.key('Enter');
await t.type('Use format commands for ');
await t.type('inline');
await t.key('e', { meta: true });
await t.type(' code, ');
await t.type('bold');
await t.key('b', { meta: true });
await t.type(', and ');
await t.type('italic');
await t.key('i', { meta: true });
await t.type('.');
t.assert(html().includes('<code>inline</code>'), 'Cmd+E toggles inline code on word at caret');
t.assert(html().includes('<strong>bold</strong>'), 'Cmd+B toggles bold');
t.assert(html().includes('<em>italic</em>'), 'Cmd+I toggles italic');
t.assert(!editor.root.textContent.includes('`') && !editor.root.textContent.includes('*'), 'zero backtick or asterisk glyphs in #editor');

// Heading 2 via Cmd+P Command Palette
await t.key('Enter');
await t.type('Structured Blocks');
await t.key('p', { meta: true });
await t.until(() => palette.isOpen(), 1500, 'Cmd+P opens Command Palette');
await t.type('Heading 2');
await t.settle();
t.equal(palette.items()[0]?.command, 'heading.2', 'palette matches Heading 2');
await t.key('Enter');
await t.until(() => !palette.isOpen(), 1500, 'Enter executes Heading 2 and closes palette');
t.equal(editor.blocks[2], { kind: 'h', level: 2, runs: [{ text: 'Structured Blocks' }] }, 'Cmd+P applied Heading 2');

// Code Block via Cmd+Alt+C + Smart Return continuation & empty-line exit
await t.key('Enter');
await t.key('c', { meta: true, alt: true });
await t.type('const mode = "command-only";');
await t.key('Enter');
await t.type('export const clean = true;');
await t.key('Enter');
t.equal(editor.blocks[5].kind, 'code', 'Return inside non-empty code block continues code block');
await t.key('Enter');
t.equal(editor.blocks[5].kind, 'blank', 'Return on empty code line exits cleanly to plain');

// Blockquote via Cmd+Alt+B + Smart Return continuation & Backspace demote
await t.key('b', { meta: true, alt: true });
await t.type('Calm prose without raw syntax noise.');
await t.key('Enter');
await t.type('Every block stays a single flat paragraph.');
t.equal([editor.blocks[5].kind, editor.blocks[6].kind], ['quote', 'quote'], 'Return continues blockquote');
await t.key('Enter');
await t.key('Enter');
t.equal(editor.blocks[7].kind, 'blank', 'Return on empty quote exits cleanly to plain');

// Bulleted List via Cmd+Alt+U + Smart Return
await t.key('u', { meta: true, alt: true });
await t.type('First bullet item');
await t.key('Enter');
await t.type('Second bullet item');
await t.key('Enter');
await t.key('Enter');
t.equal([editor.blocks[7].kind, editor.blocks[8].kind, editor.blocks[9].kind], ['ul', 'ul', 'blank'], 'ul continues and exits cleanly');

// Numbered List via Cmd+Alt+O + Backspace demote at offset 0
await t.key('o', { meta: true, alt: true });
await t.type('Step one');
await t.key('Enter');
await t.type('Step two');
t.equal([editor.blocks[9].kind, editor.blocks[10].kind], ['ol', 'ol'], 'ol continues on Return');
editor.select({ block: 10, offset: 0 });
await t.key('Backspace');
t.equal(editor.blocks[10], { kind: 'p', runs: [{ text: 'Step two' }] }, 'Backspace at offset 0 demotes ol to plain paragraph first');
await t.key('o', { meta: true, alt: true });
t.equal(editor.blocks[10].kind, 'ol', 'Cmd+Alt+O toggles back to ol');
tidy('after building rich document');

// --- 3. M↓ Markdown Source export emits exact Markdown while #editor shows zero glyphs -----------

await t.key('u', { ctrl: true });
await t.until(() => ui.get('source'), 1500, 'Ctrl+U opens Source view on Markdown tab');
{
  const exported = [...$('#source .body').querySelectorAll('.line')].map((n) => n.textContent).join('\n');
  const expected = [
    '# Command-Only Rich Formatting',
    'Use format commands for `inline` code, **bold**, and *italic*.',
    '## Structured Blocks',
    '```',
    'const mode = "command-only";',
    'export const clean = true;',
    '```',
    '> Calm prose without raw syntax noise.',
    '> Every block stays a single flat paragraph.',
    '- First bullet item',
    '- Second bullet item',
    '1. Step one',
    '2. Step two',
  ].join('\n');
  t.equal(exported, expected, 'M↓ Markdown export emits clean standard Markdown');
  t.equal(plainText(editor.getState(), { withoutGhost: true, markdown: true }), expected, 'plainText markdown agrees');
}
await t.key('Escape');
await t.until(() => !ui.get('source'), 1500, 'Escape closes Source view');

// --- 4. Vim motions & Alternatives on formatted text ---------------------------------------------

load(
  '<p># Heading with <span data-vid="h000001">sharp</span> hierarchy</p>' +
    '<p>Prose with <code>inlineCode</code> and a <span data-vid="w000001">crisp</span> word.</p>' +
    '<p data-quote>A calm <span data-vid="q000001">editorial</span> quote.</p>' +
    '<p data-list="ul">Bullet item with <code>token</code> chip</p>' +
    '<p data-list="ol">Numbered step</p>',
  {
    h000001: { scope: 'word', variants: ['sharp', 'clear'], active: 0 },
    w000001: { scope: 'word', variants: ['crisp', 'clean'], active: 0 },
    q000001: { scope: 'word', variants: ['editorial', 'measured'], active: 0 },
  },
);
await t.settle();

// Cycle alternative on formatted heading and quote via Ctrl+N
editor.select({ block: 0, offset: 14 });
await t.key('n', { ctrl: true });
t.equal(editor.blocks[0], { kind: 'h', level: 1, runs: [{ text: 'Heading with ' }, { text: 'clear', vid: 'h000001' }, { text: ' hierarchy' }] }, 'Alternatives work inside headings');
editor.select({ block: 2, offset: 9 });
await t.key('n', { ctrl: true });
t.equal(editor.blocks[2].kind, 'quote', 'blockquote keeps kind after cycling alternative');
t.assert(editor.blocks[2].runs.some((r) => r.text === 'measured'), 'Alternatives work inside blockquotes');

// Vim motions across formatted blocks
ui.set({ vim: true });
await t.settle();
editor.select({ block: 0, offset: 0 });
await t.key('j');
await t.key('j');
t.equal(editor.selection()?.start.block, 2, 'Vim j moves cleanly across heading -> prose -> quote');
await t.key('j');
t.equal(editor.selection()?.start.block, 3, 'Vim j moves onto bulleted list item');
await t.key('w');
t.equal(editor.selection()?.start, { block: 3, offset: 7 }, 'Vim w moves cleanly inside list item');
await t.key('k');
await t.key('k');
t.equal(editor.selection()?.start.block, 1, 'Vim k moves cleanly back to prose with inline code');
ui.set({ vim: false });
await t.settle();

// --- 5. Visual Showcase Screenshots: Dark (Tokyo Night) + Light (Write On Light) -----------------

const SHOWCASE_HTML =
  '<p><br></p>' +
  '<p># <span data-vid="t000001">Command-Only</span> Rich Formatting</p>' +
  '<p><br></p>' +
  '<p>Writing stays calm with <strong>bold</strong>, <em>italic</em>, and <code>inline code</code> chips. Literal typed syntax like **stars**, `ticks`, and # hashes stays plain prose unless you run a command.</p>' +
  '<p><br></p>' +
  '<p>## Seamless Code &amp; Blockquotes</p>' +
  '<p data-code>function renderBlock(block: Block): HTMLParagraphElement {</p>' +
  '<p data-code>  return createBlockElement(block); // one flat &lt;p&gt; per line</p>' +
  '<p data-code>}</p>' +
  '<p><br></p>' +
  '<p data-quote>Every block stays a single flat paragraph in the editor, keeping offsets exact for Alternatives, Ghosting, Review, and Vim.</p>' +
  '<p data-quote>Markdown glyphs appear only on disk and in the <code>M↓</code> Source view.</p>' +
  '<p><br></p>' +
  '<p>### Lists &amp; Hierarchy</p>' +
  '<p data-list="ul">Hanging bullets via pure CSS with zero text-node characters</p>' +
  '<p data-list="ul">Works cleanly with <strong>emphasis</strong> and <code>Cmd+E</code> inline code</p>' +
  '<p><br></p>' +
  '<p data-list="ol">Select prose or place the caret on a line</p>' +
  '<p data-list="ol">Run any Format command from the menu, shortcut, or <code>Cmd+P</code></p>' +
  '<p data-list="ol">Press Return on an empty item to exit back to plain prose</p>';

load(SHOWCASE_HTML, {
  t000001: { scope: 'word', variants: ['Command-Only', 'Distraction-Free'], active: 0 },
});
editor.select({ block: 3, offset: 0 });
document.getElementById('scroll').scrollTop = 0;

// Verify computed styles for typographic hierarchy and clean spacing
{
  const h1 = editor.root.children[1];
  const h2 = editor.root.children[5];
  const h3 = editor.root.children[13];
  const body = editor.root.children[3];
  t.assert(parseFloat(getComputedStyle(h1).fontSize) > parseFloat(getComputedStyle(h2).fontSize), 'h1 larger than h2');
  t.assert(parseFloat(getComputedStyle(h2).fontSize) > parseFloat(getComputedStyle(h3).fontSize), 'h2 larger than h3');
  t.assert(parseFloat(getComputedStyle(h3).fontSize) > parseFloat(getComputedStyle(body).fontSize), 'h3 larger than body');
  t.assert(getComputedStyle(editor.root.children[6]).borderTopLeftRadius !== '0px', 'first code line has top radius');
  t.equal(getComputedStyle(editor.root.children[7]).borderTopLeftRadius, '0px', 'middle code line merges seamlessly');
  t.assert(getComputedStyle(editor.root.children[8]).borderBottomLeftRadius !== '0px', 'last code line has bottom radius');
}

// Dark theme: Tokyo Night (top + lists scrolled)
await t.call('test.settings', { section: 'appearance', themeMode: 'dark', theme: 'tokyo-night' });
await t.until(() => theme.shown === 'tokyo-night', 3000, 'Tokyo Night theme to apply');
await t.call('test.presented', {});
await t.wait(250);
await t.snap('rich-format-dark-tokyo-night');
document.getElementById('scroll').scrollTop = 340;
await t.settle();
await t.snap('rich-format-dark-tokyo-night-lists');

// Light theme: Write On Light (top + lists scrolled)
document.getElementById('scroll').scrollTop = 0;
await t.call('test.settings', { themeMode: 'light', theme: 'write-on-light' });
await t.until(() => theme.shown === 'write-on-light', 3000, 'Write On Light theme to apply');
await t.call('test.presented', {});
await t.wait(250);
await t.snap('rich-format-light-write-on');
document.getElementById('scroll').scrollTop = 340;
await t.settle();
await t.snap('rich-format-light-write-on-lists');
