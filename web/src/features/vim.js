// Basic Vim mode built on the keymap layer (docs/keybindings.md).
//
// Off by default (`ui.get('vim')`). When enabled, defines the `normal` mode on `keys` and
// registers every motion, insert entry and operator as a named command before `keys.load`
// so `keybindings.json` can rebind any of them. All edits go through `editor.change` and
// `doc/blocks.js`, so alternatives, ghosting, undo and autosave stay intact.

import { lengthOf, textOf } from '../doc/blocks.js';
import {
  clampNormal,
  firstNonBlank,
  nextGraphemeOffset,
  prevGraphemeOffset,
  applyMotion,
  operatorRange,
  yankRange,
  deleteMotionRange,
  deleteLines,
  deleteChars,
  putRegister,
  openLineBelow,
  openLineAbove,
} from '../doc/vim.js';
import { INSERT } from './shortcuts.js';

export const NORMAL = 'normal';

const MAX_COUNT_DIGITS = 4;
const SCROLL_TOP_PAD = 132;
const SCROLL_BOTTOM_PAD = 168;

const MOTION_COMMANDS = [
  ['vim.left', 'left', ['h']],
  ['vim.down', 'down', ['j']],
  ['vim.up', 'up', ['k']],
  ['vim.right', 'right', ['l']],
  ['vim.wordForward', 'wordForward', ['w']],
  ['vim.wordBackward', 'wordBackward', ['b']],
  ['vim.wordEnd', 'wordEnd', ['e']],
  ['vim.lineStart', 'lineStart', ['0']],
  ['vim.firstNonBlank', 'firstNonBlank', ['^']],
  ['vim.lineEnd', 'lineEnd', ['$']],
  ['vim.top', 'top', ['g g']],
  ['vim.bottom', 'bottom', ['G']],
];

export function initVim({ editor, ui, keys, commands, cards }) {
  const indicator = document.getElementById('vim-mode');
  const caretEl = document.getElementById('vim-caret');
  const page = document.getElementById('page');
  const scroller = document.getElementById('scroll');

  let count = '';
  let opCount = '';
  let pendingOp = null; // 'd' | 'c' | 'y' | null
  let goalCol = null;
  let register = null; // { text, runs, linewise } | null

  const inEditor = () => document.activeElement === editor.root;
  // Overlays (menu, cards, source, Lab) take Escape before keys.listen(), so only the
  // bubble-phase alternatives panel needs Escape yielded here. Cards and popovers leave
  // non-Escape keys alone, so normalReady still checks them to avoid editing behind one.
  const hasOverlay = () => Boolean(cards.showing()) || ui.get('source') || ui.get('lab');
  const normalReady = () => Boolean(ui.get('vim')) && keys.mode === NORMAL && inEditor() && !hasOverlay();
  const insertEscReady = () => Boolean(ui.get('vim')) && keys.mode === INSERT && inEditor() && !ui.get('panel');
  const hasPending = () => pendingOp !== null || count !== '' || opCount !== '';

  function clearPending() {
    count = '';
    opCount = '';
    pendingOp = null;
  }

  function currentPos() {
    const selection = editor.selection();
    return clampNormal(editor.blocks, selection ? selection.start : { block: 0, offset: 0 });
  }

  function consumeCount() {
    const n = count ? parseInt(count, 10) : null;
    count = '';
    return n;
  }

  function effectiveCount() {
    const a = opCount ? parseInt(opCount, 10) : null;
    const b = count ? parseInt(count, 10) : null;
    opCount = '';
    count = '';
    if (a === null && b === null) return null;
    return Math.min(9999, Math.max(1, (a ?? 1) * (b ?? 1)));
  }

  function pendingSequence() {
    return `${opCount}${pendingOp ?? ''}${count}${keys.keymap.pending}`;
  }

  // --- indicator and normal-mode caret ------------------------------------------------------

  function paintIndicator() {
    if (!indicator) return;
    if (!ui.get('vim')) {
      indicator.textContent = '';
      return;
    }
    if (keys.mode === NORMAL) {
      const seq = pendingSequence();
      indicator.textContent = seq ? `NORMAL · ${seq}` : 'NORMAL';
    } else {
      indicator.textContent = 'INSERT';
    }
  }

  function caretRect(pos) {
    const block = editor.blocks[pos.block];
    if (!block) return null;
    const text = textOf(block);
    if (text.length > 0) {
      const end = nextGraphemeOffset(text, pos.offset, 1);
      const rect = editor.rangeFor(pos.block, pos.offset, end).getBoundingClientRect();
      if (rect.height > 0) return { left: rect.left, top: rect.top, width: Math.max(rect.width, 8), height: rect.height };
    }
    const p = editor.blockElement(pos.block);
    if (!p) return null;
    const rect = p.getBoundingClientRect();
    return { left: rect.left, top: rect.top, width: 12, height: rect.height };
  }

  function paintCaret() {
    if (!caretEl) return;
    if (!normalReady() || ui.get('read')) {
      caretEl.classList.remove('is-showing');
      return;
    }
    const selection = editor.selection();
    if (!selection || !selection.collapsed) {
      caretEl.classList.remove('is-showing');
      return;
    }
    const pos = clampNormal(editor.blocks, selection.start);
    const rect = caretRect(pos);
    if (!rect) {
      caretEl.classList.remove('is-showing');
      return;
    }
    const origin = page.getBoundingClientRect();
    caretEl.style.left = `${rect.left - origin.left}px`;
    caretEl.style.top = `${rect.top - origin.top}px`;
    caretEl.style.width = `${rect.width}px`;
    caretEl.style.height = `${rect.height}px`;
    caretEl.classList.add('is-showing');
  }

  function revealCaret(pos) {
    const rect = caretRect(pos);
    if (!rect) return;
    const bottomLimit = window.innerHeight - SCROLL_BOTTOM_PAD;
    if (rect.top < SCROLL_TOP_PAD) scroller.scrollTop += rect.top - SCROLL_TOP_PAD;
    else if (rect.top + rect.height > bottomLimit) scroller.scrollTop += rect.top + rect.height - bottomLimit;
  }

  function moveTo(pos, { resetGoal = true } = {}) {
    if (resetGoal) goalCol = pos.offset;
    editor.select(pos);
    revealCaret(pos);
    paintCaret();
  }

  // --- mode transitions ---------------------------------------------------------------------

  function enterNormal({ stepBack = false } = {}) {
    clearPending();
    goalCol = null;
    if (inEditor()) {
      const selection = editor.selection();
      if (selection) {
        const blockText = textOf(editor.blocks[selection.start.block] ?? { runs: [] });
        const target =
          stepBack && selection.collapsed && selection.start.offset > 0
            ? { block: selection.start.block, offset: prevGraphemeOffset(blockText, selection.start.offset, 1) }
            : selection.start;
        editor.select(clampNormal(editor.blocks, target));
      }
    }
    keys.setMode(NORMAL);
    paintIndicator();
    paintCaret();
  }

  function enterInsert(at = null) {
    clearPending();
    goalCol = null;
    if (at) editor.select(at);
    keys.setMode(INSERT);
    paintIndicator();
    paintCaret();
  }

  // --- motions & operators ------------------------------------------------------------------

  function runOperatorOnRange(op, range) {
    if (!range) return;
    if (op === 'y') {
      register = yankRange(editor.blocks, range, { groups: editor.groups });
      const start = range.kind === 'line' ? { block: range.from, offset: firstNonBlank(textOf(editor.blocks[range.from])) } : range.start;
      moveTo(clampNormal(editor.blocks, start));
      return;
    }
    const forChange = op === 'c';
    let result = null;
    editor.change(forChange ? 'vim-change' : 'vim-delete', (draft) => {
      result = deleteMotionRange(draft.blocks, range, { forChange, groups: draft.groups });
      if (!result) return;
      draft.blocks = result.blocks;
      draft.selection = { start: result.caret };
    });
    if (!result) return;
    register = result.register;
    goalCol = null;
    if (forChange) {
      enterInsert();
    } else {
      revealCaret(result.caret);
      paintCaret();
    }
  }

  function runMotion(motion) {
    // When `0` is bound to `vim.lineStart`, typing `10j` or `d10w` reaches this command with
    // digits already accumulated: append `0` to the count rather than jumping to column 0.
    if (motion === 'lineStart' && count !== '' && keys.keymap.keysFor('vim.lineStart', NORMAL).includes('0')) {
      if (count.length < MAX_COUNT_DIGITS) count += '0';
      paintIndicator();
      return;
    }

    const pos = currentPos();
    if (pendingOp) {
      const op = pendingOp;
      const n = effectiveCount();
      pendingOp = null;
      const range = operatorRange(editor.blocks, pos, motion, n, op);
      runOperatorOnRange(op, range);
      paintIndicator();
      return;
    }

    const n = consumeCount();
    const keepGoal = motion === 'down' || motion === 'up';
    const moved = applyMotion(editor.blocks, pos, motion, n, keepGoal ? goalCol : null);
    goalCol = moved.goalCol;
    moveTo(moved.pos, { resetGoal: false });
    paintIndicator();
  }

  function runOperator(op) {
    if (pendingOp === op) {
      const n = effectiveCount() ?? 1;
      pendingOp = null;
      const pos = currentPos();
      const to = Math.min(editor.blocks.length - 1, pos.block + n - 1);
      if (op === 'y') {
        register = yankRange(editor.blocks, { kind: 'line', from: pos.block, to }, { groups: editor.groups });
      } else {
        const forChange = op === 'c';
        let result = null;
        editor.change(forChange ? 'vim-change' : 'vim-delete', (draft) => {
          result = deleteLines(draft.blocks, pos.block, to, { forChange, groups: draft.groups });
          draft.blocks = result.blocks;
          draft.selection = { start: result.caret };
        });
        if (result) {
          register = result.register;
          goalCol = null;
          if (forChange) enterInsert();
          else {
            revealCaret(result.caret);
            paintCaret();
          }
        }
      }
      paintIndicator();
      return;
    }

    if (pendingOp !== null) {
      clearPending();
      paintIndicator();
      return;
    }

    pendingOp = op;
    opCount = count;
    count = '';
    paintIndicator();
  }

  /** Cancels a pending operator if one is active; returns true when the caller should stop. */
  function cancelIfPendingOp() {
    if (pendingOp === null) return false;
    clearPending();
    paintIndicator();
    return true;
  }

  function runEdit(fn) {
    if (cancelIfPendingOp()) return;
    const n = consumeCount() ?? 1;
    fn(currentPos(), n);
    paintIndicator();
  }

  // --- mode definition & command registration -----------------------------------------------

  keys.defineMode(NORMAL, {
    typing: false,
    unbound(chord) {
      if (!normalReady()) return false;
      if (/^[1-9]$/.test(chord) || (chord === '0' && count !== '')) {
        if (count.length < MAX_COUNT_DIGITS) count += chord;
        paintIndicator();
        return true;
      }
      if (hasPending()) {
        clearPending();
        paintIndicator();
        return chord !== 'Escape';
      }
      return false;
    },
  });

  // Keep yields: false so normal-mode keys never leak into #editor while an overlay is open.
  const normalCmd = (name, run) => commands.register(name, run, { enabled: normalReady });

  for (const [name, motion] of MOTION_COMMANDS) normalCmd(name, () => runMotion(motion));

  normalCmd('vim.delete', () => runOperator('d'));
  normalCmd('vim.change', () => runOperator('c'));
  normalCmd('vim.yank', () => runOperator('y'));

  normalCmd('vim.insert', () => {
    if (cancelIfPendingOp()) return;
    consumeCount();
    enterInsert(currentPos());
  });
  normalCmd('vim.append', () => {
    if (cancelIfPendingOp()) return;
    consumeCount();
    const pos = currentPos();
    const text = textOf(editor.blocks[pos.block]);
    enterInsert({ block: pos.block, offset: text.length ? nextGraphemeOffset(text, pos.offset, 1) : 0 });
  });
  normalCmd('vim.insertLineStart', () => {
    if (cancelIfPendingOp()) return;
    consumeCount();
    const pos = currentPos();
    enterInsert({ block: pos.block, offset: firstNonBlank(textOf(editor.blocks[pos.block])) });
  });
  normalCmd('vim.appendLineEnd', () => {
    if (cancelIfPendingOp()) return;
    consumeCount();
    const pos = currentPos();
    enterInsert({ block: pos.block, offset: lengthOf(editor.blocks[pos.block]) });
  });
  normalCmd('vim.openBelow', () => {
    runEdit((pos) => {
      let result = null;
      editor.change('vim-open', (draft) => {
        result = openLineBelow(draft.blocks, pos);
        draft.blocks = result.blocks;
        draft.selection = { start: result.caret };
      });
      if (result) {
        revealCaret(result.caret);
        enterInsert();
      }
    });
  });
  normalCmd('vim.openAbove', () => {
    runEdit((pos) => {
      let result = null;
      editor.change('vim-open', (draft) => {
        result = openLineAbove(draft.blocks, pos);
        draft.blocks = result.blocks;
        draft.selection = { start: result.caret };
      });
      if (result) {
        revealCaret(result.caret);
        enterInsert();
      }
    });
  });

  normalCmd('vim.deleteChar', () => {
    runEdit((pos, n) => {
      let result = null;
      editor.change('vim-delete', (draft) => {
        result = deleteChars(draft.blocks, pos, n);
        if (!result) return;
        draft.blocks = result.blocks;
        draft.selection = { start: result.caret };
      });
      if (result) {
        register = result.register;
        goalCol = null;
        paintCaret();
      }
    });
  });

  normalCmd('vim.putAfter', () => {
    runEdit((pos, n) => {
      if (!register) return;
      let result = null;
      editor.change('vim-put', (draft) => {
        result = putRegister(draft.blocks, pos, register, { before: false, count: n, groups: draft.groups });
        if (!result) return;
        draft.blocks = result.blocks;
        if (result.groups) draft.groups = result.groups;
        draft.selection = { start: result.caret };
      });
      if (result) {
        goalCol = null;
        revealCaret(result.caret);
        paintCaret();
      }
    });
  });

  normalCmd('vim.putBefore', () => {
    runEdit((pos, n) => {
      if (!register) return;
      let result = null;
      editor.change('vim-put', (draft) => {
        result = putRegister(draft.blocks, pos, register, { before: true, count: n, groups: draft.groups });
        if (!result) return;
        draft.blocks = result.blocks;
        if (result.groups) draft.groups = result.groups;
        draft.selection = { start: result.caret };
      });
      if (result) {
        goalCol = null;
        revealCaret(result.caret);
        paintCaret();
      }
    });
  });

  normalCmd('vim.undo', () => {
    runEdit((_pos, n) => {
      for (let i = 0; i < n; i++) if (!commands.run('undo')) break;
      const sel = editor.selection();
      if (sel?.collapsed) editor.select(clampNormal(editor.blocks, sel.start));
      goalCol = null;
      paintCaret();
    });
  });

  normalCmd('vim.redo', () => {
    runEdit((_pos, n) => {
      for (let i = 0; i < n; i++) if (!commands.run('redo')) break;
      const sel = editor.selection();
      if (sel?.collapsed) editor.select(clampNormal(editor.blocks, sel.start));
      goalCol = null;
      paintCaret();
    });
  });

  commands.register('vim.normal', () => enterNormal({ stepBack: true }), {
    enabled: insertEscReady,
    yields: true,
  });

  commands.register(
    'vim.cancel',
    () => {
      clearPending();
      paintIndicator();
    },
    {
      enabled: () => Boolean(ui.get('vim')) && keys.mode === NORMAL && !ui.get('panel') && hasPending(),
      yields: true,
    },
  );

  commands.register('vim.toggle', () => ui.toggle('vim'));

  // Default bindings in `normal`, `insert` and `global`. Registered before `keys.load(...)`
  // so the person's keybindings.json can rebind any of them.
  keys.keymap.addDefaults(NORMAL, {
    ...Object.fromEntries(MOTION_COMMANDS.map(([name, , defaults]) => [name, defaults])),
    'vim.insert': ['i'],
    'vim.append': ['a'],
    'vim.insertLineStart': ['I'],
    'vim.appendLineEnd': ['A'],
    'vim.openBelow': ['o'],
    'vim.openAbove': ['O'],
    'vim.delete': ['d'],
    'vim.change': ['c'],
    'vim.yank': ['y'],
    'vim.deleteChar': ['x'],
    'vim.putAfter': ['p'],
    'vim.putBefore': ['P'],
    'vim.undo': ['u'],
    'vim.redo': ['Ctrl+R'],
    'vim.cancel': ['Escape'],
  });
  keys.keymap.addDefaults(INSERT, {
    'vim.normal': ['Escape'],
  });
  keys.keymap.addDefaults('global', {
    'vim.toggle': [],
  });

  // --- listeners ----------------------------------------------------------------------------

  keys.on(() => {
    paintIndicator();
    paintCaret();
  });

  ui.on((flags, patch) => {
    if ('vim' in patch) {
      clearPending();
      goalCol = null;
      if (flags.vim) enterNormal({ stepBack: false });
      else keys.setMode(INSERT);
    } else if (patch.source || patch.lab) {
      clearPending();
    }
    paintIndicator();
    paintCaret();
  });

  editor.on('selection', paintCaret);
  editor.on('change', ({ label }) => {
    if (label === 'load') {
      clearPending();
      goalCol = null;
    }
    paintCaret();
  });
  editor.root.addEventListener('mousedown', () => {
    clearPending();
    goalCol = null;
    paintIndicator();
  });
  editor.root.addEventListener('focus', paintCaret);
  editor.root.addEventListener('blur', () => {
    clearPending();
    paintIndicator();
    paintCaret();
  });
  window.addEventListener('resize', paintCaret);

  // Honor saved `vim: true` on launch.
  if (ui.get('vim')) keys.setMode(NORMAL);
  paintIndicator();
  paintCaret();

  return {
    enabled: () => Boolean(ui.get('vim')),
    mode: () => keys.mode,
    pending: pendingSequence,
    register: () => (register ? { text: register.text, linewise: register.linewise } : null),
  };
}
