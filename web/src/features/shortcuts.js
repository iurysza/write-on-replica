// The keyboard (design spec 6.13): every key that asks for a command comes through here.
// Which key asks for which command is the keymap's to say (keys/keymap.js), from the
// defaults (keys/defaults.js) and the person's own file (keybindings.json). The menu bar
// shows the same keys and runs the same commands. docs/keybindings.md describes all of it.
//
// A key that has a command is taken here before the text sees it, whether or not the
// command can run, because WebKit binds some of these keys to editing: Ctrl+O opens a
// line, Ctrl+D deletes forward, Ctrl+B moves back.

import { chordOf, hasModifier } from '../keys/chord.js';
import { createKeymap, GLOBAL } from '../keys/keymap.js';
import { readConfig, template } from '../keys/config.js';
import { buildCatalog } from '../keys/catalog.js';
import { DEFAULTS } from '../keys/defaults.js';
import { deleteRange, insertText, lengthOf } from '../doc/blocks.js';
import { IDLE, transitionHeldKeys } from '../keys/held-keys.js';

/** The mode the keyboard starts in, and is in wherever writing is not the editor's. */
export const INSERT = 'insert';

const FEATURES = new Set(DEFAULTS.filter((entry) => entry.feature).map((entry) => entry.command));
const NATIVE = new Set(DEFAULTS.filter((entry) => entry.native).map((entry) => entry.command));
/** The controls whose label is the key of their command. */
const TIPS = { 'open-source': 'source', save: 'save', open: 'open', 'post-x': 'post', lab: 'lab', 'toggle-review': 'review', 'toggle-overflow': 'overflow' };
/** Without Ctrl, Cmd or Alt, the keys that write or rub out. */
const WRITES = /^(Shift\+)?(Space|Return|Backspace|Delete|Tab)$/;
/** How long a typing mode waits for the next press of a printable sequence (e.g. `j k`) before writing it. */
const PENDING_TIMEOUT_MS = 400;
/** The character a printable single-press chord would type, or null. */
const printableOf = (chord) => (chord === 'Space' ? ' ' : !hasModifier(chord) && [...chord].length === 1 ? chord : null);

export function initShortcuts({ editor, ui, commands, native, keymap = createKeymap() }) {
  keymap.addDefaults(GLOBAL, Object.fromEntries(DEFAULTS.map(({ command, keys }) => [command, keys])));
  const modes = new Map([[INSERT, {}]]);
  const listeners = new Set();
  let mode = INSERT;
  let inMenu = {}; // command -> the key its menu item shows
  let problems = [];
  // Printable keys held during a pending sequence in a typing mode (keys/held-keys.js).
  let held = IDLE;
  let heldTimer = 0;

  const take = (event) => {
    event.preventDefault();
    event.stopPropagation();
  };

  /** Moves the held-keys machine on and does what it says. */
  function stepHeld(event) {
    const { state, effects } = transitionHeldKeys(held, event);
    held = state;
    for (const effect of effects) {
      if (effect.type === 'cancelTimer') {
        clearTimeout(heldTimer);
        heldTimer = 0;
      } else if (effect.type === 'startTimer') {
        clearTimeout(heldTimer);
        heldTimer = setTimeout(() => {
          heldTimer = 0;
          stepHeld({ type: 'timeout' });
        }, PENDING_TIMEOUT_MS);
      } else if (effect.type === 'resetPending') {
        if (keymap.pending) {
          keymap.reset();
          for (const listener of listeners) listener();
        }
      } else if (effect.type === 'write') {
        writeHeld(effect);
      }
    }
  }

  /** Forgets held printable keys without writing them. */
  const clearHeld = ({ resetPending = false } = {}) => stepHeld({ type: 'clear', resetPending });
  /** Writes held printable keys back into the editor when a sequence does not complete or times out. */
  const flushHeld = ({ resetPending = false } = {}) => stepHeld({ type: 'flush', resetPending });

  function clampRange(blocks, range) {
    const pos = (p) => {
      const block = Math.max(0, Math.min(p.block, blocks.length - 1));
      return { block, offset: Math.max(0, Math.min(p.offset, lengthOf(blocks[block]))) };
    };
    return { start: pos(range.start), end: pos(range.end) };
  }

  function writeHeld(pending) {
    if (document.activeElement === editor.root) {
      const selection = editor.selection() ?? pending.selection;
      if (selection) editor.replace(clampRange(editor.blocks, selection), pending.text, 'type');
      return;
    }
    if (!pending.selection) return;
    // Focus already moved away (e.g. programmatically within the timeout): write the held text
    // at its saved caret without touching DOM selection or taking focus back.
    editor.change(
      'type',
      (draft) => {
        const range = clampRange(draft.blocks, pending.selection);
        let at = range.start;
        if (range.start.block !== range.end.block || range.start.offset !== range.end.offset) {
          const cut = deleteRange(draft.blocks, range.start, range.end);
          draft.blocks = cut.blocks;
          at = cut.caret;
        }
        draft.blocks = insertText(draft.blocks, at, pending.text).blocks;
      },
      { coalesceKey: 'type' },
    );
  }

  /** Whether at least one command reachable from `prefix` in `at` can take a key right now. */
  function canComplete(at, prefix) {
    return keymap.completions(at, prefix).some((name) => NATIVE.has(name) || (commands.has(name) && (!commands.yields(name) || commands.can(name))));
  }

  /**
   * The mode holds in the text. A field elsewhere (a panel's row, Overflow) uses global keys
   * only, and so does any other control that has the keyboard (a button, the source view):
   * its Tab, Space and Return are its own, whatever the mode keeps from being written.
   */
  function modeAt(target) {
    const field = target?.closest?.('textarea, input, [contenteditable]');
    if (field && field !== editor.root) return GLOBAL;
    const control = target?.closest?.('button, a[href], select, summary, [tabindex]');
    if (control && !editor.root.contains(control)) return GLOBAL;
    return mode;
  }

  const onKey = (event) => {
    if (event.isComposing || ui.get('palette')) return;
    const chord = chordOf(event);
    if (!chord) return;
    const at = modeAt(event.target);
    const { typing = true, unbound } = modes.get(at) ?? {};
    const waiting = keymap.pending;
    let hit = keymap.feed(at, chord);
    // Do not hold a key for a prefix whose only reachable commands yield and cannot run (e.g. Vim off).
    if (hit?.pending && !canComplete(at, hit.pending)) {
      keymap.reset();
      hit = null;
    }
    // A longer key has begun, gone on or ended: whoever shows it is told.
    if (keymap.pending !== waiting) for (const listener of listeners) listener();
    if (!hit) {
      flushHeld();
      // Nothing has the key. In a mode where typing is not writing, it is not written either.
      if (unbound?.(chord, event) === true) take(event);
      else if (!typing && !hasModifier(chord) && ([...chord].length === 1 || WRITES.test(chord))) take(event);
      return;
    }
    if (hit.pending) {
      const extended = Boolean(waiting) && hit.pending === `${waiting} ${chord}`;
      if (!extended) flushHeld();
      const ch = typing && document.activeElement === editor.root ? printableOf(chord) : null;
      if (ch === null) clearHeld();
      else if (extended && held.kind === 'holding') stepHeld({ type: 'extend', ch });
      else stepHeld({ type: 'hold', ch, selection: editor.selection() });
      return take(event);
    }
    const name = hit.command;
    const completed = Boolean(waiting) && keymap.commandFor(at, `${waiting} ${chord}`) === name;
    if (completed) {
      const willRun = NATIVE.has(name) || (commands.has(name) && (!commands.yields(name) || commands.can(name)));
      if (willRun) clearHeld();
      else flushHeld();
    } else {
      flushHeld();
    }

    // Undo and redo are the document's wherever the focus is, except in a field that
    // keeps a history of its own. (The Overflow text is not one: it is part of the document.)
    if ((name === 'undo' || name === 'redo') && event.target.closest?.('textarea, input') && !event.target.closest('#overflow')) return;
    if (NATIVE.has(name)) {
      // The shell's own. A Command key that the menu shows is the menu's, without the page:
      // it works with no window open. Any other key the page takes, as it does its own.
      if (inMenu[name] === chord && /(^|\+)Cmd\+/.test(chord)) return;
      take(event);
      native.call('app.command', { name }).catch(() => {});
      return;
    }
    if (!commands.has(name) || (commands.yields(name) && !commands.can(name))) {
      // The key is left to whatever else would have it. In a mode where typing is not
      // writing, that is not the text: Tab in `normal`, off any group, writes no tab.
      if (unbound?.(chord, event) === true) take(event);
      else if (!typing && !hasModifier(chord) && ([...chord].length === 1 || WRITES.test(chord))) take(event);
      return;
    }
    take(event);
    perform(name);
  };
  let listening = false;
  // Keys held in one document never land in the next one (S3).
  editor.on('change', ({ label }) => {
    if (label === 'load') clearHeld({ resetPending: true });
  });

  /** Runs a command as its key would. The menu bar comes this way too. */
  function perform(command, ...args) {
    // The command first: it may need to know that the tools were off when it was asked for.
    commands.run(command, ...args);
    if (FEATURES.has(command)) ui.set({ read: false });
  }

  /** The key to show for a command: the first it has, as "Ctrl+Shift+R", or '' for none. */
  const label = (command) => keymap.keysFor(command, GLOBAL)[0] ?? '';

  /** What the menu bar shows for each command: one press that a menu can display, with Command for choice. */
  function menuKeys() {
    const canShow = (keys) => !keys.includes(' ') && (/(^|\+)(Ctrl|Cmd|Alt)\+/.test(keys) || /^(Shift\+)?F([1-9]|1[0-2])$/.test(keys));
    return Object.fromEntries(
      keymap.commands().map((command) => {
        const single = keymap.keysFor(command, GLOBAL).filter(canShow);
        return [command, single.find((keys) => /(^|\+)Cmd\+/.test(keys)) ?? single[0] ?? ''];
      }),
    );
  }

  function paint() {
    for (const [id, command] of Object.entries(TIPS)) {
      const control = document.getElementById(id);
      if (label(command)) control.dataset.tip = label(command);
      else delete control.dataset.tip;
    }
    document.getElementById('wordcount').title = label('read') ? `Read (${label('read')})` : 'Read';
  }

  /**
   * Takes the person's keys, as the text of keybindings.json (null when there is no file),
   * and tells the shell what the menu bar is to show and what in the file could not be used.
   * Called once every feature has registered its commands, and again when the file changes.
   */
  function load(text) {
    // Keys held toward a longer key are written, not lost, when the keys are reloaded (C4).
    flushHeld({ resetPending: true });
    const read = readConfig(text);
    const configProblems = keymap.configure(read.config, commands.has);
    problems = [...read.problems, ...configProblems];
    const dialogProblems = [...read.problems, ...keymap.dialogProblems()];
    inMenu = menuKeys();
    paint();
    for (const listener of listeners) listener({ reason: 'load' });
    const catalog = buildCatalog({ defaults: DEFAULTS, keymap, yields: commands.yields });
    native.call('keys.resolved', {
      menu: inMenu,
      problems,
      dialogProblems,
      template: template(DEFAULTS),
      catalog,
      invalidJson: read.problems[0] ?? null,
    }).catch(() => {});
    return problems;
  }

  return {
    keymap,
    perform,
    /**
     * Starts taking keys. Called once everything that takes keys of its own while it is
     * open (the context menu, the cards, the source view, the Lab's menu) has been made:
     * those listen on the window in the capture phase too, and stop a key they take from
     * going further. Listening after them leaves them first, so a key bound here (Escape
     * or an arrow, in a mode) does one thing and not two.
     */
    listen() {
      if (listening) return;
      listening = true;
      window.addEventListener('keydown', onKey, true);
      window.addEventListener('mousedown', () => flushHeld({ resetPending: true }), true);
      editor.root.addEventListener('blur', () => flushHeld({ resetPending: true }));
      // Flush in capture phase so a held key lands before a menu-driven paste or IME composition.
      editor.root.addEventListener('paste', () => flushHeld({ resetPending: true }), true);
      editor.root.addEventListener('compositionstart', () => flushHeld({ resetPending: true }), true);
    },
    load,
    label,
    /** The commands the card lists, with the key each has now: [{ command, keys, label }]. */
    listed: () => DEFAULTS.filter((entry) => entry.card !== false && label(entry.command)).map((entry) => ({ command: entry.command, keys: label(entry.command), label: entry.label })),
    /** What in the person's file could not be used, as sentences. */
    problems: () => [...problems],
    /**
     * Says what a mode is like: `typing: false` keeps keys that have no command from being
     * written, and `unbound(chord, event)` is asked about each such key (true: it was dealt with).
     */
    defineMode(name, { typing = true, unbound = null } = {}) {
      modes.set(name, { typing, unbound });
    },
    get mode() {
      return mode;
    },
    /** Whether a key with no command is written in the mode the keyboard is in. */
    get typing() {
      return modes.get(mode)?.typing ?? true;
    },
    setMode(name) {
      if (name === mode) return;
      flushHeld();
      mode = name;
      keymap.reset();
      document.documentElement.dataset.keys = name;
      for (const listener of listeners) listener();
    },
    /**
     * Calls `listener` when the mode or the keys change. Returns a function that stops it.
     * A reload of the person's keys passes `{ reason: 'load' }`.
     */
    on(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
