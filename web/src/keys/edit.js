// Editing keybindings.json without losing what the person wrote by hand: comments,
// trailing commas, unknown commands and extra entries stay untouched.
//
// Also holds the rules Settings uses when recording a new key: which keys macOS or the
// fixed menus own, how conflicts are detected, and how commands from defaults.js and the
// active keymap are grouped into the catalog Settings displays.
//
// Sources/WriteOn/KeyBindingsEditor.swift implements the same JSONC and rule logic for the
// native Settings window; tests/ui/keys-editor.js checks that both agree.

import { hasModifier, parseChord } from './chord.js';
import { GLOBAL } from './keymap.js';

// --- Reserved keys -------------------------------------------------------------------------

/** Keys owned by fixed menu items in MainMenu.swift or by macOS itself. */
const RESERVED = new Map([
  // Fixed menu items (MainMenu.swift)
  ['Cmd+X', 'Edit ▸ Cut'],
  ['Cmd+C', 'Edit ▸ Copy'],
  ['Cmd+V', 'Edit ▸ Paste'],
  ['Cmd+A', 'Edit ▸ Select All'],
  ['Cmd+H', 'Write On ▸ Hide Write On'],
  ['Cmd+Alt+H', 'Write On ▸ Hide Others'],
  ['Cmd+;', 'Edit ▸ Spelling and Grammar'],
  ['Cmd+Shift+;', 'Edit ▸ Spelling and Grammar'],
  ['Ctrl+Cmd+F', 'View ▸ Enter Full Screen'],
  // System-wide macOS shortcuts
  ['Cmd+Tab', 'macOS (switch apps)'],
  ['Cmd+Shift+Tab', 'macOS (switch apps)'],
  ['Cmd+Space', 'macOS'],
  ['Cmd+`', 'macOS (switch windows)'],
  ['Cmd+Shift+`', 'macOS (switch windows)'],
  ['Cmd+Alt+Escape', 'macOS (Force Quit)'],
  ['Ctrl+Cmd+Q', 'macOS (lock screen)'],
  ['Cmd+Shift+/', 'macOS (Help menu)'],
  ['Cmd+Shift+3', 'macOS (screenshots)'],
  ['Cmd+Shift+4', 'macOS (screenshots)'],
  ['Cmd+Shift+5', 'macOS (screenshots)'],
]);

const FUNCTION_KEY = /^F([1-9]|1[0-2])$/;

/**
 * Why `chord` cannot be bound to a command in `mode`, or null if it is allowed.
 * @param chord canonical chord string ("Cmd+Shift+B", "F5", "h", "Tab")
 * @param mode 'global' | 'insert' | 'normal' | 'visual' | ...
 * @param options {{ yields?: boolean }}
 */
export function reservedReason(chord, mode = GLOBAL, { yields = false } = {}) {
  let canonical;
  try {
    canonical = parseChord(chord);
  } catch (reason) {
    return reason.message;
  }
  const owner = RESERVED.get(canonical);
  if (owner) return `${canonical} is reserved by ${owner}.`;

  // In typing modes (global and insert), a key without Ctrl/Cmd/Alt or a function key would
  // steal ordinary typing or navigation. Yielding commands (like Tab on a group) may keep Tab.
  const typingMode = mode === GLOBAL || mode === 'insert';
  if (typingMode && !hasModifier(canonical) && !FUNCTION_KEY.test(canonical)) {
    const isTab = canonical === 'Tab' || canonical === 'Shift+Tab';
    if (!(yields && isTab)) {
      return `${canonical} needs Control, Command, Option, or a function key.`;
    }
  }
  return null;
}

// --- Conflicts -----------------------------------------------------------------------------

/**
 * Finds commands in `mode` (other than `command`) that already use `chord`, or whose
 * multi-key sequence would conflict with `chord` (prefix/extension).
 * @param chord canonical chord string
 * @param mode mode name
 * @param command command being edited
 * @param catalog array of { mode, command, label, keys }
 */
export function findConflicts(chord, mode, command, catalog) {
  const conflicts = [];
  for (const entry of catalog) {
    if (entry.mode !== mode || entry.command === command) continue;
    for (const existing of entry.keys) {
      if (existing === chord || existing.startsWith(`${chord} `) || chord.startsWith(`${existing} `)) {
        conflicts.push({ command: entry.command, label: entry.label, key: existing });
      }
    }
  }
  return conflicts;
}

// --- Catalog -------------------------------------------------------------------------------

const GLOBAL_GROUPS = {
  bold: 'Writing',
  italic: 'Writing',
  ghost: 'Writing',
  undo: 'Writing',
  redo: 'Writing',
  alternatives: 'Alternatives',
  'ai-alternatives': 'Alternatives',
  'alternatives.next': 'Alternatives',
  'alternatives.previous': 'Alternatives',
  alternates: 'Alternatives',
  stash: 'Overflow & Lab',
  overflow: 'Overflow & Lab',
  use: 'Overflow & Lab',
  lab: 'Overflow & Lab',
  read: 'View',
  source: 'View',
  'view.fontLarger': 'View',
  'view.fontSmaller': 'View',
  'view.fontReset': 'View',
  shortcuts: 'View',
  new: 'File',
  open: 'File',
  save: 'File',
  'save-as': 'File',
  post: 'File',
  settings: 'Window & App',
  close: 'Window & App',
  minimize: 'Window & App',
  quit: 'Window & App',
  'vim.toggle': 'Window & App',
};

const GLOBAL_GROUP_ORDER = ['Writing', 'Alternatives', 'Overflow & Lab', 'View', 'File', 'Window & App', 'Other'];

const VIM_META = {
  'vim.toggle': { label: 'Toggle Vim mode', group: 'Window & App' },
  'vim.normal': { label: 'Return to normal mode', group: 'Mode' },
  'vim.left': { label: 'Move left', group: 'Motions' },
  'vim.down': { label: 'Move down', group: 'Motions' },
  'vim.up': { label: 'Move up', group: 'Motions' },
  'vim.right': { label: 'Move right', group: 'Motions' },
  'vim.wordForward': { label: 'Next word', group: 'Motions' },
  'vim.wordBackward': { label: 'Previous word', group: 'Motions' },
  'vim.wordEnd': { label: 'End of word', group: 'Motions' },
  'vim.lineStart': { label: 'Start of line', group: 'Motions' },
  'vim.firstNonBlank': { label: 'First non-blank character', group: 'Motions' },
  'vim.lineEnd': { label: 'End of line', group: 'Motions' },
  'vim.top': { label: 'Top of document', group: 'Motions' },
  'vim.bottom': { label: 'Bottom of document', group: 'Motions' },
  'vim.insert': { label: 'Insert before caret', group: 'Insert' },
  'vim.append': { label: 'Insert after caret', group: 'Insert' },
  'vim.insertLineStart': { label: 'Insert at start of line', group: 'Insert' },
  'vim.appendLineEnd': { label: 'Insert at end of line', group: 'Insert' },
  'vim.openBelow': { label: 'Open line below', group: 'Insert' },
  'vim.openAbove': { label: 'Open line above', group: 'Insert' },
  'vim.delete': { label: 'Delete', group: 'Operators & edits' },
  'vim.change': { label: 'Change', group: 'Operators & edits' },
  'vim.yank': { label: 'Yank', group: 'Operators & edits' },
  'vim.deleteChar': { label: 'Delete character', group: 'Operators & edits' },
  'vim.putAfter': { label: 'Put after caret', group: 'Operators & edits' },
  'vim.putBefore': { label: 'Put before caret', group: 'Operators & edits' },
  'vim.undo': { label: 'Undo', group: 'Operators & edits' },
  'vim.redo': { label: 'Redo', group: 'Operators & edits' },
  'vim.cancel': { label: 'Cancel pending operator or count', group: 'Operators & edits' },
  'vim.visual': { label: 'Visual selection', group: 'Visual' },
  'vim.visualLine': { label: 'Visual line selection', group: 'Visual' },
  'vim.visualExit': { label: 'Exit visual selection', group: 'Visual' },
};

const MODE_ORDER = [GLOBAL, 'normal', 'visual', 'insert'];

function inferGlobalGroup(entry) {
  if (entry.group) return entry.group;
  if (GLOBAL_GROUPS[entry.command]) return GLOBAL_GROUPS[entry.command];
  if (entry.command.startsWith('text.')) return 'Writing';
  if (entry.command.startsWith('alternatives.')) return 'Alternatives';
  if (entry.command.startsWith('view.')) return 'View';
  if (entry.command.startsWith('lab.')) return 'Overflow & Lab';
  if (entry.command.startsWith('file.')) return 'File';
  if (entry.command.startsWith('vim.')) return 'Window & App';
  return 'Other';
}

/**
 * Builds the live command catalog from `defaults` (DEFAULTS in defaults.js) and `keymap`.
 * Commands added to defaults.js at runtime appear automatically without copying the list.
 */
export function buildCatalog({ defaults, keymap, yields = () => false }) {
  const byCommand = new Map(defaults.map((entry) => [entry.command, entry]));
  const items = [];

  // Global commands: DEFAULTS in group order, plus any extra global commands registered on keymap (e.g. vim.toggle).
  const globalSeen = new Set();
  const globalRaw = [];
  for (const entry of defaults) {
    globalSeen.add(entry.command);
    globalRaw.push({
      mode: GLOBAL,
      group: inferGlobalGroup(entry),
      command: entry.command,
      label: entry.label || entry.command,
      defaults: keymap.defaultsFor(entry.command, GLOBAL),
      keys: keymap.keysIn(GLOBAL, entry.command),
      custom: keymap.isOverridden(GLOBAL, entry.command),
      native: Boolean(entry.native),
      yields: Boolean(yields(entry.command)),
    });
  }
  for (const command of keymap.defaultCommands(GLOBAL)) {
    if (globalSeen.has(command)) continue;
    globalSeen.add(command);
    const meta = VIM_META[command];
    globalRaw.push({
      mode: GLOBAL,
      group: inferGlobalGroup({ command, group: meta?.group }),
      command,
      label: meta?.label || command,
      defaults: keymap.defaultsFor(command, GLOBAL),
      keys: keymap.keysIn(GLOBAL, command),
      custom: keymap.isOverridden(GLOBAL, command),
      native: false,
      yields: Boolean(yields(command)),
    });
  }
  for (const group of GLOBAL_GROUP_ORDER) {
    for (const item of globalRaw) if (item.group === group) items.push(item);
  }
  for (const item of globalRaw) {
    if (!GLOBAL_GROUP_ORDER.includes(item.group)) items.push(item);
  }

  // Per-mode bindings (normal, visual, insert) in deterministic mode order.
  for (const mode of MODE_ORDER) {
    if (mode === GLOBAL) continue;
    const names = keymap.defaultCommands(mode);
    if (!names.length) continue;
    const seenGroups = [];
    const perMode = names.map((command) => {
      const def = byCommand.get(command);
      const meta = VIM_META[command];
      const group = meta?.group || 'Other';
      if (!seenGroups.includes(group)) seenGroups.push(group);
      return {
        mode,
        group,
        command,
        label: meta?.label || def?.label || command,
        defaults: keymap.defaultsFor(command, mode),
        keys: keymap.keysIn(mode, command),
        custom: keymap.isOverridden(mode, command),
        native: false,
        yields: Boolean(yields(command)),
      };
    });
    for (const group of seenGroups) {
      for (const item of perMode) if (item.group === group) items.push(item);
    }
  }

  return items;
}

// --- Surgical JSONC editor -----------------------------------------------------------------

/**
 * Tokenizes JSONC into structural tokens with exact [start, end) offsets in `text`.
 * Comments are skipped as tokens (so parsing structure ignores them) while remaining intact
 * in the original text. Throws an Error if a string or block comment is unterminated or an
 * unexpected token is found.
 */
function tokenize(text) {
  const tokens = [];
  let i = 0;
  const n = text.length;
  while (i < n) {
    const ch = text[i];
    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') {
      i += 1;
      continue;
    }
    if (ch === '/' && text[i + 1] === '/') {
      const end = text.indexOf('\n', i + 2);
      i = end < 0 ? n : end + 1;
      continue;
    }
    if (ch === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      if (end < 0) throw new Error('unterminated block comment');
      i = end + 2;
      continue;
    }
    if ('{}[]:,'.includes(ch)) {
      tokens.push({ type: ch, start: i, end: i + 1 });
      i += 1;
      continue;
    }
    if (ch === '"') {
      const start = i;
      i += 1;
      let closed = false;
      while (i < n) {
        if (text[i] === '\\') {
          if (i + 1 >= n) throw new Error('unterminated string escape');
          i += 2;
        } else if (text[i] === '"') {
          i += 1;
          closed = true;
          break;
        } else if (text.charCodeAt(i) < 0x20) {
          throw new Error('control character in string');
        } else {
          i += 1;
        }
      }
      if (!closed) throw new Error('unterminated string');
      const raw = text.slice(start, i);
      tokens.push({ type: 'string', value: JSON.parse(raw), start, end: i });
      continue;
    }
    // Number, true, false, null
    const start = i;
    while (i < n && !' \t\r\n{}[]:,"/'.includes(text[i])) i += 1;
    const raw = text.slice(start, i);
    if (!raw) throw new Error(`unexpected character "${ch}"`);
    if (raw === 'true' || raw === 'false' || raw === 'null' || /^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?$/.test(raw)) {
      tokens.push({ type: 'literal', value: JSON.parse(raw), start, end: i });
      continue;
    }
    throw new Error(`unexpected token "${raw}"`);
  }
  return tokens;
}

/** Parses a JSONC string into an AST with exact source spans. Returns null for empty/comments-only text. */
export function parseJsonc(text) {
  if (typeof text !== 'string') return null;
  const tokens = tokenize(text);
  if (!tokens.length) return null;
  let pos = 0;

  function parseValue() {
    const tok = tokens[pos];
    if (!tok) throw new Error('unexpected end of JSON');
    if (tok.type === '{') return parseObject();
    if (tok.type === '[') return parseArray();
    if (tok.type === 'string' || tok.type === 'literal') {
      pos += 1;
      return { kind: tok.type, value: tok.value, start: tok.start, end: tok.end };
    }
    throw new Error(`unexpected token "${tok.type}"`);
  }

  function parseObject() {
    const open = tokens[pos];
    pos += 1;
    const entries = [];
    while (pos < tokens.length && tokens[pos].type !== '}') {
      const keyTok = tokens[pos];
      if (keyTok.type !== 'string') throw new Error(`expected property name, got "${keyTok.type}"`);
      pos += 1;
      const colon = tokens[pos];
      if (!colon || colon.type !== ':') throw new Error('expected ":" after property name');
      pos += 1;
      const value = parseValue();
      let comma = null;
      if (tokens[pos]?.type === ',') {
        comma = tokens[pos];
        pos += 1;
      } else if (tokens[pos]?.type !== '}') {
        throw new Error('expected "," or "}" in object');
      }
      entries.push({
        key: keyTok.value,
        keyStart: keyTok.start,
        keyEnd: keyTok.end,
        value,
        commaStart: comma ? comma.start : null,
        commaEnd: comma ? comma.end : null,
      });
    }
    const close = tokens[pos];
    if (!close || close.type !== '}') throw new Error('unterminated object');
    pos += 1;
    return { kind: 'object', start: open.start, end: close.end, entries };
  }

  function parseArray() {
    const open = tokens[pos];
    pos += 1;
    const elements = [];
    while (pos < tokens.length && tokens[pos].type !== ']') {
      elements.push(parseValue());
      if (tokens[pos]?.type === ',') {
        pos += 1;
      } else if (tokens[pos]?.type !== ']') {
        throw new Error('expected "," or "]" in array');
      }
    }
    const close = tokens[pos];
    if (!close || close.type !== ']') throw new Error('unterminated array');
    pos += 1;
    return { kind: 'array', start: open.start, end: close.end, elements };
  }

  const root = parseValue();
  if (pos < tokens.length) throw new Error(`unexpected trailing token "${tokens[pos].type}"`);
  return root;
}

function lineIndentAt(text, offset) {
  const nl = text.lastIndexOf('\n', offset - 1);
  const lineStart = nl < 0 ? 0 : nl + 1;
  let i = lineStart;
  while (i < text.length && (text[i] === ' ' || text[i] === '\t')) i += 1;
  return text.slice(lineStart, i);
}

function hasNewlineBetween(text, a, b) {
  const nl = text.indexOf('\n', a);
  return nl >= 0 && nl < b;
}

function hasCommentInside(text, start, end) {
  let i = start;
  while (i < end) {
    if (text[i] === '"') {
      i += 1;
      while (i < end && text[i] !== '"') i += text[i] === '\\' ? 2 : 1;
      i += 1;
    } else if (text.startsWith('//', i) || text.startsWith('/*', i)) {
      return true;
    } else {
      i += 1;
    }
  }
  return false;
}

function formatKeyArray(keys) {
  return `[${keys.map((k) => JSON.stringify(k)).join(', ')}]`;
}

function findObjectAtPath(root, path) {
  let node = root;
  for (const segment of path) {
    if (!node || node.kind !== 'object') return null;
    // Last matching key wins (consistent with JSON.parse).
    let match = null;
    for (const entry of node.entries) if (entry.key === segment) match = entry;
    if (!match) return null;
    node = match.value;
  }
  return node;
}

/** Inserts `"key": valueText` into `obj` without disturbing comments or other entries. */
function insertEntry(text, obj, key, valueText) {
  const propText = `${JSON.stringify(key)}: ${valueText}`;
  const closeBrace = obj.end - 1;
  const multiline = hasNewlineBetween(text, obj.start, closeBrace);

  if (obj.entries.length === 0) {
    if (!multiline) {
      const inner = text.slice(obj.start + 1, closeBrace);
      if (inner.trim() === '') {
        const parentIndent = lineIndentAt(text, obj.start);
        const childIndent = `${parentIndent}  `;
        return `${text.slice(0, obj.start + 1)}\n${childIndent}${propText}\n${parentIndent}${text.slice(closeBrace)}`;
      }
      // Single-line block comment inside empty object.
      const sep = inner.endsWith(' ') ? '' : ' ';
      return `${text.slice(0, closeBrace)}${sep}${propText} ${text.slice(closeBrace)}`;
    }
    // Multiline empty object (such as the template full of commented-out lines).
    const closeLineStart = text.lastIndexOf('\n', closeBrace - 1) + 1;
    const closeIndent = lineIndentAt(text, closeBrace);
    const childIndent = `${closeIndent}  `;
    if (text.slice(closeLineStart, closeBrace).trim() === '') {
      return `${text.slice(0, closeLineStart)}${childIndent}${propText}\n${text.slice(closeLineStart)}`;
    }
    return `${text.slice(0, closeBrace)}\n${childIndent}${propText}\n${closeIndent}${text.slice(closeBrace)}`;
  }

  const last = obj.entries[obj.entries.length - 1];
  if (!multiline) {
    // Compact single-line object: `{ "bold": ["Cmd+B"] }`
    const needsComma = last.commaStart === null;
    const before = needsComma
      ? `${text.slice(0, last.value.end)},${text.slice(last.value.end, closeBrace)}`
      : text.slice(0, closeBrace);
    const trimmed = before.replace(/[ \t]+$/, '');
    const trailingSpaces = before.slice(trimmed.length);
    return `${trimmed} ${propText}${trailingSpaces}${text.slice(closeBrace)}`;
  }

  const childIndent = lineIndentAt(text, last.keyStart) || `${lineIndentAt(text, closeBrace)}  `;
  const closeLineStart = text.lastIndexOf('\n', closeBrace - 1) + 1;
  const commaShift = last.commaStart === null ? 1 : 0;
  const updated = commaShift
    ? `${text.slice(0, last.value.end)},${text.slice(last.value.end)}`
    : text;
  if (closeLineStart > last.value.end && text.slice(closeLineStart, closeBrace).trim() === '') {
    const insertAt = closeLineStart + commaShift;
    return `${updated.slice(0, insertAt)}${childIndent}${propText}\n${updated.slice(insertAt)}`;
  }
  const insertAt = closeBrace + commaShift;
  const closeIndent = lineIndentAt(text, obj.start);
  return `${updated.slice(0, insertAt)}\n${childIndent}${propText}\n${closeIndent}${updated.slice(insertAt)}`;
}

/** Removes entry at `index` from `obj`, preserving all comments (including inline comments on that line). */
function removeEntryAt(text, obj, index) {
  const entry = obj.entries[index];
  const isLast = index === obj.entries.length - 1;
  const delStart = entry.keyStart;
  const delEnd = entry.commaEnd ?? entry.value.end;

  // Check what sits before delStart and after delEnd on the same lines.
  const lineStart = text.lastIndexOf('\n', delStart - 1) + 1;
  const beforeOnLine = text.slice(lineStart, delStart);
  const nextNewline = text.indexOf('\n', delEnd);
  const lineEnd = nextNewline < 0 ? text.length : nextNewline;
  const afterOnLine = text.slice(delEnd, lineEnd);

  let start = delStart;
  let end = delEnd;
  if (/^[ \t]*$/.test(beforeOnLine) && /^[ \t]*$/.test(afterOnLine)) {
    // Whole line(s) belong only to this entry: remove cleanly including the newline.
    start = lineStart;
    end = nextNewline < 0 ? text.length : nextNewline + 1;
  } else if (/^[ \t]*$/.test(beforeOnLine) && /^[ \t]*(\/\/|\/\*)/.test(afterOnLine)) {
    // There is an inline comment on the same line: keep the indentation and the comment!
    end = delEnd + afterOnLine.match(/^[ \t]*/)[0].length;
  } else {
    // Inline with other tokens on the same line (compact single-line object).
    while (end < text.length && text[end] === ' ') end += 1;
  }

  let updated = `${text.slice(0, start)}${text.slice(end)}`;

  // If we removed the last entry and the previous entry has a trailing comma, drop that comma
  // so the file stays valid JSON as well as JSONC (comments after it remain untouched).
  if (isLast && index > 0) {
    const prev = obj.entries[index - 1];
    if (prev.commaStart !== null && prev.commaStart < start) {
      updated = `${updated.slice(0, prev.commaStart)}${updated.slice(prev.commaEnd)}`;
    }
  }
  return updated;
}

/** Ensures every object along `path` exists in `text`, returning updated text. */
function ensureObjectPath(text, path) {
  let current = text;
  let root = parseJsonc(current);
  if (!root) {
    const prefix = current && current.trim().length > 0 ? (current.endsWith('\n') ? current : `${current}\n`) : '';
    const skeleton = path.reduceRight((inner, segment, idx) => {
      const indent = '  '.repeat(idx + 1);
      const closeIndent = '  '.repeat(idx);
      return `{\n${indent}${JSON.stringify(segment)}: ${inner}\n${closeIndent}}`;
    }, '{\n' + '  '.repeat(path.length) + '}');
    return `${prefix}${skeleton}\n`;
  }
  if (root.kind !== 'object') throw new Error('keybindings.json must be a JSON object');

  for (let i = 0; i < path.length; i += 1) {
    const parentPath = path.slice(0, i);
    const key = path[i];
    root = parseJsonc(current);
    const parent = findObjectAtPath(root, parentPath);
    if (!parent || parent.kind !== 'object') throw new Error(`"${parentPath.join('.')}" is not an object`);
    let existing = null;
    for (const entry of parent.entries) if (entry.key === key) existing = entry;
    if (!existing) {
      const indent = '  '.repeat(i + 1);
      current = insertEntry(current, parent, key, `{\n${indent}}`);
    } else if (existing.value.kind !== 'object') {
      throw new Error(`"${path.slice(0, i + 1).join('.')}" must be an object`);
    }
  }
  return current;
}

function pathForMode(mode) {
  return mode === GLOBAL ? ['keys'] : ['modes', mode];
}

/**
 * Sets `command` in `mode` to `keys` (an array of canonical chords, or [] for none),
 * preserving all comments, formatting and unknown entries in `text`.
 */
export function setBinding(text, mode, command, keys) {
  const path = pathForMode(mode);
  let current = ensureObjectPath(text ?? '', path);
  const valueText = formatKeyArray(keys);

  // Remove any earlier duplicates of the same command so JSON.parse and the file stay clean.
  for (;;) {
    const root = parseJsonc(current);
    const obj = findObjectAtPath(root, path);
    const matches = [];
    obj.entries.forEach((entry, idx) => {
      if (entry.key === command) matches.push(idx);
    });
    if (matches.length <= 1) break;
    current = removeEntryAt(current, obj, matches[0]);
  }

  const root = parseJsonc(current);
  const obj = findObjectAtPath(root, path);
  const existing = obj.entries.find((entry) => entry.key === command);
  if (existing) {
    return `${current.slice(0, existing.value.start)}${valueText}${current.slice(existing.value.end)}`;
  }
  return insertEntry(current, obj, command, valueText);
}

/**
 * Removes `command` from `mode` in `text` (returning it to its defaults), preserving all
 * comments and other entries. No-op if the file is empty or does not contain `command`.
 */
export function removeBinding(text, mode, command) {
  if (typeof text !== 'string') return text;
  const root = parseJsonc(text);
  if (!root) return text;
  if (root.kind !== 'object') throw new Error('keybindings.json must be a JSON object');

  const path = pathForMode(mode);
  let current = text;
  for (;;) {
    const tree = parseJsonc(current);
    const obj = findObjectAtPath(tree, path);
    if (!obj || obj.kind !== 'object') return current;
    let idx = -1;
    for (let i = obj.entries.length - 1; i >= 0; i -= 1) {
      if (obj.entries[i].key === command) {
        idx = i;
        break;
      }
    }
    if (idx < 0) break;
    current = removeEntryAt(current, obj, idx);
  }

  // Clean up an empty mode sub-object only if it contains no comments.
  if (mode !== GLOBAL) {
    current = pruneEmptyObjectIfCommentFree(current, ['modes'], mode);
    current = pruneEmptyObjectIfCommentFree(current, [], 'modes');
  }
  return current;
}

function pruneEmptyObjectIfCommentFree(text, parentPath, key) {
  const tree = parseJsonc(text);
  const parent = findObjectAtPath(tree, parentPath);
  if (!parent || parent.kind !== 'object') return text;
  let idx = -1;
  for (let i = parent.entries.length - 1; i >= 0; i -= 1) {
    if (parent.entries[i].key === key) {
      idx = i;
      break;
    }
  }
  if (idx < 0) return text;
  const val = parent.entries[idx].value;
  if (val.kind !== 'object' || val.entries.length > 0) return text;
  if (hasCommentInside(text, val.start + 1, val.end - 1)) return text;
  return removeEntryAt(text, parent, idx);
}

/**
 * Removes all overrides for known commands (by mode) while preserving comments,
 * unknown commands, unknown modes and unknown top-level keys.
 * @param knownByMode Map<mode, Set<command>> or Record<mode, string[]>
 */
export function resetAllBindings(text, knownByMode) {
  if (typeof text !== 'string') return text;
  const root = parseJsonc(text);
  if (!root) return text;
  if (root.kind !== 'object') throw new Error('keybindings.json must be a JSON object');

  const entries = knownByMode instanceof Map ? [...knownByMode.entries()] : Object.entries(knownByMode);
  let current = text;
  for (const [mode, commands] of entries) {
    for (const command of commands) {
      current = removeBinding(current, mode, command);
    }
  }
  return current;
}
