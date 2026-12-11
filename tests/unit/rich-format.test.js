import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  insertText,
  markPlan,
  mergeBackward,
  normalizeBlocks,
  setGroupText,
  setMark,
  splitBlock,
  toggleBlockKind,
  toggleHeading,
} from '../../web/src/doc/blocks.ts';
import {
  blocksToHtml,
  blocksToMarkdown,
  htmlToBlocks,
  markdownToBlocks,
  parse,
  plainText,
  serialize,
} from '../../web/src/doc/format.ts';
import { readEmphasis, writeEmphasis } from '../../web/src/doc/emphasis.ts';

const at = (block, offset) => ({ block, offset });
const caret = (block, offset) => ({ start: at(block, offset), end: at(block, offset) });
const P = (...runs) => ({ kind: 'p', runs: runs.map((r) => (typeof r === 'string' ? { text: r } : r)) });

// --- block toggles ------------------------------------------------------------------------------

test('toggleHeading toggles h1, h2, h3 on single blocks, blank lines, and multi-block selections', () => {
  const blank = [{ kind: 'blank', runs: [] }];
  const emptyH1 = toggleHeading(blank, caret(0, 0), 1);
  assert.deepEqual(emptyH1, [{ kind: 'h', level: 1, runs: [] }]);
  assert.deepEqual(toggleHeading(emptyH1, caret(0, 0), 1), blank);
  assert.deepEqual(toggleHeading(emptyH1, caret(0, 0), 3), [{ kind: 'h', level: 3, runs: [] }]);

  const doc = [P('First'), { kind: 'blank', runs: [] }, { kind: 'h', level: 2, runs: [{ text: 'Second' }] }];
  const promoted = toggleHeading(doc, { start: at(0, 0), end: at(2, 6) }, 2);
  assert.deepEqual(promoted, [
    { kind: 'h', level: 2, runs: [{ text: 'First' }] },
    { kind: 'blank', runs: [] },
    { kind: 'h', level: 2, runs: [{ text: 'Second' }] },
  ]);
  const demoted = toggleHeading(promoted, { start: at(0, 0), end: at(2, 6) }, 2);
  assert.deepEqual(demoted, [P('First'), { kind: 'blank', runs: [] }, P('Second')]);
});

test('toggleBlockKind toggles code, quote, ul, and ol across single, blank, and multi-block selections', () => {
  for (const kind of ['code', 'quote', 'ul', 'ol']) {
    const onBlank = toggleBlockKind([{ kind: 'blank', runs: [] }], caret(0, 0), kind);
    assert.deepEqual(onBlank, [{ kind, runs: [] }], `${kind} toggles on blank line`);
    assert.deepEqual(toggleBlockKind(onBlank, caret(0, 0), kind), [{ kind: 'blank', runs: [] }], `${kind} toggles back to blank`);

    const onPara = toggleBlockKind([P('Alpha'), P('Beta')], { start: at(0, 1), end: at(1, 2) }, kind);
    assert.deepEqual(onPara, [{ kind, runs: [{ text: 'Alpha' }] }, { kind, runs: [{ text: 'Beta' }] }]);
    assert.deepEqual(toggleBlockKind(onPara, { start: at(0, 1), end: at(1, 2) }, kind), [P('Alpha'), P('Beta')]);
  }

  // Mixed selection promotes all non-blank blocks first, then second toggle clears all.
  const mixed = [{ kind: 'quote', runs: [{ text: 'Quoted' }] }, { kind: 'blank', runs: [] }, P('Plain')];
  const allQuoted = toggleBlockKind(mixed, { start: at(0, 0), end: at(2, 5) }, 'quote');
  assert.deepEqual(allQuoted, [
    { kind: 'quote', runs: [{ text: 'Quoted' }] },
    { kind: 'blank', runs: [] },
    { kind: 'quote', runs: [{ text: 'Plain' }] },
  ]);
  const cleared = toggleBlockKind(allQuoted, { start: at(0, 0), end: at(2, 5) }, 'quote');
  assert.deepEqual(cleared, [P('Quoted'), { kind: 'blank', runs: [] }, P('Plain')]);
});

// --- smart Return & Backspace -------------------------------------------------------------------

test('Return inside code, quote, ul, ol continues on non-empty lines and exits to plain on empty lines', () => {
  for (const kind of ['code', 'quote', 'ul', 'ol']) {
    // Non-empty end of line: creates a new block of the same kind below.
    const cont = splitBlock([{ kind, runs: [{ text: 'First' }] }], at(0, 5));
    assert.deepEqual(cont.blocks, [{ kind, runs: [{ text: 'First' }] }, { kind, runs: [] }], `${kind} continues on Return`);
    assert.deepEqual(cont.caret, at(1, 0));

    // Mid-line split keeps the same kind on both halves.
    const mid = splitBlock([{ kind, runs: [{ text: 'Hello world' }] }], at(0, 5));
    assert.deepEqual(mid.blocks, [{ kind, runs: [{ text: 'Hello' }] }, { kind, runs: [{ text: ' world' }] }]);
    assert.deepEqual(mid.caret, at(1, 0));

    // Offset 0 on non-empty inserts an empty block of the same kind above.
    const start = splitBlock([{ kind, runs: [{ text: 'Item' }] }], at(0, 0));
    assert.deepEqual(start.blocks, [{ kind, runs: [] }, { kind, runs: [{ text: 'Item' }] }]);
    assert.deepEqual(start.caret, at(1, 0));

    // Return on the empty block exits cleanly back to a plain paragraph in place.
    const exit = splitBlock(cont.blocks, at(1, 0));
    assert.deepEqual(exit.blocks, [{ kind, runs: [{ text: 'First' }] }, { kind: 'blank', runs: [] }], `${kind} exits on empty Return`);
    assert.deepEqual(exit.caret, at(1, 0));
  }
});

test('Backspace at offset 0 of h, code, quote, ul, ol demotes to plain before merging upward', () => {
  for (const rich of [
    { kind: 'h', level: 2, runs: [{ text: 'Head' }] },
    { kind: 'code', runs: [{ text: 'const x = 1;' }] },
    { kind: 'quote', runs: [{ text: 'Note' }] },
    { kind: 'ul', runs: [{ text: 'Bullet' }] },
    { kind: 'ol', runs: [{ text: 'Step' }] },
  ]) {
    // First Backspace at offset 0 demotes in place.
    const first = mergeBackward([P('Above'), rich], 1);
    assert.deepEqual(first.blocks, [P('Above'), P(rich.runs[0].text)], `${rich.kind} demotes first`);
    assert.deepEqual(first.caret, at(1, 0));

    // Second Backspace merges upward into previous paragraph.
    const second = mergeBackward(first.blocks, 1);
    assert.deepEqual(second.blocks, [P(`Above${rich.runs[0].text}`)], `${rich.kind} merges on second Backspace`);
    assert.deepEqual(second.caret, at(0, 5));

    // Demotion also works at block 0.
    const atTop = mergeBackward([rich], 0);
    assert.deepEqual(atTop.blocks, [P(rich.runs[0].text)]);
    assert.deepEqual(atTop.caret, at(0, 0));
  }

  // Empty rich block demotes to blank line.
  const emptyDemote = mergeBackward([{ kind: 'ul', runs: [] }], 0);
  assert.deepEqual(emptyDemote.blocks, [{ kind: 'blank', runs: [] }]);
  assert.deepEqual(emptyDemote.caret, at(0, 0));
});

test('pasting multi-line text inside a code block keeps code block kind across lines', () => {
  const edited = insertText([{ kind: 'code', runs: [{ text: 'const a = 1;' }] }], at(0, 12), '\nconst b = 2;\nconst c = 3;');
  assert.deepEqual(edited.blocks, [
    { kind: 'code', runs: [{ text: 'const a = 1;' }] },
    { kind: 'code', runs: [{ text: 'const b = 2;' }] },
    { kind: 'code', runs: [{ text: 'const c = 3;' }] },
  ]);
  assert.deepEqual(edited.caret, at(2, 12));
});

test('inline code mark preserves code style when swapping alternative group text', () => {
  const blocks = [P('Call ', { text: 'fetchData', vid: 'fn00001', code: true }, ' now.')];
  const swapped = setGroupText(blocks, 'fn00001', 'loadRecords');
  assert.deepEqual(swapped[0].runs, [{ text: 'Call ' }, { text: 'loadRecords', vid: 'fn00001', code: true }, { text: ' now.' }]);
  assert.equal(markPlan(swapped, caret(0, 7), 'code')?.on, false);
});

// --- inline code in Markdown --------------------------------------------------------------------

test('inline code parses and writes cleanly, including backticks inside code and outer emphasis', () => {
  assert.deepEqual(readEmphasis('Use `npm test` now'), [
    { text: 'Use ' },
    { text: 'npm test', code: true },
    { text: ' now' },
  ]);
  assert.deepEqual(readEmphasis('Inside ``a`b`` and `` `c` ``'), [
    { text: 'Inside ' },
    { text: 'a`b', code: true },
    { text: ' and ' },
    { text: '`c`', code: true },
  ]);
  assert.deepEqual(readEmphasis('**`boldCode`** and *`itCode`*'), [
    { text: 'boldCode', bold: true, code: true },
    { text: ' and ' },
    { text: 'itCode', italic: true, code: true },
  ]);
  // Asterisks inside code spans stay literal.
  assert.deepEqual(readEmphasis('`*not italic*`'), [{ text: '*not italic*', code: true }]);

  assert.equal(writeEmphasis([{ text: 'a`b', code: true }]), '``a`b``');
  assert.equal(writeEmphasis([{ text: '`x`', code: true }]), '`` `x` ``');
  assert.equal(writeEmphasis([{ text: 'boldCode', bold: true, code: true }]), '**`boldCode`**');
});

// --- Markdown serialization, parsing, and escaping ----------------------------------------------

test('full rich Markdown round-trips cleanly through markdownToBlocks, blocksToMarkdown, serialize, and parse', () => {
  const md = [
    '# Stage One',
    '',
    '## Typography & `inline` Code',
    '',
    'Plain prose with **bold**, *italic*, and `const x = 1`.',
    '',
    '```',
    'function greet(name: string) {',
    '  return `hello ${name}`;',
    '}',
    '```',
    '',
    '> First quote line with *emphasis*.',
    '> Second quote line.',
    '',
    '- Bullet one',
    '- Bullet two with `code`',
    '',
    '1. Step one',
    '2. Step two',
    '3. Step three',
  ].join('\n');

  const blocks = markdownToBlocks(md);
  assert.deepEqual(
    blocks.map((b) => (b.kind === 'h' ? `h${b.level}` : b.kind)),
    ['h1', 'blank', 'h2', 'blank', 'p', 'blank', 'code', 'code', 'code', 'blank', 'quote', 'quote', 'blank', 'ul', 'ul', 'blank', 'ol', 'ol', 'ol'],
  );
  assert.equal(blocksToMarkdown(blocks), md);

  const state = { html: blocksToHtml(blocks), groups: {}, overflow: '' };
  const saved = serialize(state);
  assert.equal(saved, `${md}\n`, 'rich Markdown with no groups saves as pure clean .md without metadata');
  const reopened = parse(saved);
  assert.equal(reopened.note, null);
  assert.deepEqual(htmlToBlocks(reopened.state.html), blocks);
});

test('external .md files with fenced info strings, * / + bullets, and non-sequential ol numbers parse cleanly', () => {
  const external = [
    '```typescript',
    'const ok = true;',
    '```',
    '',
    '* Star bullet',
    '+ Plus bullet',
    '',
    '1. First',
    '1. Second',
    '',
    'A break',
    '',
    '1. Fresh first',
  ].join('\n');

  const blocks = markdownToBlocks(external);
  assert.deepEqual(blocks, [
    { kind: 'code', runs: [{ text: 'const ok = true;' }] },
    { kind: 'blank', runs: [] },
    { kind: 'ul', runs: [{ text: 'Star bullet' }] },
    { kind: 'ul', runs: [{ text: 'Plus bullet' }] },
    { kind: 'blank', runs: [] },
    { kind: 'ol', runs: [{ text: 'First' }] },
    { kind: 'ol', runs: [{ text: 'Second' }] },
    { kind: 'blank', runs: [] },
    { kind: 'p', runs: [{ text: 'A break' }] },
    { kind: 'blank', runs: [] },
    { kind: 'ol', runs: [{ text: 'Fresh first' }] },
  ]);

  // Numbered list serializes sequentially per contiguous run and resets after non-ol blocks.
  assert.equal(
    blocksToMarkdown(blocks),
    ['```', 'const ok = true;', '```', '', '- Star bullet', '- Plus bullet', '', '1. First', '2. Second', '', 'A break', '', '1. Fresh first'].join('\n'),
  );
});

test('code block containing triple backticks uses a longer fence and round-trips losslessly', () => {
  const blocks = [
    { kind: 'code', runs: [{ text: '```js' }] },
    { kind: 'code', runs: [{ text: 'console.log(1);' }] },
    { kind: 'code', runs: [{ text: '```' }] },
  ];
  const md = blocksToMarkdown(blocks);
  assert.equal(md, '````\n```js\nconsole.log(1);\n```\n````');
  assert.deepEqual(markdownToBlocks(md), blocks);
});

test('literal typed Markdown syntax stays plain on save and reopen', () => {
  const literalLines = [
    '# Not a heading',
    '## Also not a heading',
    '> Not a quote',
    '- Not a bullet',
    '* Not a star bullet',
    '+ Not a plus bullet',
    '1. Not numbered',
    '```',
    '```ts',
    'Use `word` literally',
    'Keep **bold** and *italic* literal',
    'Mix `code` and **bold** literal',
  ];

  const blocks = literalLines.map((line) => P(line));
  // normalizeBlocks must NOT promote any of these.
  assert.deepEqual(normalizeBlocks(blocks, {}).blocks, blocks);

  const state = { html: blocksToHtml(blocks), groups: {}, overflow: '' };
  const saved = serialize(state);
  // Escaped cleanly in pure Markdown — no <!-- write_on --> needed.
  assert.ok(!saved.includes('<!-- write_on '), `expected pure escaped markdown, got:\n${saved}`);
  assert.ok(saved.includes('\\# Not a heading'));
  assert.ok(saved.includes('\\> Not a quote'));
  assert.ok(saved.includes('\\- Not a bullet'));
  assert.ok(saved.includes('1\\. Not numbered'));
  assert.ok(saved.includes('\\`word\\`'));
  assert.ok(saved.includes('\\*\\*bold\\*\\*'));

  const reopened = parse(saved);
  assert.equal(reopened.note, null);
  assert.deepEqual(htmlToBlocks(reopened.state.html), blocks, 'every literal line stays plain prose on reopen');
});

test('HTML round-trips preserve <code>, data-code, data-quote, data-list, data-plain, and Alternatives/Ghost', () => {
  const blocks = [
    { kind: 'h', level: 2, runs: [{ text: 'Heading ' }, { text: 'code', code: true }] },
    { kind: 'p', runs: [{ text: '# literal hash' }] },
    { kind: 'code', runs: [{ text: 'const x = 1;' }] },
    { kind: 'code', runs: [] },
    { kind: 'quote', runs: [{ text: 'Said ', ghost: true }, { text: 'loudly', vid: 'q000001', italic: true }] },
    { kind: 'ul', runs: [{ text: 'Item ' }, { text: 'alpha', bold: true, code: true }] },
    { kind: 'ol', runs: [{ text: 'First' }] },
  ];

  const html = blocksToHtml(blocks);
  assert.ok(html.includes('<code>code</code>'));
  assert.ok(html.includes('<p data-plain># literal hash</p>'));
  assert.ok(html.includes('<p data-code>const x = 1;</p>'));
  assert.ok(html.includes('<p data-code><br></p>'));
  assert.ok(html.includes('<p data-quote>'));
  assert.ok(html.includes('<p data-list="ul">'));
  assert.ok(html.includes('<p data-list="ol">'));
  assert.deepEqual(htmlToBlocks(html), blocks);
});

test('plainText with markdown: true emits full Markdown while markdown: false emits clean prose', () => {
  const state = {
    html: blocksToHtml([
      { kind: 'h', level: 1, runs: [{ text: 'Title' }] },
      { kind: 'p', runs: [{ text: 'Run ' }, { text: 'cmd', code: true }, { text: ' fast.' }] },
      { kind: 'code', runs: [{ text: 'echo hi' }] },
      { kind: 'quote', runs: [{ text: 'Quiet thought' }] },
      { kind: 'ul', runs: [{ text: 'One' }] },
      { kind: 'ol', runs: [{ text: 'Two' }] },
    ]),
    groups: {},
    overflow: '',
  };

  assert.equal(
    plainText(state, { withoutGhost: true, markdown: true }),
    '# Title\nRun `cmd` fast.\n```\necho hi\n```\n> Quiet thought\n- One\n1. Two',
  );
  assert.equal(
    plainText(state, { withoutGhost: true, headingMarker: false, markdown: false }),
    'Title\nRun cmd fast.\necho hi\nQuiet thought\nOne\nTwo',
  );
});
