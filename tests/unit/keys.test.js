import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseChord, parseKeys, chordOf, hasModifier } from '../../web/src/keys/chord.js';
import { createKeymap, GLOBAL } from '../../web/src/keys/keymap.js';
import { plainJSON, readConfig, template } from '../../web/src/keys/config.js';
import { DEFAULTS } from '../../web/src/keys/defaults.js';

test('a chord has one spelling, however it is written', () => {
  assert.equal(parseChord('ctrl+shift+r'), 'Ctrl+Shift+R');
  assert.equal(parseChord('Shift+Cmd+s'), 'Cmd+Shift+S');
  assert.equal(parseChord('Command+Option+Left'), 'Cmd+Alt+Left');
  assert.equal(parseChord('Ctrl+Enter'), 'Ctrl+Return');
  assert.equal(parseChord('esc'), 'Escape');
  assert.equal(parseChord('Ctrl+?'), 'Ctrl+Shift+/');
  assert.equal(parseChord('Cmd++'), 'Cmd+Shift+=');
  assert.equal(parseChord('Cmd+='), 'Cmd+=');
  assert.equal(parseChord('f5'), 'F5');
});

test('without Ctrl, Cmd or Alt a chord is the character typed', () => {
  assert.equal(parseChord('g'), 'g');
  assert.equal(parseChord('G'), 'G');
  assert.equal(parseChord('Shift+g'), 'G');
  assert.equal(parseChord('$'), '$');
  assert.equal(parseChord('+'), '+');
  assert.equal(parseKeys('g  g'), 'g g');
  assert.equal(parseKeys('ctrl+x ctrl+s'), 'Ctrl+X Ctrl+S');
  assert.equal(hasModifier('G'), false);
  assert.equal(hasModifier('Shift+Tab'), false);
  assert.equal(hasModifier('Ctrl+B'), true);
});

test('what is not a key says why', () => {
  assert.throws(() => parseChord('Hyper+B'), /"Hyper".*is not Ctrl, Cmd, Alt or Shift/);
  assert.throws(() => parseChord('Ctrl+Bee'), /"Bee".*is not a key/);
  assert.throws(() => parseChord('Ctrl+'), /is not a key/);
  assert.throws(() => parseChord('++'), /is not a key/);
  assert.throws(() => parseChord('Ctrl+++'), /is not a key/);
  assert.equal(parseChord('Ctrl++'), 'Ctrl+Shift+=');
  assert.throws(() => parseChord('Shift+4'), /the character that Shift gives/);
  assert.throws(() => parseChord(''), /a key is text/);
  assert.throws(() => parseKeys(7), /a key is text/);
});

test('a key event is read in the same spelling', () => {
  // Control turns a letter into its control character: then the place of the key decides.
  assert.equal(chordOf({ key: '\u0002', code: 'KeyB', ctrlKey: true }), 'Ctrl+B');
  assert.equal(chordOf({ key: 'R', code: 'KeyR', ctrlKey: true, shiftKey: true }), 'Ctrl+Shift+R');
  assert.equal(chordOf({ key: '?', code: 'Slash', ctrlKey: true, shiftKey: true }), 'Ctrl+Shift+/');
  assert.equal(chordOf({ key: '/', code: 'Slash', ctrlKey: true }), 'Ctrl+/');
  assert.equal(chordOf({ key: 'z', code: 'KeyZ', metaKey: true }), 'Cmd+Z');
  assert.equal(chordOf({ key: '+', code: 'Equal', metaKey: true, shiftKey: true }), 'Cmd+Shift+=');
  // Option gives another letter altogether.
  assert.equal(chordOf({ key: 'å', code: 'KeyA', altKey: true }), 'Alt+A');
  assert.equal(chordOf({ key: 'Enter', code: 'Enter', ctrlKey: true }), 'Ctrl+Return');
  assert.equal(chordOf({ key: 'ArrowLeft', shiftKey: true }), 'Shift+Left');
  assert.equal(chordOf({ key: ' ' }), 'Space');
  assert.equal(chordOf({ key: 'G', code: 'KeyG', shiftKey: true }), 'G');
  assert.equal(chordOf({ key: 'é', code: 'KeyE' }), 'é');
  // On a layout where the letter is elsewhere, the letter is what counts.
  assert.equal(chordOf({ key: 'z', code: 'KeyY', metaKey: true }), 'Cmd+Z');
  assert.equal(chordOf({ key: 'Shift', shiftKey: true }), null);
  assert.equal(chordOf({ key: 'Dead', code: 'KeyE', altKey: true }), 'Alt+E');
});

test('every default parses, and no key is given twice', () => {
  const seen = new Map();
  for (const { command, keys } of DEFAULTS) {
    for (const key of keys) {
      assert.equal(parseKeys(key), key, `${command}: ${key} is in its one spelling`);
      assert.equal(seen.get(key), undefined, `${key} is given once`);
      seen.set(key, command);
    }
  }
});

function keymap() {
  const map = createKeymap();
  map.addDefaults(GLOBAL, { bold: ['Ctrl+B', 'Cmd+B'], save: ['Ctrl+S'], lab: [] });
  return map;
}

test('a key is looked up in the mode, then in global', () => {
  const map = keymap();
  map.addDefaults('normal', { left: ['h'], top: ['g g'], other: ['Ctrl+S'] });
  assert.deepEqual(map.feed('insert', 'Ctrl+B'), { command: 'bold' });
  assert.equal(map.feed('insert', 'h'), null);
  assert.deepEqual(map.feed('normal', 'h'), { command: 'left' });
  assert.deepEqual(map.feed('normal', 'Ctrl+B'), { command: 'bold' });
  assert.deepEqual(map.feed('normal', 'Ctrl+S'), { command: 'other' }, 'the mode wins');
  assert.deepEqual(map.feed('insert', 'Ctrl+S'), { command: 'save' });
  assert.deepEqual(map.keysFor('bold'), ['Ctrl+B', 'Cmd+B']);
  assert.deepEqual(map.keysFor('left', 'normal'), ['h']);
  assert.deepEqual(map.keysFor('lab'), []);
  assert.deepEqual(map.modes().sort(), ['global', 'normal']);
  assert.ok(map.commands().includes('lab'));
});

test('several presses in a row', () => {
  const map = keymap();
  map.addDefaults('normal', { top: ['g g'], end: ['g e'], left: ['h'] });
  assert.deepEqual(map.feed('normal', 'g'), { pending: 'g' });
  assert.equal(map.pending, 'g');
  assert.deepEqual(map.feed('normal', 'g'), { command: 'top' });
  assert.equal(map.pending, '');
  map.feed('normal', 'g');
  assert.deepEqual(map.feed('normal', 'h'), { command: 'left' }, 'a press that does not complete it starts again');
  map.feed('normal', 'g');
  assert.equal(map.feed('normal', 'x'), null);
  assert.equal(map.pending, '');
  map.feed('normal', 'g');
  map.reset();
  assert.deepEqual(map.feed('normal', 'e'), null);
  assert.deepEqual(map.completions('normal', 'g').sort(), ['end', 'top']);
  assert.deepEqual(map.completions('normal', 'x'), []);
  assert.equal(map.commandFor('normal', 'g g'), 'top');
  assert.equal(map.commandFor('normal', 'g x'), null);
});

test('the person’s keys replace the defaults of the commands they name', () => {
  const map = keymap();
  assert.deepEqual(map.configure({ keys: { bold: ['F5'], save: [], lab: 'ctrl+l' } }), []);
  assert.deepEqual(map.keysFor('bold'), ['F5']);
  assert.equal(map.feed('insert', 'Ctrl+B'), null);
  assert.deepEqual(map.feed('insert', 'F5'), { command: 'bold' });
  assert.equal(map.feed('insert', 'Ctrl+S'), null, 'unbound');
  assert.deepEqual(map.feed('insert', 'Ctrl+L'), { command: 'lab' });
  // And back to the defaults when the file says nothing.
  assert.deepEqual(map.configure({}), []);
  assert.deepEqual(map.keysFor('bold'), ['Ctrl+B', 'Cmd+B']);
  assert.deepEqual(map.configure({ keys: { save: null } }), []);
  assert.deepEqual(map.keysFor('save'), []);
});

test('a key given to a command is taken from the default that had it', () => {
  const map = keymap();
  assert.deepEqual(map.configure({ keys: { lab: ['Ctrl+B'] } }), []);
  assert.deepEqual(map.feed('insert', 'Ctrl+B'), { command: 'lab' });
  assert.deepEqual(map.keysFor('bold'), ['Cmd+B']);
});

test('what cannot be used is said, and the rest holds', () => {
  const map = keymap();
  const problems = map.configure({ keys: { bold: ['Hyper+B', 'F6'], nonesuch: ['F7'], save: ['F6'], lab: 'Ctrl+Bee' }, colour: 1 });
  assert.equal(problems.length, 5);
  assert.match(problems.join('\n'), /"lab": "Bee" in "Ctrl\+Bee"/);
  assert.match(problems.join('\n'), /"colour" is not something/);
  assert.match(problems.join('\n'), /"bold": "Hyper" in "Hyper\+B"/);
  assert.match(problems.join('\n'), /no command "nonesuch"/);
  assert.match(problems.join('\n'), /F6 is given to "bold" and to "save"/);
  assert.deepEqual(map.keysFor('bold'), ['F6']);
  assert.deepEqual(map.keysFor('save'), ['Ctrl+S'], 'with nothing usable written for it, it keeps what it had');
  assert.deepEqual(map.keysFor('lab'), []);
  assert.equal(map.configure([]).length, 1);
  assert.equal(map.configure({ keys: [] }).length, 1);
  assert.equal(map.configure({ modes: 3 }).length, 1);
  assert.deepEqual(map.keysFor('bold'), ['Ctrl+B', 'Cmd+B']);
});

test('a command without default keys can be named if it is known', () => {
  const map = keymap();
  assert.equal(map.configure({ keys: { extra: ['F8'] } }).length, 1);
  assert.deepEqual(map.configure({ keys: { extra: ['F8'] }, modes: { normal: { bold: ['b'] } } }, (name) => name === 'extra'), []);
  assert.deepEqual(map.feed('insert', 'F8'), { command: 'extra' });
  assert.deepEqual(map.feed('normal', 'b'), { command: 'bold' });
});

test('the file may have comments and trailing commas', () => {
  const text = '// mine\n{\n  "keys": {\n    "bold": ["Cmd+B"], // one\n    /* "save": [],\n */ "post": "Ctrl+/",\n  },\n}\n';
  assert.deepEqual(readConfig(text), { config: { keys: { bold: ['Cmd+B'], post: 'Ctrl+/' } }, problems: [] });
  assert.equal(plainJSON('{"a": "// not, a comment,}"}'), '{"a": "// not, a comment,}"}');
  assert.equal(plainJSON(text).split('\n').length, text.split('\n').length, 'line for line');
  assert.deepEqual(readConfig(null), { config: {}, problems: [] });
  assert.deepEqual(readConfig('  \n// nothing yet\n'), { config: {}, problems: [] });
  const broken = readConfig('{ "keys": ');
  assert.deepEqual(broken.config, {});
  assert.match(broken.problems[0], /not JSON, so none of it is used/);
});

test('the file to start from changes nothing, and each line of it works', () => {
  const text = template(DEFAULTS);
  assert.deepEqual(readConfig(text), { config: { keys: {} }, problems: [] });
  const open = text.replace(/^    \/\/ (".*\],)(  \/\/ .*)?$/gm, '    $1');
  const { config, problems } = readConfig(open);
  assert.deepEqual(problems, []);
  assert.deepEqual(config.keys, Object.fromEntries(DEFAULTS.map(({ command, keys }) => [command, keys])));
  const map = createKeymap();
  map.addDefaults(GLOBAL, Object.fromEntries(DEFAULTS.map(({ command, keys }) => [command, keys])));
  assert.deepEqual(map.configure(config), []);
});

// Tab in the text writes a tab (features/tab.js). It is a key of every mode, so that Vim's
// visual mode, which has Tab for versions, can take it back by its own table.
test('Tab and Shift+Tab are the keys of the two commands of the text, and not on the card', () => {
  const of = (command) => DEFAULTS.find((entry) => entry.command === command);
  assert.deepEqual([of('text.tab').keys, of('text.tab').card], [['Tab'], false]);
  assert.deepEqual([of('text.tabBack').keys, of('text.tabBack').card], [['Shift+Tab'], false]);
  assert.deepEqual([of('alternatives.next').keys, of('alternatives.previous').keys], [['Ctrl+N'], ['Ctrl+P']], 'the keys for versions are not Tab');

  const map = createKeymap();
  map.addDefaults(GLOBAL, Object.fromEntries(DEFAULTS.map(({ command, keys }) => [command, keys])));
  map.addDefaults('visual', { 'alternatives.next': ['Tab', 'Ctrl+N'], 'alternatives.previous': ['Shift+Tab', 'Ctrl+P'] });
  assert.deepEqual(map.feed('insert', 'Tab'), { command: 'text.tab' });
  assert.deepEqual(map.feed('insert', 'Shift+Tab'), { command: 'text.tabBack' });
  assert.deepEqual(map.feed('visual', 'Tab'), { command: 'alternatives.next' }, 'in visual mode the mode wins');
  assert.deepEqual(map.feed('visual', 'Shift+Tab'), { command: 'alternatives.previous' });
  assert.deepEqual(map.feed('insert', 'Ctrl+N'), { command: 'alternatives.next' });
});

test('the person can take Tab away from the text, or give it another key', () => {
  const map = createKeymap();
  map.addDefaults(GLOBAL, Object.fromEntries(DEFAULTS.map(({ command, keys }) => [command, keys])));
  assert.deepEqual(map.configure({ keys: { 'text.tab': [], 'text.tabBack': ['Ctrl+Shift+T'] } }), []);
  assert.equal(map.feed('insert', 'Tab'), null, 'Tab is no command: the browser has it');
  assert.equal(map.feed('insert', 'Shift+Tab'), null);
  assert.deepEqual(map.feed('insert', 'Ctrl+Shift+T'), { command: 'text.tabBack' });
});

test('read guard refuses reserved keys on other commands and empty required commands without dialog alerts', () => {
  const map = createKeymap();
  map.addDefaults(GLOBAL, Object.fromEntries(DEFAULTS.map(({ command, keys }) => [command, keys])));
  map.addDefaults('normal', { 'vim.left': ['h'] });

  const problems = map.configure({
    keys: {
      bold: ['cmd+q', 'F6'],
      italic: ['Cmd+W'],
      read: ['Cmd+,'],
      post: ['Cmd+M'],
      quit: [],
      close: null,
      settings: ['Hyper+S'],
      minimize: [],
    },
    modes: {
      normal: { 'vim.left': ['Cmd+Q'] },
    },
  });

  // Defaults stay in force for every rejected entry.
  assert.deepEqual(map.keysIn(GLOBAL, 'bold'), ['Ctrl+B', 'Cmd+B']);
  assert.deepEqual(map.keysIn(GLOBAL, 'italic'), ['Ctrl+I', 'Cmd+I']);
  assert.deepEqual(map.keysIn(GLOBAL, 'read'), ['Ctrl+Shift+R']);
  assert.deepEqual(map.keysIn(GLOBAL, 'post'), ['Ctrl+Shift+P']);
  assert.deepEqual(map.keysIn(GLOBAL, 'quit'), ['Cmd+Q']);
  assert.deepEqual(map.keysIn(GLOBAL, 'close'), ['Cmd+W']);
  assert.deepEqual(map.keysIn(GLOBAL, 'settings'), ['Cmd+,']);
  assert.deepEqual(map.keysIn(GLOBAL, 'minimize'), ['Cmd+M']);
  assert.deepEqual(map.keysIn('normal', 'vim.left'), ['h']);
  assert.equal(map.feed('insert', 'F6'), null, 'rejected multi-key entry does not apply F6 either');

  // Row problems are recorded and file entries stay flagged for Reset.
  assert.match(map.rowProblem(GLOBAL, 'bold') ?? '', /Cmd\+Q is reserved for Quit/);
  assert.match(map.rowProblem(GLOBAL, 'italic') ?? '', /Cmd\+W is reserved for Close/);
  assert.match(map.rowProblem(GLOBAL, 'read') ?? '', /Cmd\+, is reserved for Settings/);
  assert.match(map.rowProblem(GLOBAL, 'post') ?? '', /Cmd\+M is reserved for Minimize/);
  assert.match(map.rowProblem(GLOBAL, 'quit') ?? '', /Quit must keep a shortcut/);
  assert.match(map.rowProblem(GLOBAL, 'close') ?? '', /Close must keep a shortcut/);
  assert.match(map.rowProblem(GLOBAL, 'settings') ?? '', /Settings must keep a shortcut/);
  assert.match(map.rowProblem(GLOBAL, 'minimize') ?? '', /Minimize must keep a shortcut/);
  assert.match(map.rowProblem('normal', 'vim.left') ?? '', /Cmd\+Q is reserved for Quit/);

  assert.equal(map.isOverridden(GLOBAL, 'quit'), false);
  assert.equal(map.hasFileEntry(GLOBAL, 'quit'), true);
  assert.equal(map.hasFileEntry(GLOBAL, 'bold'), true);
  assert.ok(problems.length >= 9);
  // Only the syntax error ("Hyper") goes to the dialog; read-guard rejections stay inline on the row.
  assert.equal(map.dialogProblems().length, 1);
  assert.match(map.dialogProblems()[0], /"Hyper"/);
});

test('read guard still allows Quit, Close, Settings and Minimize to keep or change their own keys', () => {
  const map = createKeymap();
  map.addDefaults(GLOBAL, Object.fromEntries(DEFAULTS.map(({ command, keys }) => [command, keys])));

  const problems = map.configure({
    keys: {
      quit: ['Ctrl+Q', 'F9'],
      close: ['Cmd+W'],
    },
  });
  assert.deepEqual(problems, []);
  assert.deepEqual(map.dialogProblems(), []);
  assert.deepEqual(map.keysIn(GLOBAL, 'quit'), ['Ctrl+Q', 'F9']);
  assert.deepEqual(map.keysIn(GLOBAL, 'close'), ['Cmd+W']);
  assert.equal(map.rowProblem(GLOBAL, 'quit'), null);
  assert.equal(map.rowProblem(GLOBAL, 'close'), null);
});

test('readConfig accepts a leading UTF-8 BOM', () => {
  const withBom = '\uFEFF{\n  "keys": {\n    "bold": ["F5"]\n  }\n}\n';
  assert.deepEqual(readConfig(withBom), { config: { keys: { bold: ['F5'] } }, problems: [] });
});
