// Basic Vim mode built on the keymap layer (docs/keybindings.md).
//
// Off by default (`ui.get('vim')`). When enabled, defines the `normal` mode on `keys` and
// registers every motion, insert entry and operator as a named command before `keys.load`
// so `keybindings.json` can rebind any of them. All edits go through `editor.change` and
// `doc/blocks.ts`, so alternatives, ghosting, undo and autosave stay intact.

import { lengthOf, textOf } from '../doc/blocks.ts';
import {
  clampNormal,
  firstNonBlank,
  graphemes,
  nextGraphemeOffset,
  prevGraphemeOffset,
  applyMotion,
  groupVisualLines,
  applyVisualVerticalMotion,
  operatorRange,
  visualRange,
  rangeSpan,
  yankRange,
  deleteMotionRange,
  deleteLines,
  deleteChars,
  putRegister,
  openLineBelow,
  openLineAbove,
} from '../doc/vim.ts';
import {
  initialVimMode,
  checkVimModeState,
  transitionVimMode,
  keysModeOf,
  hasPendingInput,
  countOf,
  effectiveCount as effectiveCountOf,
  pendingText,
} from '../doc/vim-mode.ts';
import type { VimMotion, VimOperatorKey, VimRange, VimRegister, VisualBox, VisualLine } from '../doc/vim.ts';
import { assertNever } from '../types/assert.ts';
import { byId } from './dom.ts';
import { INSERT } from './shortcuts.ts';
import type { Keys } from './shortcuts.ts';
import type { Alternatives } from './alternatives.ts';
import type { Cards } from './cards.ts';
import type { Lab } from './lab.ts';
import type { Commands } from '../commands.ts';
import type { Editor, EditorDraft } from '../editor/editor.ts';
import type { UI } from '../state.ts';
import type { GroupPlace } from '../doc/blocks.ts';
import type { Block, Groups, Pos } from '../types/doc.ts';
import type { Chord } from '../types/keys.ts';
import type { VimModeEvent, VimModeState } from '../types/machines.ts';

export const NORMAL = 'normal';
export const VISUAL = 'visual';

export interface VimOptions {
  editor: Editor;
  ui: UI;
  keys: Keys;
  commands: Commands;
  cards: Pick<Cards, 'showing'>;
  alternatives?: Pick<Alternatives, 'selecting'> | null;
  lab?: Pick<Lab, 'syncVisual' | 'selecting'> | null;
}

/** The Vim handle: what the page and the UI tests read of it. */
export interface Vim {
  enabled(): boolean;
  mode(): string;
  /** The keys typed toward a command so far, as the indicator shows them. */
  pending(): string;
  /** The visual selection as { anchor, cursor, linewise }, or null. */
  visual(): { anchor: Pos; cursor: Pos; linewise: boolean } | null;
  /** The mode machine's state (doc/vim-mode.ts), a copy. */
  state(): VimModeState;
  register(): { text: string; linewise: boolean } | null;
}

/** A caret box in viewport coordinates. */
interface CaretBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** What the function given `editor.change` made, read after it has run. */
interface ChangeOutcome<T> {
  result: T | null;
}

/** An edit `editor.change` makes: new blocks, the caret, and (for a put) new groups. */
interface BlocksEdit {
  blocks: Block[];
  caret: Pos;
  groups?: Groups;
}

const SCROLL_TOP_PAD = 132;
const SCROLL_BOTTOM_PAD = 168;

const MOTION_COMMANDS: readonly (readonly [string, VimMotion, readonly Chord[]])[] = [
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

export function initVim({ editor, ui, keys, commands, cards, alternatives, lab }: VimOptions): Vim {
  const indicator = byId('vim-mode', HTMLElement);
  const caretEl = byId('vim-caret', HTMLElement);
  const page = byId('page', HTMLElement);
  const scroller = byId('scroll', HTMLElement);

  // The mode, its count and waiting operator, and the visual selection, as one tagged value
  // (doc/vim-mode.ts). The visual selection lives only inside `{ kind: 'visual' }`, so it
  // cannot outlast the mode. The page's own selection shows it, so every command that acts
  // on the selection (alternatives, bold, ghost) acts on exactly this.
  let modeState = initialVimMode();
  let goalCol: number | null = null;
  let goalX: number | null = null;
  let measureRange: Range | null = null;
  let register: VimRegister | null = null;
  // The keys pressed toward a longer one (`g`) when Escape came: the key layer has dropped it
  // by the time `vim.cancel` is asked whether it can run.
  let escChord = '';

  /** The visual state ({ kind: 'visual', anchor, cursor, linewise, count }), or null. */
  const visualState = () => (modeState.kind === 'visual' ? modeState : null);

  /** Moves the mode machine and does what it says: the key layer's mode, the undo group. */
  function apply(event: VimModeEvent): void {
    const result = transitionVimMode(modeState, event);
    modeState = checkVimModeState(result.state);

    for (const effect of result.effects) {
      switch (effect.type) {
        case 'keysMode':
          keys.setMode(effect.mode);
          break;
        case 'breakUndoGroup':
          editor.breakUndoGroup();
          break;
        default:
          assertNever(effect, 'vim effect');
      }
    }
  }

  /** Makes one edit through `editor.change`, leaving the caret where it says; the edit, or null for none. */
  function changeBlocks<T extends BlocksEdit>(label: string, edit: (draft: EditorDraft) => T | null): T | null {
    // A box, not a `let`: the type checker would take a `let` set only in the callback to be null still.
    const made: ChangeOutcome<T> = { result: null };
    editor.change(label, (draft) => {
      const result = edit(draft);
      made.result = result;

      if (!result) return;
      draft.blocks = result.blocks;

      if (result.groups) draft.groups = result.groups;
      draft.selection = { start: result.caret };
    });

    return made.result;
  }

  const inEditor = (): boolean => document.activeElement === editor.root;
  // Overlays (menu, cards, source, Lab) take Escape before keys.listen(), so only the
  // bubble-phase alternatives panel needs Escape yielded here. Cards and popovers leave
  // non-Escape keys alone, so normalReady still checks them to avoid editing behind one.
  const hasOverlay = (): boolean => Boolean(cards.showing()) || ui.get('source') || ui.get('lab') || ui.get('palette');
  const ready = (mode: string): boolean => Boolean(ui.get('vim')) && keys.mode === mode && inEditor() && !hasOverlay();
  const normalReady = (): boolean => ready(NORMAL);
  const visualReady = (): boolean => visualState() !== null && ready(VISUAL);
  const modalReady = (): boolean => normalReady() || visualReady();
  const insertEscReady = (): boolean => Boolean(ui.get('vim')) && keys.mode === INSERT && inEditor() && !ui.get('panel');
  const hasPending = (): boolean => hasPendingInput(modeState) || keys.keymap.pending !== '' || escChord !== '';

  function clearPending(): void {
    apply({ type: 'clearPending' });
  }

  function currentPos(): Pos {
    const visual = visualState();

    if (visual) return clampNormal(editor.blocks, visual.cursor);
    const selection = editor.selection();

    return clampNormal(editor.blocks, selection ? selection.start : { block: 0, offset: 0 });
  }

  function consumeCount(): number | null {
    const n = countOf(modeState);
    clearPending();

    return n;
  }

  function effectiveCount(): number | null {
    const n = effectiveCountOf(modeState);
    apply({ type: 'consumeMotion' });

    return n;
  }

  function pendingSequence(): string {
    return `${pendingText(modeState)}${keys.keymap.pending}`;
  }

  // --- indicator and normal-mode caret ------------------------------------------------------

  function paintIndicator(): void {
    const visual = visualState();

    if (!ui.get('vim')) {
      delete document.documentElement.dataset.visualKind;
      indicator.textContent = '';

      return;
    }

    if (keys.mode === VISUAL && visual) {
      document.documentElement.dataset.visualKind = visual.linewise ? 'line' : 'char';
    } else {
      delete document.documentElement.dataset.visualKind;
    }

    if (keys.mode === NORMAL) {
      const seq = pendingSequence();
      indicator.textContent = seq ? `NORMAL · ${seq}` : 'NORMAL';
    } else if (keys.mode === VISUAL) {
      const name = visual?.linewise ? 'VISUAL LINE' : 'VISUAL';
      indicator.textContent = visual?.count ? `${name} · ${visual.count}` : name;
    } else {
      indicator.textContent = 'INSERT';
    }
  }

  function caretRect(pos: Pos): CaretBox | null {
    const block = editor.blocks[pos.block];

    if (!block) return null;
    const text = textOf(block);

    if (text.length > 0) {
      const end = nextGraphemeOffset(text, pos.offset, 1);
      // The first letter of a line that the paragraph wrapped to has two boxes: one of no
      // width at the end of the line above, where the wrap is, and the letter's own. The box
      // around both is as wide as the line and two lines high, so the letter's own is taken:
      // the last box that has a width, or failing that the last that has a height.
      const boxes = [...editor.rangeFor(pos.block, pos.offset, end).getClientRects()].filter((box) => box.height > 0);
      const rect = boxes.findLast((box) => box.width > 0) ?? boxes[boxes.length - 1];

      if (rect) return { left: rect.left, top: rect.top, width: Math.max(rect.width, 8), height: rect.height };
    }

    const p = editor.blockElement(pos.block);

    if (!p) return null;
    const rect = p.getBoundingClientRect();

    return { left: rect.left, top: rect.top, width: 12, height: rect.height };
  }

  function paintCaret(): void {
    let pos: Pos | null = null;
    const visual = visualState();

    if (visual && visualReady()) pos = clampNormal(editor.blocks, visual.cursor);
    else if (normalReady()) {
      const selection = editor.selection();

      if (selection?.collapsed) pos = clampNormal(editor.blocks, selection.start);
    }

    const rect = pos && caretRect(pos);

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

  function revealCaret(pos: Pos): void {
    const rect = caretRect(pos);

    if (!rect) return;
    const bottomLimit = window.innerHeight - SCROLL_BOTTOM_PAD;

    if (rect.top < SCROLL_TOP_PAD) scroller.scrollTop += rect.top - SCROLL_TOP_PAD;
    else if (rect.top + rect.height > bottomLimit) scroller.scrollTop += rect.top + rect.height - bottomLimit;
  }

  function measureBlockLines(blockIndex: number): VisualLine[] {
    const block = editor.blocks[blockIndex];
    const p = editor.blockElement(blockIndex);

    if (!block || !p) return [{ items: [], left: 0 }];
    const text = textOf(block);
    const pRect = p.getBoundingClientRect();

    if (!text.length) return [{ items: [], left: pRect.left }];

    const nodes: { node: Text; start: number; end: number }[] = [];
    const walker = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
    let cursor = 0;

    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      // SHOW_TEXT walks text nodes only: this narrows the walker's Node to the Text it is.
      if (!(node instanceof Text)) continue;
      const len = node.data.length;

      if (!len) continue;
      nodes.push({ node, start: cursor, end: cursor + len });
      cursor += len;
    }

    if (!nodes.length) return [{ items: [], left: pRect.left }];

    const range = (measureRange ??= document.createRange());
    const items: VisualBox[] = [];
    let nodeIdx = 0;

    for (const seg of graphemes(text)) {
      while (nodeIdx < nodes.length - 1 && nodes[nodeIdx].end <= seg.start) nodeIdx += 1;
      const startNode = nodes[nodeIdx];
      let endNodeIdx = nodeIdx;

      while (endNodeIdx < nodes.length - 1 && nodes[endNodeIdx].end < seg.end) endNodeIdx += 1;
      const endNode = nodes[endNodeIdx];
      range.setStart(startNode.node, Math.max(0, Math.min(seg.start - startNode.start, startNode.node.data.length)));
      range.setEnd(endNode.node, Math.max(0, Math.min(seg.end - endNode.start, endNode.node.data.length)));
      const boxes = [...range.getClientRects()].filter((box) => box.height > 0);
      const rect = boxes.findLast((box) => box.width > 0) ?? boxes[boxes.length - 1];

      if (rect) items.push({ offset: seg.start, top: rect.top, height: rect.height, left: rect.left, width: rect.width });
    }

    return groupVisualLines(items);
  }

  function moveTo(pos: Pos, { resetGoal = true }: { resetGoal?: boolean } = {}): void {
    if (resetGoal) {
      goalCol = pos.offset;
      goalX = null;
    }

    editor.select(pos);
    revealCaret(pos);
    paintCaret();
    lab?.syncVisual();
  }

  // --- mode transitions ---------------------------------------------------------------------

  function enterNormal({ stepBack = false }: { stepBack?: boolean } = {}): void {
    goalCol = null;
    goalX = null;

    if (inEditor()) {
      const selection = editor.selection();

      if (selection) {
        const block = editor.blocks[selection.start.block];
        const blockText = block ? textOf(block) : '';

        const target =
          stepBack && selection.collapsed && selection.start.offset > 0
            ? { block: selection.start.block, offset: prevGraphemeOffset(blockText, selection.start.offset, 1) }
            : selection.start;

        editor.select(clampNormal(editor.blocks, target));
      }
    }

    apply({ type: 'enterNormal' });
    paintIndicator();
    paintCaret();
    lab?.syncVisual();
  }

  function enterInsert(at: Pos | null = null): void {
    goalCol = null;
    goalX = null;

    if (at) editor.select(at);
    apply({ type: 'enterInsert' });
    paintIndicator();
    paintCaret();
    lab?.syncVisual();
  }

  // --- visual mode --------------------------------------------------------------------------

  /** Shows the visual selection as the page's selection, with the block caret on its cursor. */
  function paintVisual(): void {
    const visual = visualState();

    if (!visual) return;
    document.documentElement.dataset.visualKind = visual.linewise ? 'line' : 'char';
    const span = rangeSpan(editor.blocks, visualRange(editor.blocks, visual.anchor, visual.cursor, visual.linewise));
    editor.select(span.start, span.end);
    revealCaret(clampNormal(editor.blocks, visual.cursor));
    paintCaret();
    lab?.syncVisual();
  }

  /**
   * Leaves visual mode for normal mode.
   * @param collapse puts the caret where the cursor was; false leaves the selection to
   *   whatever has taken it (the panel, an edit)
   */
  function exitVisual({ collapse = true }: { collapse?: boolean } = {}): void {
    const at = visualState()?.cursor ?? null;
    apply({ type: 'exitVisual' });
    delete document.documentElement.dataset.visualKind;
    clearPending();

    if (keys.mode === VISUAL) keys.setMode(NORMAL);

    if (collapse && at && inEditor()) moveTo(clampNormal(editor.blocks, at));
    paintIndicator();
    paintCaret();
    lab?.syncVisual();
  }

  /** `v` and `V`: starts a selection, changes its kind, or (the same key again) ends it. */
  function toggleVisual(linewise: boolean): void {
    if (cancelIfPendingOp()) return;
    consumeCount();
    const visual = visualState();

    if (visual && visual.linewise === linewise) return exitVisual();
    apply({ type: 'toggleVisual', linewise, pos: currentPos() });
    paintVisual();
    paintIndicator();
  }

  // Alternatives by keys (features/alternatives.ts): Tab, Shift+Tab, Ctrl+N and Ctrl+P act on
  // the unambiguous group intersecting the selection (or an exact match when groups overlap).
  // The text changes under the selection, which ends the mode as any change does; the
  // selection is then made again, by character, of exactly the group as it now reads, with
  // the cursor on its last character. So the key again shows the next version, and `d`, `c`
  // or `y` act on the one that shows.
  const selectedCursor = (): Pos | null => {
    const visual = visualState();

    return visual && keys.mode === VISUAL ? clampNormal(editor.blocks, visual.cursor) : null;
  };

  const selectedRange = (): { start: Pos; end: Pos } | null => {
    const visual = visualState();

    return visual && keys.mode === VISUAL ? rangeSpan(editor.blocks, visualRange(editor.blocks, visual.anchor, visual.cursor, visual.linewise)) : null;
  };

  alternatives?.selecting({
    cursor: selectedCursor,
    range: selectedRange,
    select(where: GroupPlace) {
      const last = prevGraphemeOffset(textOf(editor.blocks[where.block]), where.end, 1);
      clearPending();
      goalCol = null;
      goalX = null;
      apply({
        type: 'enterVisualRange',
        anchor: { block: where.block, offset: where.start },
        cursor: { block: where.block, offset: Math.max(where.start, last) },
        linewise: false,
      });
      paintVisual();
      paintIndicator();
    },
  });

  const labCursor = (): Pos | null => {
    const visual = selectedCursor();

    if (visual) return visual;

    return normalReady() ? currentPos() : null;
  };

  const labRange = (): { start: Pos; end: Pos } | null => {
    const visual = selectedRange();

    if (visual) return visual;

    if (!normalReady()) return null;

    const pos = currentPos();

    return { start: pos, end: pos };
  };

  // The Lab ends visual mode through Vim (its scan restarting), never by setting the key
  // layer's mode itself: that left the selection live behind a NORMAL indicator (C1).
  lab?.selecting({
    cursor: labCursor,
    range: labRange,
    exitVisual: ({ collapse = false }: { collapse?: boolean } = {}) => {
      if (visualState()) exitVisual({ collapse });
    },
  });

  // --- motions & operators ------------------------------------------------------------------

  function runOperatorOnRange(op: VimOperatorKey, range: VimRange | null): void {
    if (!range) return;

    if (op === 'y') {
      register = yankRange(editor.blocks, range, { groups: editor.groups });
      const start = range.kind === 'line' ? { block: range.from, offset: firstNonBlank(textOf(editor.blocks[range.from])) } : range.start;
      moveTo(clampNormal(editor.blocks, start));

      return;
    }

    const forChange = op === 'c';

    const result = changeBlocks(forChange ? 'vim-change' : 'vim-delete', (draft) =>
      deleteMotionRange(draft.blocks, range, { forChange, groups: draft.groups }),
    );

    if (!result) return;
    register = result.register;
    goalCol = null;
    goalX = null;

    if (forChange) {
      enterInsert();
    } else {
      revealCaret(result.caret);
      paintCaret();
    }
  }

  function runMotion(motion: VimMotion): void {
    // When `0` is bound to `vim.lineStart`, typing `10j` or `d10w` reaches this command with
    // digits already accumulated: append `0` to the count rather than jumping to column 0.
    if (motion === 'lineStart' && countOf(modeState) !== null && keys.keymap.keysFor('vim.lineStart', keys.mode).includes('0')) {
      apply({ type: 'digit', ch: '0' });
      paintIndicator();

      return;
    }

    // The way a motion goes by visual (wrapped) lines, or null when it moves by text.
    const visualVertical = (m: VimMotion): 'down' | 'up' | null => (ui.get('vimVisualLines') && (m === 'down' || m === 'up') ? m : null);
    const vertical = visualVertical(motion);

    const visual = visualState();

    if (visual) {
      const n = consumeCount();

      if (!visual.linewise && vertical) {
        const moved = applyVisualVerticalMotion(
          editor.blocks,
          currentPos(),
          vertical,
          n,
          goalX ?? (goalCol === Infinity ? Infinity : null),
          measureBlockLines,
        );

        goalX = moved.goalX;
        apply({ type: 'updateVisualCursor', cursor: moved.pos });
      } else {
        goalX = null;
        const moved = applyMotion(editor.blocks, currentPos(), motion, n, motion === 'down' || motion === 'up' ? goalCol : null);
        goalCol = moved.goalCol;
        apply({ type: 'updateVisualCursor', cursor: moved.pos });
      }

      paintVisual();
      paintIndicator();

      return;
    }

    const pos = currentPos();

    if (modeState.kind === 'normal' && modeState.pendingOp) {
      const op = modeState.pendingOp;
      const n = effectiveCount();
      goalX = null;
      const range = operatorRange(editor.blocks, pos, motion, n, op);
      runOperatorOnRange(op, range);
      paintIndicator();

      return;
    }

    const n = consumeCount();

    if (vertical) {
      const moved = applyVisualVerticalMotion(
        editor.blocks,
        pos,
        vertical,
        n,
        goalX ?? (goalCol === Infinity ? Infinity : null),
        measureBlockLines,
      );

      goalX = moved.goalX;
      moveTo(moved.pos, { resetGoal: false });
      paintIndicator();

      return;
    }

    goalX = null;
    const keepGoal = motion === 'down' || motion === 'up';
    const moved = applyMotion(editor.blocks, pos, motion, n, keepGoal ? goalCol : null);
    goalCol = moved.goalCol;
    moveTo(moved.pos, { resetGoal: false });
    paintIndicator();
  }

  function runOperator(op: VimOperatorKey): void {
    const visual = visualState();

    if (visual) {
      // The selection is the range: the operator acts at once, and the mode is over.
      const range = visualRange(editor.blocks, visual.anchor, visual.cursor, visual.linewise);
      apply({ type: 'exitVisual' });
      runOperatorOnRange(op, range);
      paintIndicator();
      lab?.syncVisual();

      return;
    }

    const pendingOp = modeState.kind === 'normal' ? modeState.pendingOp : null;

    if (pendingOp === op) {
      const n = effectiveCount() ?? 1;
      const pos = currentPos();
      const to = Math.min(editor.blocks.length - 1, pos.block + n - 1);

      if (op === 'y') {
        register = yankRange(editor.blocks, { kind: 'line', from: pos.block, to }, { groups: editor.groups });
      } else {
        const forChange = op === 'c';

        const result = changeBlocks(forChange ? 'vim-change' : 'vim-delete', (draft) =>
          deleteLines(draft.blocks, pos.block, to, { forChange, groups: draft.groups }),
        );

        if (result) {
          register = result.register;
          goalCol = null;
          goalX = null;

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

    apply({ type: 'operator', op });
    paintIndicator();
  }

  /** Cancels a pending operator if one is active; returns true when the caller should stop. */
  function cancelIfPendingOp(): boolean {
    if (modeState.kind !== 'normal' || modeState.pendingOp === null) return false;
    clearPending();
    paintIndicator();

    return true;
  }

  function runEdit(fn: (pos: Pos, n: number) => void): void {
    if (cancelIfPendingOp()) return;
    const n = consumeCount() ?? 1;
    fn(currentPos(), n);
    paintIndicator();
  }

  // --- mode definition & command registration -----------------------------------------------

  const modal = {
    typing: false,
    unbound(chord: Chord): boolean {
      if (!modalReady()) return false;

      if (/^[1-9]$/.test(chord) || (chord === '0' && countOf(modeState) !== null)) {
        apply({ type: 'digit', ch: chord });
        paintIndicator();

        return true;
      }

      if (hasPendingInput(modeState)) {
        clearPending();
        paintIndicator();

        return chord !== 'Escape';
      }

      return false;
    },
  };

  const VERSIONS = ['alternatives.next', 'alternatives.previous'];
  const forVersions = (chord: Chord): boolean => VERSIONS.some((name) => keys.keymap.keysFor(name, VISUAL).includes(chord));
  const normalTab = (chord: Chord): boolean => chord === 'Tab' || chord === 'Shift+Tab';
  keys.defineMode(NORMAL, { ...modal, unbound: (chord: Chord) => modal.unbound(chord) || (modalReady() && normalTab(chord)) });
  // The keys for versions (Tab, Shift+Tab, Ctrl+N, Ctrl+P, or the person's own) are left
  // alone when the cursor is on no group. In visual mode they must not go on to the text:
  // Ctrl+N there is the Mac's "down a line", which would put a caret in place of the
  // selection and leave the mode holding a selection that is gone.
  keys.defineMode(VISUAL, { ...modal, unbound: (chord: Chord) => modal.unbound(chord) || (modalReady() && forVersions(chord)) });

  // Keep yields: false so normal-mode keys never leak into #editor while an overlay is open.
  const normalCmd = (name: string, run: () => void): void => commands.register(name, run, { enabled: normalReady });

  // Motions and operators hold in visual mode too: there a motion moves the end of the selection.
  const modalCmd = (name: string, run: () => void): void => commands.register(name, run, { enabled: modalReady });

  for (const [name, motion] of MOTION_COMMANDS) modalCmd(name, () => runMotion(motion));

  modalCmd('vim.delete', () => runOperator('d'));
  modalCmd('vim.change', () => runOperator('c'));
  modalCmd('vim.yank', () => runOperator('y'));

  modalCmd('vim.visual', () => toggleVisual(false));
  modalCmd('vim.visualLine', () => toggleVisual(true));
  commands.register('vim.visualExit', () => exitVisual(), { enabled: visualReady });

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
      const result = changeBlocks('vim-open', (draft) => openLineBelow(draft.blocks, pos));

      if (result) {
        revealCaret(result.caret);
        enterInsert();
      }
    });
  });
  normalCmd('vim.openAbove', () => {
    runEdit((pos) => {
      const result = changeBlocks('vim-open', (draft) => openLineAbove(draft.blocks, pos));

      if (result) {
        revealCaret(result.caret);
        enterInsert();
      }
    });
  });

  normalCmd('vim.deleteChar', () => {
    runEdit((pos, n) => {
      const result = changeBlocks('vim-delete', (draft) => deleteChars(draft.blocks, pos, n));

      if (result) {
        register = result.register;
        goalCol = null;
        goalX = null;
        paintCaret();
      }
    });
  });

  normalCmd('vim.putAfter', () => {
    runEdit((pos, n) => {
      const kept = register;

      if (!kept) return;
      const result = changeBlocks('vim-put', (draft) => putRegister(draft.blocks, pos, kept, { before: false, count: n, groups: draft.groups }));

      if (result) {
        goalCol = null;
        goalX = null;
        revealCaret(result.caret);
        paintCaret();
      }
    });
  });

  normalCmd('vim.putBefore', () => {
    runEdit((pos, n) => {
      const kept = register;

      if (!kept) return;
      const result = changeBlocks('vim-put', (draft) => putRegister(draft.blocks, pos, kept, { before: true, count: n, groups: draft.groups }));

      if (result) {
        goalCol = null;
        goalX = null;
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
      goalX = null;
      paintCaret();
    });
  });

  normalCmd('vim.redo', () => {
    runEdit((_pos, n) => {
      for (let i = 0; i < n; i++) if (!commands.run('redo')) break;
      const sel = editor.selection();

      if (sel?.collapsed) editor.select(clampNormal(editor.blocks, sel.start));
      goalCol = null;
      goalX = null;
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
      keys.keymap.reset();
      escChord = '';
      paintIndicator();
    },
    {
      // A prefix such as `g` counts too: Escape after it ends it here rather than going on to
      // the alternatives panel or the Lab's card below.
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
    'vim.visual': ['v'],
    'vim.visualLine': ['V'],
    'alternatives.next': ['Tab'],
    'alternatives.previous': ['Shift+Tab'],
  });
  keys.keymap.addDefaults(VISUAL, {
    ...Object.fromEntries(MOTION_COMMANDS.map(([name, , defaults]) => [name, defaults])),
    'vim.delete': ['d', 'x'],
    'vim.change': ['c'],
    'vim.yank': ['y'],
    'vim.visual': ['v'],
    'vim.visualLine': ['V'],
    'vim.visualExit': ['Escape'],
    // In normal and visual modes Tab/Shift+Tab cycle versions; in insert mode Tab writes a tab.
    'alternatives.next': ['Tab'],
    'alternatives.previous': ['Shift+Tab'],
  });
  keys.keymap.addDefaults(INSERT, {
    'vim.normal': ['Escape'],
  });
  keys.keymap.addDefaults('global', {
    'vim.toggle': [],
  });

  // --- listeners ----------------------------------------------------------------------------

  /**
   * Brings the machine back in line when something else set the key layer's mode. Visual
   * mode in particular cannot outlast a mode that is not visual: its selection goes with it.
   */
  function reconcile(): void {
    if (modeState.kind === 'off' || keys.mode === keysModeOf(modeState.kind)) return;
    const wasVisual = modeState.kind === 'visual';

    if (keys.mode === NORMAL) apply({ type: 'enterNormal' });
    else if (keys.mode === INSERT) apply({ type: 'enterInsert' });
    else if (keys.mode === VISUAL) {
      // Only Vim makes a visual selection: a bare switch to visual has none to show.
      keys.setMode(keysModeOf(modeState.kind));

      return;
    } else if (wasVisual) apply({ type: 'exitVisual' }); // a mode of someone else's

    if (wasVisual) {
      delete document.documentElement.dataset.visualKind;
      lab?.syncVisual();
    }
  }

  keys.on((change) => {
    // The person's keys were read again: what was typed toward a command means nothing now.
    if (change?.reason === 'load') clearPending();
    reconcile();
    paintIndicator();
    paintCaret();
  });

  // Note the prefix Escape ends before the key layer drops it (see `vim.cancel`).
  window.addEventListener(
    'keydown',
    (event) => {
      if (event.isComposing) return;
      escChord = event.key === 'Escape' ? keys.keymap.pending : '';

      if (escChord) setTimeout(() => (escChord = ''), 0);
    },
    true,
  );

  ui.on((flags, patch) => {
    if ('vim' in patch) {
      goalCol = null;
      goalX = null;

      if (flags.vim) {
        apply({ type: 'enable' });
        enterNormal({ stepBack: false });
      } else {
        apply({ type: 'disable' });
        keys.setMode(INSERT);
        delete document.documentElement.dataset.visualKind;
      }
    } else if ('vimVisualLines' in patch) {
      goalCol = null;
      goalX = null;
    } else if (patch.source || patch.lab) {
      if (visualState()) exitVisual({ collapse: false });
      clearPending();
    }

    paintIndicator();
    paintCaret();
  });

  editor.on('selection', paintCaret);
  editor.on('change', ({ label, record }) => {
    if (label === 'load') {
      goalCol = null;
      goalX = null;
    }

    // The text changed (a load, an undo or redo, a version stepped through): a count or an
    // operator typed before it was aimed at text that is no longer there. Vim's own edits
    // consume theirs before they make the change. A change that is not the writer's (the
    // panel marking a word) leaves them be.
    if (record !== false && hasPendingInput(modeState)) {
      clearPending();
      paintIndicator();
    }

    // The text changed under a selection (the panel made a group of it, an undo): what was
    // selected is no longer what the anchor and cursor say.
    if (visualState()) exitVisual({ collapse: false });
    paintCaret();
  });
  editor.root.addEventListener('mousedown', () => {
    if (visualState()) exitVisual({ collapse: false });
    clearPending();
    goalCol = null;
    goalX = null;
    paintIndicator();
  });
  editor.root.addEventListener('focus', paintCaret);
  editor.root.addEventListener('blur', () => {
    // The keyboard has gone elsewhere in the page (a row of the panel, Overflow). When it is
    // the window that lost it, the text is still the focus and the selection stays. While the
    // command palette is open, keep visual mode alive so commands act on the visual selection
    // and Escape restores it untouched.
    if (visualState() && document.activeElement !== editor.root && !ui.get('palette')) exitVisual({ collapse: false });
    clearPending();
    paintIndicator();
    paintCaret();
  });
  window.addEventListener('resize', () => {
    goalX = null;
    paintCaret();
  });

  // Honor saved `vim: true` on launch.
  if (ui.get('vim')) apply({ type: 'enable' });
  paintIndicator();
  paintCaret();

  return {
    enabled: () => Boolean(ui.get('vim')),
    mode: () => keys.mode,
    pending: pendingSequence,
    /** The visual selection as { anchor, cursor, linewise }, or null. */
    visual: () => {
      const visual = visualState();

      return visual ? { anchor: { ...visual.anchor }, cursor: { ...visual.cursor }, linewise: visual.linewise } : null;
    },
    /** The mode machine's state (doc/vim-mode.ts), a copy. */
    state: () => structuredClone(modeState),
    register: () => (register ? { text: register.text, linewise: register.linewise } : null),
  };
}
