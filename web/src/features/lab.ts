// The Lab (design spec 6.10). A popover over the LAB button offers a few passes the model
// can make over the piece: four trims, five kinds of mark, and a hunt for typos.
//
// The model never gets to rewrite. For a trim it is asked, of each sentence, what it could
// lose and how much the piece needs it; what the level calls for is then counted out here
// and faded where it stands. For a mark it points and says why; for typos it points and
// offers the correction. Whatever it sends back is only accepted where it is the writer's
// own text, cut or quoted (ai/parse.js, doc/trim.js), and nothing changes until the writer
// says so. Only the trims and the popover are in the author's clips; the rest is this
// replica's reading of what the popover promises (spec section 9, items 2 to 5).

import { TRIM_LEVELS, labRequest } from '../ai/prompts.ts';
import { parseLabResponse, arrivedSoFar, mergeTrimAnswers } from '../ai/parse.ts';
import { EMPTY as TRIM_EMPTY, transitionTrimCache } from '../doc/trim-cache.ts';
import { SCOPED_LAB_MIN_WORDS, offered, scopeStats, makeProposal, counts, ghostProposal, makeMarks, applyFixes, followMarks, positionAfterFix, passageForSelection, wordsIn } from '../doc/proposal.ts';
import { percentChange, chooseCuts } from '../doc/trim.ts';
import { normalizeBlocks } from '../doc/blocks.ts';
import { cloneGroups } from '../doc/model.ts';
import { blocksToHtml } from '../doc/format.ts';
import { chordOf } from '../keys/chord.ts';
import { GLOBAL } from '../keys/keymap.ts';
import { LAB_WALK, LAB_WALK_DEFAULTS, openLabMenu, moveLabRow, moveLabLevel, hoverLabRow, classifyLabMenuKey, formatKeyBadge } from '../keys/lab.ts';
import { createScanShader, sweepPlan, scanStrengthFrom, scanSpeedFrom, scanStyleFrom, revealDuration, revealDelay, SCAN_EDGE_MARGIN } from '../fx/scan-shader.ts';
import { assertNever } from '../types/assert.ts';
import { byId, closestTo, within } from './dom.ts';
import type { LabKind, TrimLevel } from '../ai/prompts.ts';
import type { MarksAnswer, RejectedBy, TrimAnswer } from '../ai/parse.ts';
import type { AIClient, AIRequestHandle } from '../ai/client.ts';
import type { Cut, Mark, OfferedParagraph, Passage, Proposal } from '../doc/proposal.ts';
import type { ScanRect, ScanSnapshot, SweepBox } from '../fx/scan-shader.ts';
import type { Overlays } from '../doc/overlays.ts';
import type { Commands } from '../commands.ts';
import type { Editor, EditorSelection } from '../editor/editor.ts';
import type { Native } from '../native.ts';
import type { UI } from '../state.ts';
import type { Block, Groups, Pos, Range } from '../types/doc.ts';
import type { TrimCacheEvent, TrimCacheState } from '../types/machines.ts';
import type { Cards } from './cards.ts';
import type { SourceView } from './sourceview.ts';
import type { Keys } from './shortcuts.ts';

export interface LabOptions {
  editor: Editor;
  ui: UI;
  ai: AIClient;
  commands: Commands;
  cards: Cards;
  source: SourceView | null;
  keys: Keys;
  native: Native | null;
  overlays?: Overlays | null;
  savedScanStrength?: string;
  savedScanSpeed?: string;
  savedScanStyle?: string;
}

/** What Vim tells the Lab of its visual selection (features/vim.ts). */
export interface LabVisualSelection {
  cursor?: () => Pos | null;
  range?: () => Range | null;
  exitVisual?: (options?: { collapse?: boolean }) => void;
}

/** The document with a trim's cuts ghosted, for the Markdown tab and Post to X. */
export interface LabTrimmed {
  html: string;
  groups: Groups;
  overflow: string;
}

/** The Lab handle. */
export interface Lab {
  open(): void;
  close(options?: CloseMenuOptions): void;
  dismiss(): void;
  /** The mode of the pass that is out, or null. */
  pass(): PassMode | null;
  scope(): Range | null;
  /** Forgets what the model has said about trimming this piece: the next trim asks afresh. */
  forget(): void;
  /** Whether what the model said about trimming this piece is kept. */
  read(): boolean;
  trimmed(): LabTrimmed | null;
  selecting(mode: LabVisualSelection | null): void;
  /** Syncs the visual-mode focus; whether the focused passage changed. */
  syncVisual(options?: { force?: boolean }): boolean;
}

interface CloseMenuOptions {
  restore?: boolean;
  keepCapture?: boolean;
}

type PassMode = 'reading' | 'proposal' | 'walking' | 'failed';

type Family = 'trim' | 'typos' | 'marks';

type LabPassage = Cut | Mark;

/**
 * The pass that is out. `kind` is 'trim', 'typos' or one of the marks; `mode` is 'reading'
 * while the model is asked, then 'proposal', 'walking' through it one passage at a time, or
 * 'failed'. The other fields belong to some kinds and modes only.
 */
interface Pass {
  kind: LabKind;
  name: string;
  mode: PassMode;
  scope: Range | null;
  level?: TrimLevel;
  scopeWords?: number | null;
  paragraphs?: OfferedParagraph[];
  request?: AIRequestHandle;
  proposal?: Proposal;
  /** The passages revived. */
  kept: Set<string>;
  /** The passages a walk chose to ghost. */
  ghosted: Set<string>;
  marks: Mark[];
  blocks?: Block[];
  step: number;
  order: string[];
  reason?: string;
  partial?: string | null;
  faded?: Cut[];
  arriving?: boolean;
  began?: number;
  heardAt: number;
  model?: string | null;
}

/** What a pass has to say when it is made; the rest starts empty. */
type PassStart = Omit<Pass, 'kept' | 'ghosted' | 'marks' | 'step' | 'order' | 'heardAt'> & Partial<Pick<Pass, 'kept' | 'ghosted' | 'marks'>>;

const newPass = (start: PassStart): Pass => ({ kept: new Set(), ghosted: new Set(), marks: [], step: 0, order: [], heardAt: 0, ...start });

/** The Lab's own record of a trim request, kept in the trim cache (doc/trim-cache.ts). */
interface TrimEntry {
  request: AIRequestHandle | null;
  settled: Promise<TrimAnswer | string> | null;
  /** What has come so far. */
  answer: string;
  /** Told each time more of the answer comes. */
  heard: (() => void) | null;
  stopped: boolean;
}

/** A trim request under way: the cache's entry for it, and the answer it settles to. */
interface TrimReading {
  entry: TrimEntry;
  settled: Promise<TrimAnswer | string>;
}

/** Why an AI request failed: a line to show, and whether it was called off or ran out of room. */
interface AIFailure {
  message: string;
  canceled: boolean;
  cutShort: boolean;
}

/** Reads a request's rejection: the client rejects with an Error (ai/client.ts) carrying `canceled` or `cutShort`. */
function failureOf(reason: Error | string): AIFailure {
  const error = reason instanceof Error ? reason : new Error(reason);

  return {
    message: error.message,
    canceled: 'canceled' in error && error.canceled === true,
    cutShort: 'cutShort' in error && error.cutShort === true,
  };
}

/** A snapshot of the page asked of the shell, and the view it was asked in. */
interface PendingCapture {
  seq: number;
  scrollTop: number;
  width: number;
  height: number;
  scheme: string;
  promise: Promise<ScanSnapshot | null>;
}

/** A button on the card: its label, what it does, and the key that does the same. */
type CardButton = [label: string, run: () => void, key: string];

/** The scope bar of the open menu: the selection it was opened on, and which scope is chosen. */
interface MenuScope {
  range: Range;
  words: number;
  eligible: boolean;
  selected: 'selection' | 'document';
}

/** Whichever field had the keyboard when the menu opened, and its caret or selection. */
type SavedFocus =
  | { kind: 'input'; element: HTMLInputElement | HTMLTextAreaElement; start: number | null; end: number | null; direction: 'forward' | 'backward' | 'none' | null }
  | { kind: 'editable'; element: HTMLElement; anchorNode: Node | null; anchorOffset: number; focusNode: Node | null; focusOffset: number }
  | { kind: 'editor'; selection: EditorSelection | null };

/** Whether an outcome is a line to show rather than an answer or proposal. */
const isLine = <T extends object>(value: string | T): value is string => String(value) === value;

const samePos = (a: Pos, b: Pos): boolean => a.block === b.block && a.offset === b.offset;

interface Idea {
  kind: Exclude<LabKind, 'trim'>;
  group: 'Proofread' | 'Mark';
  label: string;
  about: string;
}

const NATIVE_PASS = ['new', 'close', 'settings', 'minimize', 'quit'];
const WALK_COMMANDS = new Set(Object.keys(LAB_WALK_DEFAULTS));

const IDEAS: Idea[] = [
  { kind: 'typos', group: 'Proofread', label: 'Fix punctuation and typos', about: 'Catches misspellings, repeated words, and punctuation slips. Review each fix before applying.' },
  { kind: 'weak', group: 'Mark', label: 'Mark the weakest sentences', about: 'Flags low-value or repetitive sentences.' },
  { kind: 'long', group: 'Mark', label: 'Mark sentences that run long', about: 'Flags dense sentences where readers may lose the thread.' },
  { kind: 'convoluted', group: 'Mark', label: 'Mark convoluted sentences', about: 'Flags tangled phrasing that hides a simple point.' },
  { kind: 'tone', group: 'Mark', label: 'Mark words that don’t fit the tone', about: 'Flags words stiffer or more casual than the surrounding text.' },
  { kind: 'filler', group: 'Mark', label: 'Mark hedges and filler', about: 'Flags softeners and padding that add no meaning.' },
];

const TRIMS_ABOUT = 'Fades passages to cut roughly 10%, 20%, 30%, or 50%. Click faded text to revive, or Ghost all to apply.';
const GUIDE_NOTE = 'Never rewrites your prose. Marks and trims only; typo fixes ask first.';

// The line under a card's title, by kind of pass.
const HINTS: Record<Family, string> = {
  trim: 'Faded words will be ghosted. Click a passage to revive it.',
  typos: 'Hover a mark to see the fix. Click to keep the original.',
  marks: 'Hover a mark to see why. Click to dismiss.',
};
// What a card says when a pass comes back with nothing.

const NOTHING = {
  trim: 'Nothing to cut.',
  rewritten: 'Nothing could be cut without rewording.',
  typos: 'No typos or punctuation slips found.',
  marks: 'Nothing to mark.',
  empty: 'Add text before running The Lab.',
  unmatched: 'Response did not match the text. Try again.',
  typosRewritten: 'Response rewrote text instead of fixing typos. Try again.',
};

const WAIT_NOTE_MS = 5000; // while the model says nothing for this long, the card says what it waits for
const EDGE = 110; // how far inside the window a passage must be to be clear of the fading edge
const EASE_OUT = 'cubic-bezier(0.23, 1, 0.32, 1)';
const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
// The card of a trim proposal is wider than its words need: 601.5px in the clip for a name
// of eleven letters and 7px more for one of twelve. What sets that width is not in the clip.

const cardWidth = (name: string): number => 601.5 + 7 * (name.length - 11);
/** 'trim', 'typos' or 'marks': the three ways a pass behaves. */

const family = (kind: LabKind): Family => (kind === 'trim' || kind === 'typos' ? kind : 'marks');
/** What a card says when every item in a pass answer was rejected. */

function rejectedOutcome(kind: LabKind, { rejectedBy }: { rejectedBy?: RejectedBy }): string {
  if (!rejectedBy) return NOTHING.unmatched;

  if (rejectedBy.rewrite > 0 && rejectedBy.rewrite >= rejectedBy.unmatched) return NOTHING.typosRewritten;

  if (rejectedBy.unmatched > 0) return NOTHING.unmatched;

  return NOTHING[family(kind)];
}
/** Tells if a trim answer speaks of fewer than half of the sentences in the request. */

const thin = (said: TrimAnswer): boolean => said.items.length * 2 < said.sentences;
/** The line that the card shows for a thin answer. */

const thinLine = ({ items, sentences }: TrimAnswer): string => `The AI read ${items.length ? `only ${items.length} of the ${sentences}` : 'none of the'} sentences. Choose a level to ask again.`;

/** What the Lab reads of a block: its kind, its words, and which words are ghosted. */
function wordsOf(block: Block): string {
  let key: string = block.kind;
  let ghost: boolean | null = null;

  for (const piece of block.runs) {
    if (Boolean(piece.ghost) !== ghost) {
      ghost = Boolean(piece.ghost);
      key += ghost ? '\u0001' : '\u0002';
    }

    key += piece.text;
  }

  return key;
}
/** Tells if two versions of the document have the same words in the same places. */

const sameWords = (a: readonly Block[], b: readonly Block[]): boolean => a === b || (a.length === b.length && a.every((block, i) => block === b[i] || wordsOf(block) === wordsOf(b[i])));

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);

  if (className) node.className = className;

  if (text !== undefined) node.textContent = text;

  return node;
}

export function createLab({ editor, ui, ai, commands, cards, source, keys, native, overlays = null, savedScanStrength, savedScanSpeed, savedScanStyle }: LabOptions): Lab {
  const menu = byId('labmenu', HTMLElement);
  const card = byId('labcard', HTMLElement);
  const scan = byId('scan', HTMLElement);
  const tip = byId('labtip', HTMLElement);
  const button = byId('lab', HTMLElement);
  const scroller = byId('scroll', HTMLElement);
  const page = byId('page', HTMLElement);
  const scanShader = createScanShader(document.getElementById('scan-shader'), { scan, page, editorEl: editor.root });
  let scanSpeed = scanSpeedFrom(savedScanSpeed);

  const applyScanStrength = (raw: string | undefined) => {
    const level = scanStrengthFrom(raw);
    document.documentElement.dataset.scanStrength = level;
    scanShader.setStrength(level);
  };

  const applyScanStyle = (raw: string | undefined) => {
    const style = scanStyleFrom(raw);
    document.documentElement.dataset.scanStyle = style;
    scanShader.setStyle(style);
  };

  applyScanStrength(savedScanStrength);
  applyScanStyle(savedScanStyle);
  native?.on('settings.changed', (changed) => {
    if (changed?.scanStrength !== undefined) applyScanStrength(changed.scanStrength);

    if (changed?.scanStyle !== undefined) applyScanStyle(changed.scanStyle);

    if (changed?.theme !== undefined || changed?.translucent !== undefined || changed?.textSize !== undefined || changed?.textWidth !== undefined) {
      clearPrecapture({ clearNative: true });
      scanShader.clearSnapshot();
    }

    if (changed?.scanSpeed !== undefined) {
      scanSpeed = scanSpeedFrom(changed.scanSpeed);

      if (pass?.mode === 'reading' && sweep) startSweep();
    }
  });
  // The pass that is out, if one is (see Pass).
  let pass: Pass | null = null;
  let visualSelection: LabVisualSelection | null = null;
  let visualFocusId: string | null = null;
  let tipSource: 'hover' | 'visual' | null = null;
  let fixingId: string | null = null;

  // --- the popover ----------------------------------------------------------------------------

  const scopeBar = el('div', 'scope');
  scopeBar.setAttribute('role', 'group');
  scopeBar.setAttribute('aria-label', 'Lab scope');
  scopeBar.hidden = true;
  const scopeTabs = el('div', 'scope-tabs');
  const selectionBtn = el('button', 'scope-btn');
  selectionBtn.type = 'button';
  selectionBtn.dataset.scope = 'selection';
  const documentBtn = el('button', 'scope-btn', 'Whole piece');
  documentBtn.type = 'button';
  documentBtn.dataset.scope = 'document';
  scopeTabs.append(selectionBtn, documentBtn);
  const scopeNote = el('span', 'scope-note');
  scopeBar.append(scopeTabs, scopeNote);
  const scopeRule = el('hr', 'scope-rule');
  scopeRule.hidden = true;

  const guide = el('div', 'row guide');
  guide.append(el('span', 'label', 'The Lab guide…'), el('span', 'note', 'Overview'));

  const ideas = IDEAS.map(({ kind, label }) => {
    const row = el('div', 'row idea');
    row.append(el('span', 'label', label));
    row.dataset.kind = kind;

    return row;
  });

  const levelChoices: { id: string; label: string; percent?: number }[] = [{ id: 'original', label: 'Original' }, ...TRIM_LEVELS];

  const levelButtons = levelChoices.map(({ id, label, percent }) => {
    const level = el('button', 'level');
    level.type = 'button';
    level.dataset.level = id;
    level.append(el('span', 'name', label));

    if (percent) level.append(el('span', 'amount', `~${percent}%`));

    return level;
  });

  const levelRow = el('div', 'levels');
  levelRow.append(...levelButtons);
  const rows = [guide, ...ideas];

  for (const row of rows) row.setAttribute('role', 'menuitem');
  menu.tabIndex = -1;
  menu.append(scopeBar, scopeRule, guide, el('hr'), ...ideas, el('hr'), levelRow);

  let menuState = openLabMenu(0);
  let menuScope: MenuScope | null = null;
  let savedFocus: SavedFocus | null = null;
  let pendingOnEsc: KeyboardEvent | null = null;

  const computeMenuScope = (focus: SavedFocus | null): MenuScope | null => {
    if (focus?.kind !== 'editor') return null;
    const selection = focus.selection;

    if (selection && !selection.collapsed) {
      const stats = scopeStats(editor.blocks, selection);

      if (stats.range) {
        return {
          range: stats.range,
          words: stats.words,
          eligible: stats.eligible,
          selected: stats.eligible ? 'selection' : 'document',
        };
      }
    }

    if (pass?.scope && pass.mode !== 'failed') {
      const stats = scopeStats(editor.blocks, pass.scope);

      if (stats.range && stats.eligible) {
        return { range: stats.range, words: stats.words, eligible: true, selected: 'selection' };
      }
    }

    return null;
  };

  const paintScope = () => {
    const visible = Boolean(menuScope);
    scopeBar.hidden = !visible;
    scopeRule.hidden = !visible;

    if (!menuScope) return;
    const { words, eligible, selected } = menuScope;
    selectionBtn.disabled = !eligible;
    selectionBtn.setAttribute('aria-disabled', eligible ? 'false' : 'true');
    selectionBtn.textContent = eligible ? `Selection · ${words} words` : `Selection · ${words}/${SCOPED_LAB_MIN_WORDS} words`;
    selectionBtn.classList.toggle('is-active', eligible && selected === 'selection');
    selectionBtn.setAttribute('aria-pressed', eligible && selected === 'selection' ? 'true' : 'false');
    documentBtn.classList.toggle('is-active', !eligible || selected === 'document');
    documentBtn.setAttribute('aria-pressed', !eligible || selected === 'document' ? 'true' : 'false');
    scopeNote.textContent = eligible ? '← → switch' : `Selection needs ${SCOPED_LAB_MIN_WORDS}+ words`;
  };

  const setMenuScope = (target: string | undefined) => {
    if (!menuScope?.eligible) return;

    if (target !== 'selection' && target !== 'document') return;
    menuScope.selected = target;
    paintScope();
  };

  const chosenScope = () => (menuScope?.eligible && menuScope.selected === 'selection' ? menuScope.range : null);

  const pendingIndex = () => {
    const id = pass?.kind === 'trim' && pass.mode !== 'failed' ? (pass.level?.id ?? 'original') : 'original';
    const index = levelButtons.findIndex((level) => level.dataset.level === id);

    return index >= 0 ? index : 0;
  };

  const paintMenu = () => {
    rows.forEach((row, index) => row.classList.toggle('is-current', menuState.zone === 'row' && index === menuState.index));
    levelButtons.forEach((level, index) => level.classList.toggle('is-current', menuState.zone === 'level' && index === menuState.index));
  };

  /** Outlines the level a trim is out for, or Original when none is. */
  const markPending = () => {
    const id = pass?.kind === 'trim' && pass.mode !== 'failed' ? (pass.level?.id ?? 'original') : 'original';

    for (const level of levelButtons) level.classList.toggle('is-pending', level.dataset.level === id);
  };

  /** Remembers whichever field has the keyboard, and its exact caret or selection. */
  const captureFocus = (): SavedFocus => {
    const active = document.activeElement;

    if (active instanceof HTMLTextAreaElement || active instanceof HTMLInputElement) {
      return {
        kind: 'input',
        element: active,
        start: active.selectionStart,
        end: active.selectionEnd,
        direction: active.selectionDirection,
      };
    }

    if (active instanceof HTMLElement && active !== editor.root && active.isContentEditable) {
      const sel = getSelection();
      const inside = sel && sel.rangeCount > 0 && active.contains(sel.anchorNode) && active.contains(sel.focusNode);

      return {
        kind: 'editable',
        element: active,
        anchorNode: inside ? sel.anchorNode : null,
        anchorOffset: inside ? sel.anchorOffset : 0,
        focusNode: inside ? sel.focusNode : null,
        focusOffset: inside ? sel.focusOffset : 0,
      };
    }

    return { kind: 'editor', selection: editor.selection() };
  };

  /** Puts focus and caret/selection back in the field that had them before the menu opened. */
  const restoreCaret = () => {
    if (savedFocus?.kind === 'input') {
      const { element, start, end, direction } = savedFocus;

      if (element.isConnected && getComputedStyle(element).visibility !== 'hidden') {
        element.focus({ preventScroll: true });

        if (start !== null && end !== null && 'setSelectionRange' in element) {
          element.setSelectionRange(start, end, direction ?? 'none');
        }

        return;
      }
    } else if (savedFocus?.kind === 'editable') {
      const { element, anchorNode, anchorOffset, focusNode, focusOffset } = savedFocus;

      if (element.isConnected && getComputedStyle(element).visibility !== 'hidden') {
        element.focus({ preventScroll: true });

        if (anchorNode?.isConnected && focusNode?.isConnected && element.contains(anchorNode) && element.contains(focusNode)) {
          getSelection()?.setBaseAndExtent(anchorNode, anchorOffset, focusNode, focusOffset);
        }

        return;
      }
    }

    editor.focus();
    const selection = savedFocus?.kind === 'editor' ? savedFocus.selection : null;

    if (!selection) return;
    const now = editor.selection();

    if (now && samePos(now.start, selection.start) && samePos(now.end, selection.end) && Boolean(now.backward) === Boolean(selection.backward)) return;

    if (selection.backward) editor.select(selection.end, selection.start);
    else editor.select(selection.start, selection.end);
  };

  function openMenu() {
    if (ui.get('lab')) return;
    // The palette, a card or the source view closes first (C2).
    overlays?.opening({ kind: 'labMenu' });

    if (!overlays && cards.showing()) cards.close();

    if (!overlays && ui.get('source')) source?.close();
    savedFocus = captureFocus();
    menuScope = computeMenuScope(savedFocus);
    menuState = openLabMenu(pendingIndex());
    paintScope();
    paintMenu();
    markPending();
    precaptureForMenu();
    menu.classList.add('is-open');
    ui.set({ lab: true, read: false });
    menu.focus({ preventScroll: true });
  }

  function closeMenu({ restore = false, keepCapture = false }: CloseMenuOptions = {}) {
    if (!ui.get('lab')) return;
    ui.set({ lab: false });
    overlays?.closed('labMenu');
    menu.classList.remove('is-open');

    if (!keepCapture) clearPrecapture({ clearNative: true });

    if (restore) restoreCaret();
    savedFocus = null;
    menuScope = null;
  }

  overlays?.register('labMenu', () => closeMenu({ restore: true }));

  function runMenuChoice() {
    const { zone, index } = menuState;
    const scope = chosenScope();
    closeMenu({ restore: true, keepCapture: true });

    if (zone === 'level') {
      const level = levelButtons[index];

      if (level) trim(TRIM_LEVELS.find((entry) => entry.id === level.dataset.level), scope);
      else clearPrecapture({ clearNative: true });

      return;
    }

    const row = rows[index];

    if (!row) {
      clearPrecapture({ clearNative: true });

      return;
    }

    if (row === guide) {
      clearPrecapture({ clearNative: true });
      cards.open('lab-guide');
    } else mark(IDEAS.find((idea) => idea.kind === row.dataset.kind), scope);
  }

  cards.define('lab-guide', ({ header }) => {
    const entry = (label: string, about: string) => {
      const made = el('div', 'entry');
      made.append(el('span', 'label', label), el('span', 'about', about));

      return made;
    };

    const section = (title: string, items: readonly { label: string; about: string }[]) => {
      const wrap = el('section', 'card-section');
      wrap.append(el('h3', 'card-section-title', title));
      const group = el('div', 'card-group');
      group.append(...items.map(({ label, about }) => entry(label, about)));
      wrap.append(group);

      return wrap;
    };

    const proofread = IDEAS.filter((idea) => idea.group === 'Proofread');
    const marks = IDEAS.filter((idea) => idea.group === 'Mark');
    const trims = `${TRIM_LEVELS[0].label} to ${TRIM_LEVELS[TRIM_LEVELS.length - 1].label}`;
    const body = el('div', 'card-body');
    body.append(
      section('Proofread', proofread),
      section('Mark', marks),
      section('Trim', [{ label: trims, about: TRIMS_ABOUT }]),
    );
    const callout = el('div', 'card-callout');
    callout.innerHTML =
      '<svg class="card-callout-icon" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 1.5L13.2 3.6V7.7C13.2 10.9 10.9 13.4 8 14.5C5.1 13.4 2.8 10.9 2.8 7.7V3.6L8 1.5Z" /><path d="M5.7 8.1L7.3 9.7L10.5 6.4" /></svg>';
    callout.append(el('p', 'note', GUIDE_NOTE));
    body.append(callout);

    return [header('The Lab'), body];
  });

  button.addEventListener('mousedown', (event) => event.preventDefault()); // keep editor selection when opening from button
  button.addEventListener('click', () => (ui.get('lab') ? closeMenu({ restore: true }) : openMenu()));
  menu.addEventListener('mousedown', (event) => event.preventDefault()); // the caret stays where it is
  menu.addEventListener('mouseover', (event) => {
    const row = closestTo(event.target, '.row');

    if (row instanceof HTMLDivElement) {
      menuState = hoverLabRow(menuState, rows.indexOf(row));
      paintMenu(); // and it stays lit when the pointer moves on to the levels
    }

    const hovered = closestTo(event.target, '.level');

    for (const level of levelButtons) level.classList.toggle('is-hovered', level === hovered);
  });
  menu.addEventListener('mouseleave', () => {
    for (const level of levelButtons) level.classList.remove('is-hovered');
  });
  menu.addEventListener('click', (event) => {
    const scopeButton = closestTo(event.target, '.scope-btn');

    if (scopeButton instanceof HTMLButtonElement) {
      if (!scopeButton.disabled) setMenuScope(scopeButton.dataset.scope);

      return;
    }

    const level = closestTo(event.target, '.level');
    const row = closestTo(event.target, '.row');

    if (!level && !row) return;
    const scope = chosenScope();
    closeMenu({ restore: true, keepCapture: row !== guide });

    if (level) trim(TRIM_LEVELS.find((entry) => entry.id === level.dataset.level), scope);
    else if (row === guide) cards.open('lab-guide');
    else if (row) mark(IDEAS.find((idea) => idea.kind === row.dataset.kind), scope);
  });
  document.addEventListener(
    'mousedown',
    (event) => {
      const target = event.target instanceof Node ? event.target : null;

      if (ui.get('lab') && !menu.contains(target) && !button.contains(target)) closeMenu();
    },
    true,
  );

  const hasModal = () => ui.get('lab') || ui.get('source') || ui.get('palette') || Boolean(cards.showing());

  const inOtherField = (target: EventTarget | null) => {
    const field = closestTo(target, 'textarea, input, [contenteditable]');

    return Boolean(field) && field !== editor.root;
  };

  const stop = (event: Event) => {
    event.preventDefault();
    event.stopImmediatePropagation();
  };

  window.addEventListener(
    'keydown',
    (event) => {
      if (ui.get('lab')) {
        if (event.isComposing) {
          stop(event);

          return;
        }

        const chord = chordOf(event);
        const passKeys = [...NATIVE_PASS.flatMap((name) => keys.keymap.keysFor(name, GLOBAL)), ...keys.keymap.keysFor('palette', GLOBAL), 'Cmd+H', 'Cmd+Alt+H'];

        const action = classifyLabMenuKey(chord, {
          labKeys: keys.keymap.keysFor('lab', GLOBAL),
          passKeys,
          canToggleScope: Boolean(menuScope?.eligible),
        });

        if (action.action === 'pass') return;
        stop(event);

        if (action.action === 'close') closeMenu({ restore: true });
        else if (action.action === 'row') {
          menuState = moveLabRow(menuState, action.delta, rows.length);
          paintMenu();
        } else if (action.action === 'level') {
          menuState = moveLabLevel(menuState, action.delta, levelButtons.length);
          paintMenu();
        } else if (action.action === 'scope') {
          setMenuScope(action.scope);
        } else if (action.action === 'run') {
          runMenuChoice();
        }

        return;
      }

      if (event.isComposing) return;

      if (pass?.mode === 'walking' && !ui.get('palette')) {
        if (event.key === 'Escape') {
          summarize();
          stop(event);

          return;
        }

        if (!ui.get('panel') && !hasModal() && !inOtherField(event.target)) {
          const chord = chordOf(event);
          const command = chord ? keys.keymap.commandFor(LAB_WALK, chord) : null;

          if (command && WALK_COMMANDS.has(command) && commands.can(command)) {
            stop(event);
            commands.run(command);
          }
        }

        return;
      }

      if (pass?.mode === 'proposal' && !ui.get('panel') && !hasModal() && !inOtherField(event.target)) {
        const chord = chordOf(event);

        if (chord === 'Return' || chord === 'Shift+Return') {
          const focused = visualPassage();

          if (focused) {
            const sort = family(pass.kind);

            if (chord === 'Return') {
              stop(event);
              actOnVisual('primary');

              return;
            }

            if (chord === 'Shift+Return' && sort === 'typos') {
              stop(event);
              actOnVisual('secondary');

              return;
            }
          }
        }
      }

      // Remember a pending keymap sequence (e.g. Vim's `g`) before keys.listen() clears it on
      // Escape, so the bubble listener below does not also dismiss the pass card on the same press.
      if (pass && event.key === 'Escape' && keys.keymap.pending) pendingOnEsc = event;
    },
    true,
  );

  // Bubble phase for dismissing a non-walking pass card with Escape: runs after top overlays,
  // after Vim (so Escape leaves insert/visual mode or cancels a pending key first), and after
  // the alternatives panel (which registered its bubble listener earlier).
  window.addEventListener('keydown', (event) => {
    if (event.defaultPrevented || event.isComposing || event.key !== 'Escape') return;

    if (pendingOnEsc === event) {
      pendingOnEsc = null;

      return;
    }

    pendingOnEsc = null;

    if (!pass || pass.mode === 'walking' || ui.get('panel') || hasModal()) return;
    event.preventDefault();
    dismiss();
  });

  // --- the card -------------------------------------------------------------------------------

  const name = within(card, '.name', HTMLElement);
  const scopeWrap = within(card, '.scope-wrap', HTMLElement);
  const scopeBadge = within(card, '.scope', HTMLElement);
  const state = within(card, '.state', HTMLElement);
  const hint = within(card, '.hint', HTMLElement);
  const actions = within(card, '.actions', HTMLElement);

  /** What the typo pass would do with a mark, as a line: Teh → The · Misspelled. */
  const fixLine = (found: Mark) => `${textUnder(found.id)} → ${found.replace}${found.reason ? ` · ${found.reason}` : ''}`;

  /** Shows the card for the pass as it stands, or puts it away. */
  function report() {
    card.classList.toggle('is-open', Boolean(pass));
    markPending();

    if (!pass) return;
    const { kind, mode } = pass;
    const sort = family(kind);
    const walking = mode === 'walking';
    const focused = mode === 'proposal' && visualFocusId ? (passages().find((passage) => passage.id === visualFocusId) ?? null) : null;
    const focusedMark = focused && 'reason' in focused ? focused : null;
    name.textContent = pass.name;
    const scoped = Boolean(pass.scope);
    scopeWrap.hidden = !scoped;
    scopeBadge.textContent = scoped ? 'Selection' : '';
    card.style.width =
      sort === 'trim' && (mode === 'proposal' || walking)
        ? `${cardWidth(pass.name)}px`
        : sort === 'typos' && focused
          ? '560px'
          : '';
    hint.textContent = HINTS[sort];
    state.textContent = '';
    const badge = (command: string, mode: string = GLOBAL) => formatKeyBadge(keys.keymap.keysFor(command, mode)[0] ?? '');
    const escBadge = formatKeyBadge('Escape');
    const returnBadge = formatKeyBadge('Return');
    const shiftReturnBadge = formatKeyBadge('Shift+Return');
    const applyBadge = badge('lab.apply');
    const walkBadge = badge('lab.walk');
    let buttons: CardButton[] = [['Done', dismiss, escBadge]];

    if (mode === 'reading') {
      state.textContent = 'Reading…';
      const note = waitingNote();

      if (note) hint.textContent = note;

      // "Walk through" joins the others with the first cuts, as in the clip; none of them
      // does anything until the whole answer is in. A trim card says "Ghost all" and "Cancel"
      // where the clip says "Make the cuts" and "Done" (the owner's choice, spec section 9).
      if (sort === 'trim') buttons = pass.arriving ? [['Ghost all', makeCuts, applyBadge], ['Walk through', walk, walkBadge], ['Cancel', dismiss, escBadge]] : [['Ghost all', makeCuts, applyBadge], ['Cancel', dismiss, escBadge]];
    } else if (mode === 'failed') {
      hint.textContent = pass.reason ?? '';
    } else if (sort === 'trim' && pass.proposal) {
      if (focused) {
        hint.textContent = pass.kept.has(focused.id) ? 'Revived · Enter marks it to ghost again' : 'Marked to ghost · Enter revives it';
      } else if (pass.partial) {
        hint.textContent = pass.partial;
      }

      const { before, after } = counts(editor.blocks, pass.proposal, pass.kept, { scopeWords: pass.scopeWords ?? null });
      state.textContent = walking ? `${pass.step + 1} of ${pass.proposal.cuts.length}` : `${before} → ${after} words · ${String(percentChange(before, after)).replace('-', '−')}%`;
      buttons = walking
        ? [
            ['Ghost', () => choose('ghost'), badge('lab.ghost', LAB_WALK)],
            ['Revive', () => choose('revive'), badge('lab.revive', LAB_WALK)],
            ['Next', () => choose('next'), badge('lab.next', LAB_WALK)],
            ['Cancel', dismiss, badge('lab.cancel', LAB_WALK)],
          ]
        : [
            ...(focused ? [[pass.kept.has(focused.id) ? 'Cut again' : 'Revive', () => actOnVisual('primary'), returnBadge] satisfies CardButton] : []),
            ['Ghost all', makeCuts, applyBadge],
            ['Walk through', walk, walkBadge],
            ['Cancel', dismiss, escBadge],
          ];
    } else if (sort === 'typos') {
      state.textContent = walking ? `${pass.order.indexOf(pass.marks[pass.step].id) + 1} of ${pass.order.length}` : `${pass.marks.length} found`;

      if (walking) hint.textContent = fixLine(pass.marks[pass.step]);
      else if (focusedMark) hint.textContent = fixLine(focusedMark);
      buttons = walking
        ? [
            ['Fix', () => decide(false), badge('lab.fix', LAB_WALK)],
            ['Keep', () => decide(true), badge('lab.keep', LAB_WALK)],
            ['Stop', summarize, escBadge],
          ]
        : [
            ...(focused
              ? ([
                  ['Fix', () => actOnVisual('primary'), returnBadge],
                  ['Keep', () => actOnVisual('secondary'), shiftReturnBadge],
                ] satisfies CardButton[])
              : []),
            ['Fix all', fixAll, applyBadge],
            ['Walk through', walk, walkBadge],
            ['Done', dismiss, escBadge],
          ];
    } else if (sort === 'marks') {
      state.textContent = `${pass.marks.length} marked`;

      if (focused) {
        if (focusedMark?.reason) hint.textContent = focusedMark.reason;
        buttons = [['Dismiss', () => actOnVisual('primary'), returnBadge], ['Done', dismiss, escBadge]];
      }
    }

    actions.replaceChildren(
      ...buttons.map(([label, run, key]) => {
        const made = el('button');
        made.type = 'button';
        made.append(el('span', 'label', label));

        if (key) made.append(el('span', 'key', key));
        made.addEventListener('click', () => run());

        return made;
      }),
    );
  }

  // --- a slow answer ---------------------------------------------------------------------------

  // A model can be slow to say anything: LunaRoute's took a minute now and then. While it says
  // nothing for five seconds, the card says what it waits for, and for how long.
  let ticker: ReturnType<typeof setInterval> | 0 = 0;

  /** Starts timing the pass that is reading, and asks the shell which model it waits for. */
  function timeReading() {
    const mine = pass;

    if (!mine) return;

    mine.began = performance.now();
    mine.heardAt = mine.began;
    ai.model?.().then((model) => {
      mine.model = model;
    });
    clearInterval(ticker);
    ticker = setInterval(() => {
      if (pass?.mode !== 'reading') {
        clearInterval(ticker);
        ticker = 0;

        return;
      }

      hint.textContent = waitingNote() ?? HINTS[family(pass.kind)];
    }, 1000);
  }

  /** What the card says while the model has said nothing for a while, or null. */
  function waitingNote() {
    if (pass?.mode !== 'reading' || pass.began === undefined) return null;
    const now = performance.now();

    if (now - pass.heardAt < WAIT_NOTE_MS) return null;

    return `Waiting for ${pass.model ?? 'the AI'}… ${Math.round((now - pass.began) / 1000)} s`;
  }

  card.addEventListener('mousedown', (event) => event.preventDefault());
  card.addEventListener('mouseover', (event) => {
    const hovered = closestTo(event.target, 'button');

    for (const made of actions.children) made.classList.toggle('is-hovered', made === hovered);
  });
  card.addEventListener('mouseleave', () => {
    for (const made of actions.children) made.classList.remove('is-hovered');
  });

  // --- the line that reads --------------------------------------------------------------------

  let sweep: Animation | null = null;
  let revealAnim: Animation | null = null;
  let revealTimers: ReturnType<typeof setTimeout>[] = [];
  let scanCaptureSeq = 0;
  let precaptured: PendingCapture | null = null;
  let dropSnapCleanup: (() => void) | null = null;

  const canUseSnapshot = () => Boolean(native?.inApp) && !reducedMotion();

  function captureRectFor(bounds: SweepBox | null = null): ScanRect | null {
    const pageRect = page.getBoundingClientRect();
    const x = Math.max(0, Math.floor(pageRect.left - SCAN_EDGE_MARGIN));
    const right = Math.min(window.innerWidth, Math.ceil(pageRect.right + SCAN_EDGE_MARGIN));
    const y = bounds ? Math.max(0, Math.floor(bounds.top - 60)) : 0;
    const bottom = bounds ? Math.min(window.innerHeight, Math.ceil(bounds.bottom + 60)) : window.innerHeight;
    const w = right - x;
    const h = bottom - y;

    return w >= 2 && h >= 2 ? { x, y, w, h } : null;
  }

  function requestSnapshot(rect: ScanRect | null, { afterUpdates = false } = {}): PendingCapture | null {
    if (!native || !canUseSnapshot() || !rect) return null;
    const seq = ++scanCaptureSeq;

    const meta = {
      seq,
      scrollTop: scroller.scrollTop,
      width: window.innerWidth,
      height: window.innerHeight,
      scheme: document.documentElement.style.colorScheme,
    };

    const promise = native
      .call('scan.capture', { ...rect, afterUpdates })
      .then(async (info): Promise<ScanSnapshot | null> => {
        if (!info?.url || !info.width || !info.height || seq !== scanCaptureSeq) return null;
        const response = await fetch(info.url, { cache: 'no-store' });

        if (!response.ok || seq !== scanCaptureSeq) return null;
        const bytes = new Uint8Array(await response.arrayBuffer());

        if (bytes.byteLength !== info.width * info.height * 4 || seq !== scanCaptureSeq) return null;

        return {
          bytes,
          width: info.width,
          height: info.height,
          rect: { x: info.x, y: info.y, w: info.w, h: info.h },
        };
      })
      .catch(() => null);

    return { ...meta, promise };
  }

  function clearPrecapture({ clearNative = false } = {}) {
    if (!precaptured) return;
    scanCaptureSeq += 1;
    precaptured = null;

    if (clearNative && native?.inApp) native.call('scan.clear').catch(() => {});
  }

  /** Pre-captures the clean editor column before `#labmenu` paints so Lab scans start with 0ms GPU shader delay. */
  function precaptureForMenu() {
    clearPrecapture();

    if (!canUseSnapshot() || pass) return;
    const sel = editor.selection();

    if (keys.mode === 'visual' || (sel && !sel.collapsed)) return;
    precaptured = requestSnapshot(captureRectFor(null), { afterUpdates: false });
  }

  function detachSnapshotWatch() {
    dropSnapCleanup?.();
    dropSnapCleanup = null;
  }

  function watchSnapshotInvalidation() {
    detachSnapshotWatch();

    const drop = () => {
      scanCaptureSeq += 1;
      scanShader.clearSnapshot();
      detachSnapshotWatch();

      if (native?.inApp) native.call('scan.clear').catch(() => {});
    };

    scroller.addEventListener('scroll', drop, { passive: true, once: true });
    window.addEventListener('resize', drop, { passive: true, once: true });
    dropSnapCleanup = () => {
      scroller.removeEventListener('scroll', drop);
      window.removeEventListener('resize', drop);
    };
  }

  /** Vertical bounds to sweep continuously over: first to last block (including empty paragraphs), or the scoped passage. */
  function sweepBoxes(): SweepBox[] {
    if (!pass?.scope) {
      const nonEmpty = editor.blocks.flatMap((block, index) => {
        const element = block.runs.length ? editor.blockElement(index) : null;

        return element ? [element.getBoundingClientRect()] : [];
      });

      const first = nonEmpty[0];
      const last = nonEmpty[nonEmpty.length - 1];

      if (!first || !last) return [];

      return [{ top: first.top, bottom: last.bottom }];
    }

    const rects: DOMRect[] = [];

    for (const paragraph of pass.paragraphs ?? []) {
      if (!paragraph.map.length) continue;
      const start = paragraph.map[0];
      const end = paragraph.map[paragraph.map.length - 1] + 1;
      const range = editor.rangeFor(paragraph.block, start, end);
      const found = [...range.getClientRects()].filter((rect) => rect.height > 0 && rect.width > 0);

      if (found.length > 0) rects.push(...found);
      else {
        const rect = range.getBoundingClientRect();

        if (rect.height > 0) rects.push(rect);
      }
    }

    if (rects.length === 0) return [];

    return [{ top: Math.min(...rects.map((rect) => rect.top)), bottom: Math.max(...rects.map((rect) => rect.bottom)) }];
  }

  /** Sends the line continuously down the text, top to bottom, and round again. */
  function startSweep() {
    const savedCapture = precaptured;
    precaptured = null;
    const wasScanning = scan.classList.contains('is-on');
    stopSweep({ keepCaptureSeq: Boolean(savedCapture) });
    // Clear any active text selection so the highlight doesn't fight the scan beam.
    // Vim's visual mode ends through Vim, which drops its selection with the mode (C1).
    const hadVisual = keys.mode === 'visual';

    if (hadVisual) visualSelection?.exitVisual?.({ collapse: false });
    const sel = editor.selection();
    const hadSelection = hadVisual || Boolean(sel && !sel.collapsed);

    if (sel && !sel.collapsed) editor.select(sel.end);

    if (reducedMotion()) {
      if (savedCapture && native?.inApp) native.call('scan.clear').catch(() => {});

      return;
    }

    const boxes = sweepBoxes();
    const origin = page.getBoundingClientRect().top;
    const plan = sweepPlan(boxes, origin, scanSpeed);

    if (!plan) {
      if (savedCapture && native?.inApp) native.call('scan.clear').catch(() => {});

      return;
    }

    let capture = null;
    let deferredRect = null;
    let hideDuringCapture = false;

    const isFresh =
      savedCapture &&
      savedCapture.seq === scanCaptureSeq &&
      savedCapture.scrollTop === scroller.scrollTop &&
      savedCapture.width === window.innerWidth &&
      savedCapture.height === window.innerHeight &&
      savedCapture.scheme === document.documentElement.style.colorScheme;

    if (isFresh && !hadSelection) {
      capture = savedCapture;
    } else if (canUseSnapshot()) {
      const menuRect = menu.getBoundingClientRect();
      const menuStyle = getComputedStyle(menu);
      const menuVisible = menuStyle.visibility === 'visible' && menuStyle.opacity !== '0';
      const targetRect = captureRectFor(pass?.scope ? boxes[0] : null);

      if (targetRect && menuVisible && targetRect.y + targetRect.h > menuRect.top) {
        targetRect.h = Math.max(0, Math.floor(menuRect.top) - targetRect.y);
      }

      if (targetRect && targetRect.h >= 24) {
        hideDuringCapture = hadSelection || wasScanning;

        if (hideDuringCapture) deferredRect = targetRect;
        else capture = requestSnapshot(targetRect, { afterUpdates: false });
      }
    }

    scan.classList.add('is-on');

    if (hideDuringCapture) scan.classList.add('is-capturing');
    scanShader.start();

    if (hideDuringCapture) scanShader.setCapturing(true);
    sweep = scan.animate(plan.frames, { duration: plan.duration, iterations: Infinity, direction: 'alternate' });

    const attachCapture = (pending: PendingCapture, immediate: boolean) => {
      const mySweep = sweep;
      const mySeq = pending.seq;
      watchSnapshotInvalidation();
      pending.promise.then((snapshot) => {
        if (hideDuringCapture) {
          scan.classList.remove('is-capturing');
          scanShader.setCapturing(false);
        }

        if (!snapshot || sweep !== mySweep || mySeq !== scanCaptureSeq) return;
        scanShader.setSnapshot(snapshot, { immediate });
      });
    };

    if (capture) {
      attachCapture(capture, Boolean(isFresh));
    } else if (deferredRect) {
      const mySweep = sweep;
      const rect = deferredRect;
      // Let WebKit commit the cleared selection and hidden #scan on one frame before snapshotting.
      requestAnimationFrame(() => {
        if (sweep !== mySweep) return;
        const pending = requestSnapshot(rect, { afterUpdates: true });

        if (pending) attachCapture(pending, true);
        else {
          scan.classList.remove('is-capturing');
          scanShader.setCapturing(false);
        }
      });
    }
  }

  function stopReveal() {
    for (const id of revealTimers) clearTimeout(id);
    revealTimers = [];

    if (revealAnim) {
      const active = revealAnim;
      revealAnim = null;
      active.onfinish = null;
      active.cancel();
    }

    for (const span of editor.root.querySelectorAll('[data-mark].is-revealing, [data-trim].is-revealing')) {
      span.classList.remove('is-revealing');
    }
  }

  /**
   * Sends a single brisk top-to-bottom reveal beam across the swept text, revealing each
   * mark's underline (plus a brief wash) or fading each trim cut right as the beam crosses it.
   */
  function startReveal(kind: LabKind, items: readonly Passage[]) {
    stopSweep();

    if (reducedMotion() || !items?.length) return;
    const [box] = sweepBoxes();

    if (!box) return;
    const duration = revealDuration(box.bottom - box.top);
    const travelMs = Math.round(duration * 0.86);
    const origin = page.getBoundingClientRect().top;
    const isTrim = kind === 'trim';

    for (const passage of items) {
      for (const span of spansOf(passage.id)) {
        span.classList.add('is-revealing');
        const spanTop = (span.getClientRects()[0] ?? span.getBoundingClientRect()).top;
        const delay = revealDelay(spanTop, box.top, box.bottom, travelMs);

        const timer = setTimeout(() => {
          span.classList.remove('is-revealing');

          if (!isTrim && span.isConnected) {
            span.animate(
              [{ backgroundColor: 'var(--lab-wash)' }, { backgroundColor: 'transparent' }],
              { duration: 300, easing: EASE_OUT },
            );
          }
        }, delay);

        revealTimers.push(timer);
      }
    }

    scan.classList.add('is-on');
    scanShader.start();

    const anim = scan.animate(
      [
        { transform: `translateY(${box.top - origin}px)`, opacity: 1 },
        { transform: `translateY(${box.bottom - origin}px)`, opacity: 1, offset: 0.86 },
        { transform: `translateY(${box.bottom - origin}px)`, opacity: 0 },
      ],
      { duration, easing: 'linear', fill: 'forwards' },
    );

    revealAnim = anim;
    anim.onfinish = () => {
      if (revealAnim === anim) stopSweep();
    };
  }

  function stopSweep({ keepCaptureSeq = false } = {}) {
    stopReveal();

    if (!keepCaptureSeq) {
      scanCaptureSeq += 1;
      precaptured = null;

      if (native?.inApp) native.call('scan.clear').catch(() => {});
    }

    detachSnapshotWatch();
    sweep?.cancel();
    sweep = null;
    scanShader.stop();
    scan.classList.remove('is-on', 'is-capturing');
  }

  // --- what a pass puts in the text -----------------------------------------------------------

  // Faded passages are spans with data-trim, marks are spans with data-mark. Neither is
  // part of the document: the editor reads straight through them (editor/dom.js). Putting
  // them in or taking them out moves the text the caret is in, so the caret is put back.

  /** Does `fn` to the page and puts the selection back where it was in the text. */
  function keepingSelection(fn: () => void) {
    const was = editor.selection();
    fn();

    if (!was) return;

    const now = editor.selection();

    if (now && samePos(now.start, was.start) && samePos(now.end, was.end)) return;

    if (was.backward) editor.select(was.end, was.start);
    else editor.select(was.start, was.end);
  }

  /** Wraps a stretch of a paragraph's text in spans carrying `attr` = `id`. */
  function wrap(paragraph: HTMLElement, start: number, end: number, attr: 'trim' | 'mark', id: string) {
    const walker = document.createTreeWalker(paragraph, NodeFilter.SHOW_TEXT);
    const nodes: Text[] = [];

    for (let node = walker.nextNode(); node; node = walker.nextNode()) if (node instanceof Text) nodes.push(node);
    let at = 0;

    for (const node of nodes) {
      const length = node.data.length;
      const from = Math.max(start, at) - at;
      const to = Math.min(end, at + length) - at;

      if (from < to) {
        if (to < length) node.splitText(to);
        const piece = from > 0 ? node.splitText(from) : node;
        const span = el('span');
        span.dataset[attr] = id;
        piece.replaceWith(span);
        span.append(piece);
      }

      at += length;
    }
  }

  /** Puts the given passages (cuts or marks) into the text. */
  function show(passages: readonly Passage[], attr: 'trim' | 'mark') {
    keepingSelection(() => {
      for (const passage of passages) {
        const paragraph = editor.blockElement(passage.block);

        if (!paragraph) continue;

        for (const range of passage.ranges) wrap(paragraph, range.start, range.end, attr, passage.id);
      }
    });
  }

  /** Takes the Lab's spans out again, all of them or those of one passage. */
  function unwrap(id: string | null = null) {
    const spans = [...editor.root.querySelectorAll<HTMLElement>('[data-trim], [data-mark]')].filter((span) => id === null || span.dataset.mark === id);

    if (spans.length === 0) return;
    keepingSelection(() => {
      const touched = new Set<HTMLParagraphElement | null>();

      for (const span of spans) {
        touched.add(span.closest('p'));
        span.replaceWith(...span.childNodes);
      }

      for (const paragraph of touched) paragraph?.normalize();
    });
  }

  const spansOf = (id: string) => [...editor.root.querySelectorAll<HTMLElement>(`[data-trim="${id}"], [data-mark="${id}"]`)];
  const textUnder = (id: string) => spansOf(id).map((span) => span.textContent).join('');
  /** The passages a walk goes through: a trim's cuts, or the marks. */
  const passages = (): LabPassage[] => pass?.proposal?.cuts ?? pass?.marks ?? [];

  function paint() {
    if (!pass) return;

    const current = pass;
    passages().forEach((passage, index) => {
      for (const span of spansOf(passage.id)) {
        span.classList.toggle('is-kept', current.kept.has(passage.id));
        span.classList.toggle('is-ghosted', current.ghosted.has(passage.id));
        span.classList.toggle('is-current', current.mode === 'walking' && index === current.step);
        span.classList.toggle('is-visual-focus', current.mode === 'proposal' && passage.id === visualFocusId);
      }
    });
  }

  /** Drops one mark: the passage stays as it is and is no longer pointed at. */
  function drop(found: Passage | undefined) {
    if (!pass || !found) return;

    hideTip();
    unwrap(found.id);
    pass.marks = pass.marks.filter((other) => other.id !== found.id);

    if (pass.marks.length === 0) dismiss();
  }

  editor.root.addEventListener('click', (event) => {
    if (pass?.mode !== 'proposal') return;

    const faded = closestTo(event.target, '[data-trim]');
    const pointed = closestTo(event.target, '[data-mark]');

    if (faded?.dataset.trim) {
      // A click revives a passage a trim would ghost, chosen in a walk or not; another lets it
      // go again.
      const id = faded.dataset.trim;

      if (pass.kept.has(id)) {
        pass.kept.delete(id);
      } else {
        pass.kept.add(id);
        pass.ghosted.delete(id);
      }

      paint();
    } else if (pointed) {
      drop(pass.marks.find((found) => found.id === pointed.dataset.mark));
    } else return;
    report();
  });

  // --- why a passage is marked ----------------------------------------------------------------

  function positionTip(span: HTMLElement) {
    const at = span.getClientRects()[0] ?? span.getBoundingClientRect();

    if (at.width === 0 && at.height === 0) return false;
    const width = tip.offsetWidth;
    const height = tip.offsetHeight;
    const left = at.left + at.width / 2 - width / 2;
    // Just above the words, or below them where there is no room above.
    const above = at.top - 4 - height >= 8;
    const top = above ? at.top - 4 - height : at.bottom + 4;
    tip.dataset.side = above ? 'top' : 'bottom';
    tip.style.left = `${Math.max(8, Math.min(left, innerWidth - 8 - width))}px`;
    tip.style.top = `${top}px`;

    return true;
  }

  function showTip(span: HTMLElement, source: 'hover' | 'visual' = 'hover') {
    const found = pass?.marks.find((other) => other.id === span.dataset.mark);
    const text = found && (found.replace === undefined ? found.reason : fixLine(found));

    if (!text) return;
    tip.textContent = text;
    tip.classList.add('is-showing');
    tipSource = source;

    if (!positionTip(span)) hideTip();
  }

  function hideTip() {
    tip.classList.remove('is-showing');
    tipSource = null;
  }

  function refreshVisualTip() {
    if (!visualFocusId || pass?.mode !== 'proposal' || family(pass.kind) === 'trim') {
      if (tipSource === 'visual') hideTip();

      return;
    }

    const [first] = spansOf(visualFocusId);

    if (!first) {
      if (tipSource === 'visual') hideTip();

      return;
    }

    const rect = first.getClientRects()[0] ?? first.getBoundingClientRect();

    if (rect.bottom < 0 || rect.top > innerHeight) {
      if (tipSource === 'visual') hideTip();

      return;
    }

    showTip(first, 'visual');
  }

  /** The active Vim normal cursor or visual selection in the editor, or null. */
  function activeVisual() {
    if (!visualSelection || ui.get('read') || ui.get('panel') || hasModal() || document.activeElement !== editor.root) return null;
    const span = visualSelection.range?.() ?? null;
    const cursor = visualSelection.cursor?.() ?? null;

    if (!span && !cursor) return null;

    return { span, cursor };
  }

  /** The active Lab passage focused by Vim visual mode in proposal mode, or null. */
  function visualPassage() {
    if (pass?.mode !== 'proposal') return null;
    const active = activeVisual();

    if (!active) return null;

    return passageForSelection(passages(), active.span, active.cursor);
  }

  /** Runs the contextual Lab action for the Vim visual-focused passage. */
  function actOnVisual(kind: 'primary' | 'secondary') {
    const focused = visualPassage();

    if (!focused || pass?.mode !== 'proposal') return false;
    const sort = family(pass.kind);

    if (sort === 'marks') {
      if (kind !== 'primary') return false;
      drop(focused);

      if (pass) syncVisual({ force: true });

      return true;
    }

    if (sort === 'typos') {
      if (kind === 'secondary') {
        drop(focused);

        if (pass) syncVisual({ force: true });

        return true;
      }

      if (kind !== 'primary' || !('reason' in focused)) return false;

      const changed = fix(focused, { collapseTo: { block: focused.block, offset: focused.ranges[0]?.start ?? 0 } });

      if (pass && (!changed || pass.marks.some((other) => other.id === focused.id))) {
        drop(focused);
      }

      if (pass) syncVisual({ force: true });

      return true;
    }

    if (sort === 'trim') {
      if (kind !== 'primary') return false;
      const id = focused.id;

      if (pass.kept.has(id)) {
        pass.kept.delete(id);
      } else {
        pass.kept.add(id);
        pass.ghosted.delete(id);
      }

      paint();
      report();

      return true;
    }

    return false;
  }

  /**
   * Syncs the Lab's visual-mode focus highlight, tooltip, and card actions with Vim visual mode.
   * @returns {boolean} whether the focused passage changed (and the card was repainted)
   */
  function syncVisual({ force = false }: { force?: boolean } = {}): boolean {
    const focused = visualPassage();
    const nextId = focused?.id ?? null;
    const changed = nextId !== visualFocusId;
    visualFocusId = nextId;

    if (!pass) {
      if (tipSource === 'visual') hideTip();

      return false;
    }

    if (changed || force) {
      paint();
      report();
    }

    if (nextId && family(pass.kind) !== 'trim') {
      if (changed || force || (tipSource !== 'hover' && !tip.classList.contains('is-showing'))) refreshVisualTip();
    } else if (tipSource === 'visual') {
      hideTip();
    }

    return changed || force;
  }

  editor.root.addEventListener('mouseover', (event) => {
    const span = closestTo(event.target, '[data-mark]');

    if (span) showTip(span, 'hover');
    else if (visualFocusId && pass?.mode === 'proposal' && family(pass.kind) !== 'trim') refreshVisualTip();
    else hideTip();
  });
  editor.root.addEventListener('mouseleave', () => {
    if (visualFocusId && pass?.mode === 'proposal' && family(pass.kind) !== 'trim') refreshVisualTip();
    else hideTip();
  });
  scroller.addEventListener('scroll', () => {
    if (tipSource === 'visual') refreshVisualTip();
    else hideTip();
  });

  // --- the passes -----------------------------------------------------------------------------

  /** Puts away whatever the Lab has out: the card, the line, a request, what is in the text. */
  function putAway() {
    if (!pass) return;
    pass.request?.cancel();
    pass = null;
    visualFocusId = null;
    stopSweep();
    hideTip();
    unwrap();
    report();
  }

  /** The same, and the Lab stops asking: an answer about the trims still on its way is called off. */
  function dismiss() {
    putAway();
    stopReading();
  }

  function fail(reason: string) {
    if (!pass) return;

    pass = newPass({ kind: pass.kind, name: pass.name, level: pass.level, scope: pass.scope, mode: 'failed', reason });
    stopSweep();
    report();
  }

  /**
   * Starts a pass: the card, the line, and the question to the model. `found` is called
   * with the paragraphs that were offered and the checked answer; it returns what to add
   * to the pass, or a line to show if the answer leaves nothing to do.
   *
   * The Lab asks once more if it cannot read the answer, if the answer quotes nothing that is
   * in the text, or if the answer ran out of room. The typo pass also asks once more after an
   * empty answer: the models sometimes miss each slip on a page.
   */
  function ask(kind: Idea['kind'], name: string, scope: Range | null, found: (paragraphs: OfferedParagraph[], said: MarksAnswer) => string | { marks: Mark[] }) {
    dismiss();

    const { blocks } = editor; // what the answer will be about
    const paragraphs = offered(blocks, { headings: kind === 'typos', range: scope });
    pass = newPass({ kind, name, mode: 'reading', scope, paragraphs });
    const mine = pass;
    timeReading();
    report();

    if (paragraphs.length === 0) {
      fail(NOTHING.empty);

      return;
    }

    startSweep();
    const offer = paragraphs.map(({ n, text }) => ({ n, text }));

    /** Asks the model. `last` is true for the second request. */
    const once = (last: boolean) => {
      // Putting the pass away calls the request off, so an answer that arrives is always wanted.
      let answer = '';

      const request = ai.start(labRequest(kind, offer), (text) => {
        answer += text;
        mine.heardAt = performance.now();
      });

      if (pass) pass.request = request;
      request.done.then(
        () => {
          let said: MarksAnswer | null = null;
          let outcome: string | { marks: Mark[] };

          try {
            said = parseLabResponse(kind, answer, paragraphs);
            outcome = said.items.length === 0 && said.rejected > 0 ? rejectedOutcome(kind, said) : found(paragraphs, said);
          } catch (error) {
            outcome = error instanceof Error ? error.message : String(error);
          }

          if (isLine(outcome)) {
            // Only "nothing to mark" from a marking pass is an answer to take at once.
            if (!last && (said === null || said.rejected > 0 || kind === 'typos')) once(true);
            else fail(outcome);

            return;
          }

          pass = newPass({ kind, name, mode: 'proposal', scope, paragraphs, marks: outcome.marks, blocks });
          show(passages(), 'mark');
          startReveal(kind, passages());
          syncVisual({ force: true });
        },
        (reason) => {
          const error = failureOf(reason);

          if (error.canceled) return;

          if (error.cutShort && !last) once(true); // ran out of room: asked once more
          else fail(error.message);
        },
      );
    };

    once(false);
  }

  // --- trims ------------------------------------------------------------------------------------

  // What the model has said about trimming the piece as it stands: of each sentence, what it
  // could lose and how much the piece needs it. It is asked once, whichever level is chosen
  // first, and every level is counted out from the one answer. So in the clip "Tighten
  // more", chosen some seconds after "Slight trim" was read, is there at once. The answer is
  // kept until the piece changes.
  // An explicit machine (doc/trim-cache.js): empty, reading (entry: { request, settled,
  // answer, heard, stopped }) or kept (outcome).
  let trims: TrimCacheState<TrimEntry, TrimAnswer> = TRIM_EMPTY;

  function trimEvent(event: TrimCacheEvent<TrimEntry, TrimAnswer>) {
    const { state, effects } = transitionTrimCache(trims, event);
    trims = state;

    for (const effect of effects) {
      switch (effect.type) {
        case 'cancel':
          effect.entry.stopped = true;
          effect.entry.request?.cancel();
          break;
        default:
          assertNever(effect.type, 'lab: unknown trim cache effect');
      }
    }
  }

  const scopeKey = (scope: Range | null) => (scope ? `${scope.start.block}:${scope.start.offset}-${scope.end.block}:${scope.end.offset}` : 'all');

  const textOf = (paragraphs: readonly OfferedParagraph[], scope: Range | null = null) =>
    `${scopeKey(scope)}\u0002${paragraphs.map(({ n, block, map, text }) => `${n}\u0000${block}\u0000${map[0] ?? ''}:${map[map.length - 1] ?? ''}\u0000${text}`).join('\u0001')}`;

  /** Forgets the answer kept, and calls it off if it is still on its way. */
  function forgetTrims() {
    trimEvent({ type: 'forget' });
  }

  /** Calls off an answer still on its way. One that has come is kept. */
  function stopReading() {
    // At once, not when the cancelled request settles: a trim asked for in the same task
    // asks afresh instead of waiting on the answer just called off (B9).
    trimEvent({ type: 'stop' });
  }

  /**
   * What the model says of the piece, asked once. Resolves to the checked answer, or to a
   * line to show when it cannot be read; rejects if the asking fails.
   *
   * An answer that speaks of fewer than half the sentences is asked for once more. (The
   * model the app was built against does it now and then: a sentence or two, and it stops.
   * Kept, that would be all there was to cut at every level.) The Lab then joins the two
   * answers. If the second request fails, the Lab uses the first answer alone. An answer
   * that ran out of room counts as far as it went.
   *
   * The Lab keeps an answer only if it can read it and it speaks of half of the sentences
   * or more. Otherwise, the next trim asks again.
   */
  function readTrims(paragraphs: OfferedParagraph[], key: string): TrimReading {
    if (trims.kind === 'reading' && trims.entry.settled) return { entry: trims.entry, settled: trims.entry.settled };

    // `answer` is what has come so far; `heard` is told each time more of it comes.
    const entry: TrimEntry = { request: null, settled: null, answer: '', heard: null, stopped: false };
    const offer = paragraphs.map(({ n, text }) => ({ n, text }));
    const drop = () => trimEvent({ type: 'dropped', entry });

    /** Asks the model. `first` is the thin answer to the first request, if this is the second request. */
    const ask = (first: TrimAnswer | null = null): Promise<TrimAnswer | string> => {
      if (entry.stopped) return Promise.reject(Object.assign(new Error('canceled'), { canceled: true }));

      entry.answer = '';

      const request = ai.start(labRequest('trim', offer), (text) => {
        entry.answer += text;
        entry.heard?.();
      });

      entry.request = request;

      return request.done.then(
        () => {
          let said: TrimAnswer;

          try {
            said = parseLabResponse('trim', entry.answer, paragraphs);
          } catch (error) {
            return first ?? (error instanceof Error ? error.message : String(error));
          }

          if (first) return mergeTrimAnswers(first, said);

          return thin(said) ? ask(said) : said;
        },
        (reason) => {
          // An answer that ran out of room is an answer as far as it went: the sentences that
          // came whole. It is used as a thin answer is.
          const error = failureOf(reason);
          const said = error.cutShort ? soFar(entry.answer, paragraphs) : null;

          if (said) return first ? mergeTrimAnswers(first, said) : thin(said) ? ask(said) : said;

          if (first && !error.canceled) return first;
          throw reason;
        },
      );
    };

    const settled = ask().then(
      (said) => {
        if (isLine(said) || thin(said)) drop();
        else trimEvent({ type: 'settled', entry, outcome: said });

        return said;
      },
      (reason) => {
        drop();
        throw reason;
      },
    );

    entry.settled = settled;
    trimEvent({ type: 'start', key, entry });

    return { entry, settled };
  }

  /** The trim answer in the sentences of `answer` that came whole, or null if none did. */
  function soFar(answer: string, paragraphs: readonly OfferedParagraph[]): TrimAnswer | null {
    const whole = arrivedSoFar(answer);

    if (whole.length === 0) return null;

    try {
      return parseLabResponse('trim', JSON.stringify({ sentences: whole }), paragraphs);
    } catch {
      return null;
    }
  }

  /**
   * What a level comes to, from what the model said: a proposal, or a line to show. Its
   * share is of the words the card counts, and it holds all that the lighter levels take.
   */
  function levelOf(level: TrimLevel, paragraphs: OfferedParagraph[], said: TrimAnswer | string, scopeWords: number | null = null): string | { proposal: Proposal } {
    if (isLine(said)) return said;
    const lighter = TRIM_LEVELS.filter((other) => other.percent < level.percent).map((other) => other.percent);
    const total = scopeWords ?? wordsIn(editor.blocks);
    const items = chooseCuts(paragraphs, said.items, { percent: level.percent, after: lighter, of: total });

    if (items.length === 0) return said.rejected ? NOTHING.rewritten : NOTHING.trim;

    return { proposal: makeProposal(paragraphs, items) };
  }

  /** A trim: what could go, to the amount the level asks, is faded where it stands. */
  function trim(level: TrimLevel | undefined, scope: Range | null = null) {
    if (!level) {
      dismiss(); // Original: nothing proposed

      return;
    }

    putAway(); // one level gives way to another, and an answer on its way is still wanted
    const stats = scope ? scopeStats(editor.blocks, scope) : null;
    const activeScope = stats?.range ?? null;
    const paragraphs = stats && activeScope ? stats.paragraphs : offered(editor.blocks);
    const scopeWords = stats && activeScope ? stats.words : null;
    pass = newPass({ kind: 'trim', name: level.label, mode: 'reading', level, scope: activeScope, scopeWords, paragraphs });

    if (paragraphs.length === 0) {
      report();
      fail(NOTHING.empty);

      return;
    }

    const text = textOf(paragraphs, activeScope);
    trimEvent({ type: 'retarget', key: text });
    const mine = pass;

    const settle = (said: TrimAnswer | string, { instant = false } = {}) => {
      if (pass !== mine) return; // put away, or another level chosen, meanwhile
      const outcome = levelOf(level, paragraphs, said, scopeWords);
      // For a thin answer, the card shows how much the AI read. But if the AI reworded each
      // sentence that it gave, the card says that instead.
      const partial = !isLine(said) && thin(said) && (said.items.length > 0 || !said.rejected) ? thinLine(said) : null;

      if (isLine(outcome)) {
        fail(partial ?? outcome);

        return;
      }

      // `kept`: the passages revived. `ghosted`: those a walk chose to ghost. The others are
      // still undecided.
      pass = newPass({ kind: 'trim', name: level.label, mode: 'proposal', level, scope: activeScope, scopeWords, paragraphs, proposal: outcome.proposal, partial });
      unwrap(); // what was faded as the answer came gives way to what the level comes to
      show(passages(), 'trim');

      if (instant) stopSweep();
      else startReveal('trim', passages());
      syncVisual({ force: true });
    };

    if (trims.kind === 'kept') {
      settle(trims.outcome, { instant: true }); // read already: it is there at once

      return;
    }

    timeReading();
    report();
    startSweep();
    const { entry, settled: reading } = readTrims(paragraphs, text);
    // The answer is every sentence over again and takes a while to come. What the sentences
    // that have arrived could lose is faded meanwhile, as in the clip. How much the level
    // will take cannot be counted until all of it is in, so each sentence is judged by
    // itself, a deeper level letting more of them go: nothing once faded is unfaded by what
    // comes after it, only by the count at the end.
    const depth = Math.min(3, TRIM_LEVELS.indexOf(level) + 1);
    let arrived = 0;

    const hear = () => {
      if (pass !== mine) return;
      mine.heardAt = performance.now();
      const whole = arrivedSoFar(entry.answer);

      if (whole.length === arrived) return; // (fewer than before: the answer is being asked for again)
      arrived = whole.length;
      let items: ReturnType<typeof chooseCuts>;

      try {
        items = chooseCuts(paragraphs, parseLabResponse('trim', JSON.stringify({ sentences: whole }), paragraphs).items, { depth });
      } catch {
        return;
      }

      if (items.length === 0) return;

      const seen = new Set(mine.faded?.map((cut) => `${cut.block}:${cut.ranges[0]?.start}`) ?? []);
      const faded = makeProposal(paragraphs, items).cuts;
      unwrap();
      mine.faded = faded;
      show(faded, 'trim');

      if (!reducedMotion()) {
        for (const cut of faded) {
          if (seen.has(`${cut.block}:${cut.ranges[0]?.start}`)) continue;

          for (const span of spansOf(cut.id)) {
            span.animate([{ opacity: 1 }, { opacity: 0.22 }], { duration: 200, easing: EASE_OUT });
          }
        }
      }

      if (!mine.arriving) {
        mine.arriving = true;
        report();
      }
    };

    entry.heard = hear;
    hear(); // an answer asked for under another level may have some of itself here already
    reading.then(settle, (reason) => {
      const error = failureOf(reason);

      if (pass === mine && !error.canceled) fail(error.message);
    });
  }

  /** A marking pass, or the typo pass: what the model points at is underlined. */
  function mark(idea: Idea | undefined, scope: Range | null = null) {
    if (!idea) return;

    const { kind, label } = idea;
    ask(kind, label, scope, (paragraphs, { items }) => (items.length === 0 ? NOTHING[family(kind)] : { marks: makeMarks(paragraphs, items) }));
  }

  /** Changes the document as the pass proposes, in one step, and puts the pass away. */
  function carryOut(label: string, change: (blocks: Block[]) => Block[]) {
    pass = null;
    stopSweep();
    hideTip();
    unwrap();
    report();
    editor.change(label, (draft) => {
      draft.blocks = change(draft.blocks);
    });
  }

  /** Ghosts every passage not revived, as one step to undo. Nothing is deleted. */
  function makeCuts() {
    if (pass?.kind !== 'trim' || (pass.mode !== 'proposal' && pass.mode !== 'walking') || !pass.proposal) return;

    const { proposal, kept } = pass;
    carryOut('trim', (blocks) => ghostProposal(blocks, proposal, kept));
  }

  function fixAll() {
    if (pass?.kind !== 'typos' || pass.mode !== 'proposal') return;
    const { marks } = pass;
    carryOut('fix typos', (blocks) => applyFixes(blocks, marks));
  }

  /**
   * Makes one fix in the text, a step of its own to undo, and leaves the pass out: the edit
   * explicitly retires the fix's mark through `fixingId` in `follow()`. Says whether the text changed.
   */
  function fix(found: Mark, { collapseTo = null }: { collapseTo?: Pos | null } = {}): boolean {
    hideTip();
    const at = editor.selection();
    fixingId = found.id;
    let changed = false;

    try {
      changed = editor.change('fix typo', (draft) => {
        draft.blocks = applyFixes(draft.blocks, [found]);

        if (collapseTo) {
          const block = draft.blocks[collapseTo.block];
          const len = block ? block.runs.reduce((n, piece) => n + piece.text.length, 0) : 0;
          draft.selection = { start: { block: collapseTo.block, offset: Math.max(0, Math.min(len, collapseTo.offset)) } };
        } else if (at && found.replace !== undefined) {
          const fixed = { ...found, replace: found.replace };
          draft.selection = { start: positionAfterFix(fixed, at.start), end: positionAfterFix(fixed, at.end) };
        }
      });
    } finally {
      fixingId = null;
    }

    return changed;
  }

  // --- walking through --------------------------------------------------------------------------

  /** Brings the passage being asked about into view, above the card and clear of the top edge. */
  function reveal(passage: Passage | undefined) {
    if (!passage) return;

    const [first] = spansOf(passage.id);

    if (!first) return;
    const box = first.getBoundingClientRect();
    const floor = card.getBoundingClientRect().top - 40;

    if (box.top < EDGE || box.bottom > floor) {
      scroller.scrollTo({
        top: scroller.scrollTop + (box.top - Math.max(EDGE, innerHeight / 3)),
        behavior: reducedMotion() ? 'auto' : 'smooth',
      });
    }
  }

  function step(to: number) {
    if (!pass) return;

    pass.step = to;
    paint();
    report();
    reveal(passages()[to]);
  }

  function walk() {
    if (pass?.mode !== 'proposal') return;
    stopSweep();
    visualFocusId = null;
    hideTip();
    pass.mode = 'walking';
    pass.order = passages().map((passage) => passage.id); // what the walk counts through
    step(0);
  }

  /**
   * Where a walk through the typos goes on once marks have gone: to the first one left at or
   * after `id` in the walk's order, or, with none left there, back to the summary.
   */
  function resume(id: string) {
    if (!pass) return;

    const left = pass.marks.map((found) => found.id);
    const next = pass.order.slice(pass.order.indexOf(id)).find((other) => left.includes(other));

    if (next === undefined) pass.mode = 'proposal';
    else pass.step = left.indexOf(next);
  }

  /**
   * Answers a walk through the typos about the fix it is on, and goes on to the next. Fix makes
   * the fix there and then, and Keep leaves the words as they are; either way the mark goes.
   */
  function decide(keep: boolean) {
    if (pass?.mode !== 'walking') return;

    const passage = pass.marks[pass.step];

    if (!passage) return;

    if (keep || !fix(passage)) {
      drop(passage);

      if (!pass) return; // that was the last of them
      resume(passage.id);
    } else if (pass && pass.marks.some((other) => other.id === passage.id)) {
      drop(passage);

      if (!pass) return;
      resume(passage.id);
    }

    if (!pass) return; // the fix was the last of them
    paint();
    report();

    if (pass.mode === 'walking') reveal(passages()[pass.step]);
  }

  /**
   * Answers a walk through a trim about the passage it is on, and goes on to the next. Ghost
   * and Revive choose; Next leaves the passage undecided. A choice shows at once, and nothing
   * in the text changes: Cancel puts the whole set away. At the end, a walk with every passage
   * chosen ghosts what it chose, as one step to undo. A walk that left one undecided goes back
   * to the summary.
   */
  function choose(choice: 'ghost' | 'revive' | 'next') {
    if (pass?.mode !== 'walking' || pass.kind !== 'trim') return;

    const current = pass;
    const passage = passages()[current.step];

    if (!passage) return;

    const { id } = passage;

    if (choice === 'ghost') {
      pass.ghosted.add(id);
      pass.kept.delete(id);
    } else if (choice === 'revive') {
      pass.kept.add(id);
      pass.ghosted.delete(id);
    }

    if (pass.step + 1 < passages().length) {
      step(pass.step + 1);

      return;
    }

    if (passages().every((other) => current.kept.has(other.id) || current.ghosted.has(other.id))) makeCuts();
    else summarize();
  }

  function summarize() {
    if (pass?.mode !== 'walking') return;
    pass.mode = 'proposal';
    syncVisual({ force: true });
  }

  // --- what makes a pass stale ------------------------------------------------------------------

  // A pass is about the text as it was when it was asked for. Marks are about words, and
  // stay through an edit, undo and redo included: those on words it changed go, and the rest
  // move with their words. Anything else the Lab has out, a trim or a request still on its
  // way, is put away by any change to the words; what the model said about trimming the
  // piece as it was goes too. A document opened in place of this one takes everything away.
  //
  // A change that keeps each word in its place is not an edit, and the Lab keeps what it has
  // out. For example, the alternatives panel makes a group of one from the word that it looks
  // at, and removes the group when it closes. Another alternative shown in the text changes
  // the words, so that is an edit.
  let words = editor.blocks; // the document after the last change
  editor.on('change', ({ label }) => {
    const same = label !== 'load' && sameWords(words, editor.blocks);
    words = editor.blocks;

    if (same) {
      redraw();

      return;
    }

    forgetTrims();
    const marking = pass && family(pass.kind) !== 'trim' && (pass.mode === 'proposal' || pass.mode === 'walking');

    if (marking && label !== 'load') follow();
    else dismiss();
  });

  /**
   * Puts what the pass shows into the text again. The editor draws again each block that a
   * change touches, and the Lab's spans in those blocks go.
   */
  function redraw() {
    if (!pass) return;

    if (pass.blocks) pass.blocks = editor.blocks;
    const drawn = pass.mode === 'reading' ? pass.faded : passages();

    if (!drawn) return;
    unwrap();
    show(drawn, family(pass.kind) === 'trim' ? 'trim' : 'mark');

    if (pass.mode === 'proposal') syncVisual({ force: true });
    else paint();
  }

  /** Brings the marks up to date with an edit. */
  function follow() {
    if (!pass) return;

    hideTip();
    const current = pass.mode === 'walking' ? (pass.marks[pass.step]?.id ?? null) : null;
    const dropIds = fixingId ? new Set([fixingId]) : undefined;
    pass.marks = followMarks(pass.blocks ?? editor.blocks, editor.blocks, pass.marks, { dropIds });
    pass.blocks = editor.blocks;

    if (pass.marks.length === 0) {
      dismiss();

      return;
    }

    if (current !== null) resume(current); // the walk stays on its passage, or goes on from it if it went
    unwrap();
    show(pass.marks, 'mark');
    syncVisual({ force: true });
  }

  // Read mode is just the text; opening the source view puts the menu away too.
  ui.on((flags, patch) => {
    if (patch.read === true) {
      closeMenu();
      dismiss();
    } else if (patch.source === true) {
      closeMenu();
    }

    syncVisual();
  });
  editor.on('selection', () => syncVisual());
  editor.root.addEventListener('focus', () => syncVisual());
  editor.root.addEventListener('blur', () => syncVisual());
  window.addEventListener('resize', () => {
    if (pass?.mode === 'reading' && sweep) startSweep(); // the blocks have moved

    if (tipSource === 'visual') refreshVisualTip();
  });

  commands.register('lab', () => (ui.get('lab') ? closeMenu({ restore: true }) : openMenu()));
  commands.register('lab.apply', () => (pass?.kind === 'trim' ? makeCuts() : fixAll()), {
    enabled: () => pass?.mode === 'proposal' && (pass.kind === 'trim' || pass.kind === 'typos') && !hasModal(),
    yields: true,
  });
  commands.register('lab.walk', () => walk(), {
    enabled: () => pass?.mode === 'proposal' && (pass.kind === 'trim' || pass.kind === 'typos') && !hasModal(),
    yields: true,
  });
  commands.register('lab.ghost', () => choose('ghost'), {
    enabled: () => pass?.mode === 'walking' && pass.kind === 'trim' && !hasModal(),
    yields: true,
  });
  commands.register('lab.revive', () => choose('revive'), {
    enabled: () => pass?.mode === 'walking' && pass.kind === 'trim' && !hasModal(),
    yields: true,
  });
  commands.register('lab.next', () => choose('next'), {
    enabled: () => pass?.mode === 'walking' && pass.kind === 'trim' && !hasModal(),
    yields: true,
  });
  commands.register('lab.cancel', () => dismiss(), {
    enabled: () => pass?.mode === 'walking' && pass.kind === 'trim' && !hasModal(),
    yields: true,
  });
  commands.register('lab.fix', () => decide(false), {
    enabled: () => pass?.mode === 'walking' && pass.kind === 'typos' && !hasModal(),
    yields: true,
  });
  commands.register('lab.keep', () => decide(true), {
    enabled: () => pass?.mode === 'walking' && pass.kind === 'typos' && !hasModal(),
    yields: true,
  });
  keys.keymap.addDefaults(LAB_WALK, LAB_WALK_DEFAULTS);
  keys.on(() => {
    if (!pass) return;

    if (!syncVisual()) report();
  });

  /**
   * The document with the cuts of the trim that is out, except the cuts that the writer
   * keeps. Null when no trim is out. The Markdown tab and Post to X use it.
   */
  function trimmed(): LabTrimmed | null {
    if (pass?.kind !== 'trim' || (pass.mode !== 'proposal' && pass.mode !== 'walking') || !pass.proposal) return null;

    const tidy = normalizeBlocks(ghostProposal(editor.blocks, pass.proposal, pass.kept), cloneGroups(editor.groups));

    return { html: blocksToHtml(tidy.blocks), groups: tidy.groups, overflow: editor.overflow };
  }

  return {
    open: openMenu,
    close: closeMenu,
    dismiss,
    pass: () => pass?.mode ?? null,
    scope: () => (pass?.scope ? { start: { ...pass.scope.start }, end: { ...pass.scope.end } } : null),
    /** Forgets what the model has said about trimming this piece: the next trim asks afresh. */
    forget: forgetTrims,
    /** Whether what the model said about trimming this piece is kept. */
    read: () => trims.kind === 'kept',
    trimmed,
    selecting(mode) {
      visualSelection = mode;
      syncVisual();
    },
    syncVisual,
  };
}
