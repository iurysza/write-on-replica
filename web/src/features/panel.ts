// The alternatives panel (design spec 6.5): the variants of one group as a list of rows,
// each of them editable. The row that is showing in the page is the active one; arrow
// keys and clicks move it, typing in an empty row writes a new alternative.
//
// The group being worked on is the target. A word with no alternatives becomes a group of
// one while it is the target, so that it is marked in the page and has a row to sit in;
// alternatives.adopt and release look after that.

import { ToneSession } from '../doc/tone.ts';
import { isAI } from '../doc/model.ts';
import { locateGroup } from '../doc/blocks.ts';
import { CLOSED, transitionPanel, checkPanelState, hasDraftRow } from '../doc/panel-state.ts';
import { SCOPES } from '../doc/model.ts';
import { assertNever } from '../types/assert.ts';
import { byId, closestTo, within } from './dom.ts';
import type { Target } from '../doc/target.ts';
import type { Commands } from '../commands.ts';
import type { Decor } from '../editor/decor.ts';
import type { Editor, HistoryMeta } from '../editor/editor.ts';
import type { UI } from '../state.ts';
import type { Pos, Scope, VariantGroup } from '../types/doc.ts';
import type { PanelEffect, PanelEvent, PanelState } from '../types/machines.ts';
import type { Alternatives } from './alternatives.ts';

export interface PanelOptions {
  editor: Editor;
  ui: UI;
  alternatives: Alternatives;
  commands: Commands;
  decor: Pick<Decor, 'setRows'>;
}

/** What the AI feature does to the panel's list (features/ai-alternatives.ts). */
export interface PanelAI {
  /** `ask(vid)` is called when a row asks for suggestions, `cancel()` when that is called off. */
  on(ask: (vid: string) => void, cancel: () => void): void;
  /** Makes the empty row ask, as if `??` had been typed in it. */
  begin(): boolean;
  /** A suggestion has come. */
  arrive(text: string): void;
  /** The answer is complete: `commit` puts the batch in the document. */
  finish(commit: () => void): void;
  /** It did not work: nothing changes, the row shakes, and the reason shows. */
  fail(reason: string): void;
  /** Calls the asking off from outside (its context changed). */
  cancel(): boolean;
}

/** What the AI feature asked to be told: a row asks for suggestions, or that is called off. */
interface AIHooks {
  ask: ((vid: string) => void) | null;
  cancel: (() => void) | null;
}

/** The panel handle. */
export interface Panel {
  /** Opens the panel on the selection, the word at the caret or the group there; false if there is nothing there. */
  open(): boolean;
  close(): void;
  isOpen(): boolean;
  /** The id of the group the panel is working on, or null. */
  target(): string | null;
  /** The panel's machine as it stands (doc/panel-state.ts), for tests. */
  state(): PanelState;
  ai: PanelAI;
}

/** The scope a tab names, or null for none. */
const scopeOf = (name: string | undefined): Scope | null => SCOPES.find((scope) => scope === name) ?? null;

const ROBOT =
  '<svg viewBox="20 -11 13 12" aria-hidden="true"><rect x="22.4" y="-6" width="8.2" height="6" rx="1.6" /><path d="M26.4 -8.5V-6" /><circle class="solid" cx="26.4" cy="-8.5" r=".8" /><circle class="solid" cx="24.9" cy="-3.1" r=".75" /><circle class="solid" cx="27.9" cy="-3.1" r=".75" /></svg>';

export function createPanel({ editor, ui, alternatives, commands, decor }: PanelOptions): Panel {
  const root = byId('panel', HTMLElement);
  const list = within(root, '.rows', HTMLElement);
  const tabs = [...root.querySelectorAll<HTMLElement>('.tab')];
  const focusStyle = document.createElement('style');
  document.head.append(focusStyle);
  // The panel's own run of ticks: home is the variant showing when it took the target.
  const session = new ToneSession<string>({ idleMs: Infinity });

  // Where the panel is (doc/panel-state.ts): closed, browsing a target, or asking the AI
  // about it. The target, the group held for it, the spot the tabs retarget around, the
  // empty row and what showed before all live in it.
  let state: PanelState = CLOSED;
  let own = false; // the change to the document now under way is the panel's own
  // An empty row is a step to undo, as it is in the original: undo takes the row away and
  // nothing else. These tell the empty row's own step from any other being undone.
  const isRowStep = (meta: HistoryMeta | null, of: string | null = targetVid()): boolean => meta !== null && Boolean(meta.mark) && meta.label === 'row' && meta.vid === of;
  let rowStep = false; // the step now being undone or redone is an empty row's
  // The AI's part of the list (see features/ai-alternatives.ts): the empty row asking with
  // its `??`, and suggestions that have arrived but are not variants until the batch is in.
  // Both are the `asking` state's.
  let hooks: AIHooks = { ask: null, cancel: null };
  const hint = within(root, '.hint', HTMLElement);
  const hintText = hint.textContent ?? '';
  let reasonTimer: ReturnType<typeof setTimeout> | undefined;

  function targetVid(): string | null {
    return state.kind === 'closed' ? null : state.vid;
  }

  /** Moves the panel's machine and calls the AI off when it says so. */
  function dispatch(event: PanelEvent): PanelEffect[] {
    const result = transitionPanel(state, event);

    state = result.state;
    checkPanelState(state);

    for (const effect of result.effects) {
      switch (effect.type) {
        case 'cancelAI':
          hooks.cancel?.();
          break;
        // The caller acts on these from the effects it is handed back (beginAsk, ai.finish, ai.fail).
        case 'ask':
        case 'commit':
        case 'failed':
          break;
        default:
          assertNever(effect, 'panel effect');
      }
    }

    return result.effects;
  }

  const group = (): VariantGroup | null => {
    const vid = targetVid();

    return vid ? editor.groups[vid] ?? null : null;
  };

  const rows = (): HTMLElement[] => [...list.querySelectorAll<HTMLElement>(':scope > .row')];
  const textOf = (row: HTMLElement): HTMLElement => within(row, '.text', HTMLElement);
  const indexOf = (row: HTMLElement): number => Number(row.dataset.index);
  const lastRow = (): HTMLElement | undefined => rows().at(-1);
  const clean = (text: string): string => text.replace(/\s*[\r\n]+\s*/g, ' ');

  /** Runs changes to the document that are the panel's own, so it does not react to them. */
  function quietly<T>(fn: () => T): T {
    const nested = own;
    own = true;

    try {
      return fn();
    } finally {
      own = nested;
    }
  }

  /** Runs one of the panel's own changes to the document, then brings the rows in line. */
  function act<T>(fn: () => T): T {
    try {
      return quietly(fn);
    } finally {
      sync();
    }
  }

  function caretToEnd(element: HTMLElement): void {
    element.focus({ preventScroll: true });
    const selection = getSelection();

    if (!selection) return;
    selection.selectAllChildren(element);
    selection.collapseToEnd();
  }

  // --- rows -----------------------------------------------------------------------------------

  function makeRow(): HTMLLIElement {
    const row = document.createElement('li');
    row.className = 'row';
    row.innerHTML = '<span class="marker"></span><div class="text" contenteditable="plaintext-only" autocapitalize="off"></div>';

    return row;
  }

  /**
   * Makes the rows show the target group: one per variant, then the empty row if there is
   * one. A row being typed in keeps what is in it unless `afresh` is set.
   */
  function sync(afresh = false): void {
    const model = group();

    if (!model || state.kind === 'closed') return;
    const vid = state.vid;
    const asking = state.kind === 'asking';
    const arrived = state.kind === 'asking' ? state.arrived : [];
    const count = model.variants.length;
    const wanted = count + arrived.length + (hasDraftRow(state) ? 1 : 0);
    decor.setRows(vid, wanted); // the word in the page has a dot for each row

    while (list.children.length < wanted) list.append(makeRow());

    while (list.children.length > wanted) list.lastElementChild?.remove();
    rows().forEach((row, index) => {
      const variant = index < count;
      const suggestion = !variant && index < count + arrived.length;
      const asks = !variant && !suggestion && asking;
      const text = textOf(row);
      row.dataset.index = variant ? String(index) : suggestion ? '-2' : '-1';
      row.classList.toggle('active', variant && index === model.active);
      row.classList.toggle('empty', !variant && !suggestion);
      row.classList.toggle('arriving', suggestion);
      row.classList.toggle('asking', asks);

      if (!asks && !row.classList.contains('empty')) row.classList.remove('shake');
      const ai = suggestion || (variant && isAI(model, index));

      if (ai !== row.classList.contains('ai')) {
        row.classList.toggle('ai', ai);
        within(row, '.marker', HTMLElement).innerHTML = ai ? ROBOT : '';
      }

      text.contentEditable = asks || suggestion ? 'false' : 'plaintext-only';

      if (asks) {
        // Two marks, each its own element so that each can dance to its own beat.
        if (text.querySelectorAll('.q').length !== 2) text.innerHTML = '<span class="q">?</span><span class="q">?</span>';

        return;
      }

      if (text.firstElementChild) text.replaceChildren(text.textContent ?? ''); // marks that have stopped dancing are plain text again
      // A row being typed in keeps its own text: it may end in a space the variant does not
      // have, and the empty row may hold text that is not (or not yet) a variant.
      const wantedText = variant ? model.variants[index] : suggestion ? arrived[index - count] : '';
      const typing = document.activeElement === text && !suggestion; // a suggestion's row is not typed in
      const stale = typing && !afresh ? variant && clean(text.textContent ?? '').trim() !== wantedText : text.textContent !== wantedText && !(row.classList.contains('shake') && !afresh);

      if (stale) {
        text.textContent = wantedText;

        if (typing) caretToEnd(text);
      }
    });

    // While it asks, the asking row holds the focus, wherever in the list it has moved to.
    if (asking && list.contains(document.activeElement)) {
      const lastOne = lastRow();
      const last = lastOne ? textOf(lastOne) : null;

      if (last && document.activeElement !== last) {
        last.tabIndex = -1;
        last.focus({ preventScroll: true });
      }
    }

    for (const tab of tabs) tab.classList.toggle('active', tab.dataset.scope === model.scope);
    const id = CSS.escape(vid);
    focusStyle.textContent = [
      `#editor p, #editor p[data-h], #editor p[data-quote] { color: rgba(var(--text-rgb), 0.36); }`,
      `#editor p:has([data-vid="${id}"]), #editor p[data-h]:has([data-vid="${id}"]), #editor p[data-quote]:has([data-vid="${id}"]) { color: rgba(var(--text-rgb), 0.66); }`,
      `#editor [data-vid="${id}"] { color: var(--text); }`,
    ].join('\n');
  }

  function showHint(text: string = hintText, reason = false): void {
    clearTimeout(reasonTimer);
    hint.textContent = text;
    hint.classList.toggle('is-reason', reason);

    if (reason) reasonTimer = setTimeout(() => showHint(), 4000);
  }

  /** Stops whatever the AI was doing for this target. */
  function callOff(): void {
    dispatch({ type: 'cancel' });
  }

  /** The row has become `??`: it asks the AI instead of being an alternative. */
  function beginAsk(row: HTMLElement | null): void {
    const model = group();

    if (!model || state.kind !== 'browsing') return;
    const { vid } = state;
    const index = row ? indexOf(row) : -1;

    if (index >= 0 && model.variants.length === 1) return; // the only variant is not a request
    const { before } = state;
    let effects: PanelEffect[] = [];
    act(() => {
      if (index >= 0) {
        // A moment ago the row was a variant reading "?". If that is all it ever was (the
        // first of the two marks typed into the empty row), it was never an alternative:
        // it goes without a step, and the step that made it is forgotten, so that undo
        // after the answer does not bring a "?" into the page. Only that very step: the
        // one that added "?" as this variant of this group (B5).
        const made = (meta: HistoryMeta | null): boolean => meta?.label === 'add alternative' && meta.vid === vid && meta.index === index && meta.text === '?';
        const passing = model.variants[index] === '?' && editor.forget(made);
        alternatives.remove(vid, index, { session, show: before, record: !passing });
      }

      effects = dispatch({ type: 'ask' });
    });
    showHint();
    const lastOne = lastRow();

    if (lastOne) {
      const last = textOf(lastOne);
      last.tabIndex = -1;
      last.focus({ preventScroll: true });
    }

    if (effects.some((effect) => effect.type === 'ask')) hooks.ask?.(vid);
  }

  function focusRow(index: number): void {
    const row = rows()[index];

    if (row) caretToEnd(textOf(row));
  }

  /** Shows variant `index`, remembering what was showing so that it can come back. */
  function show(index: number): void {
    const model = group();

    if (!model || state.kind === 'closed' || index === model.active) return;
    const { vid } = state;
    const showing = model.variants[model.active];
    act(() => {
      if (alternatives.activate(vid, index, { session, focus: false })) dispatch({ type: 'before', before: showing });
    });
  }

  /** The text of a row changed under the writer's hands. */
  function typed(row: HTMLElement): void {
    const model = group();

    if (!model || state.kind === 'closed') return;
    const { vid, before } = state;
    const text = clean(textOf(row).textContent ?? '').trim();
    const index = indexOf(row);
    row.classList.remove('shake');

    if (text === '??') {
      beginAsk(row);

      return;
    }

    if (index < 0) {
      // The empty row: its first character makes a variant, and shows it.
      if (!text) return;
      const showing = model.variants[model.active];
      act(() => {
        if (alternatives.add(vid, text, { session }) >= 0) {
          dispatch({ type: 'draft', draft: false });
          dispatch({ type: 'before', before: showing });
        }
      });
    } else if (text && !model.variants.some((other, at) => at !== index && other === text)) {
      act(() => alternatives.edit(vid, index, text, { session }));
    } else if (model.variants.length > 1) {
      // Emptied, or typed into the same words as another row: the variant goes and the row
      // waits at the end as the empty one. What shows is the row it now repeats, or else
      // what showed before.
      const kept = textOf(row).textContent;
      act(() => {
        alternatives.remove(vid, index, { session, show: text || before });
        dispatch({ type: 'draft', draft: true });
      });
      const last = lastRow();

      if (last) {
        textOf(last).textContent = kept;
        caretToEnd(textOf(last));
      }
    }
  }

  // --- targets --------------------------------------------------------------------------------

  /**
   * Lets go of the target. One that nothing was added to is plain text again. The steps its
   * empty rows made go with the list they were rows of: looking at a word leaves nothing
   * to undo.
   */
  function letGo(id: string | null = state.kind === 'closed' ? null : state.heldId): void {
    dispatch({ type: 'letGo' });

    if (id) editor.unmark((meta) => isRowStep(meta, id));
    quietly(() => alternatives.release());
  }

  /** Takes `target` as the group to work on and puts the caret in its list. */
  function take(target: Target, spot?: Pos): void {
    callOff();
    letGo();
    const vid = quietly(() => alternatives.adopt(target));
    const model = editor.groups[vid];
    session.begin(model.variants[model.active]);
    const draft = model.variants.length === 1; // a new target waits for its first alternative
    dispatch({ type: 'take', vid, heldId: vid, spot, draft });

    if (draft) editor.mark({ label: 'row', vid });
    const moved = list.children.length > 0; // the panel was showing another target
    list.replaceChildren();
    sync();

    // The rows of the next target come up out of the dark, as in the clip.
    if (moved) {
      for (const anim of list.getAnimations()) anim.cancel();
      list.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 130, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' });
    }

    focusRow(draft ? model.variants.length : model.active);
  }

  /**
   * Opens the panel on the selection, the word at the caret or the group there; if it is
   * already open, moves it there.
   * @returns false if there is nothing there to work on
   */
  function open(): boolean {
    // The caret or the selection says what is meant. When the caret is on no word (the
    // blank first line of a window just opened), or the text has no caret (the keyboard is
    // somewhere else), the pointer does: the group or word under it. A selection that
    // cannot be used is still what was meant, and nothing is done.
    const selection = editor.selection();
    const target = alternatives.target() ?? (selection && !selection.collapsed ? null : alternatives.pointed());

    if (!target) return false;
    ui.set({ panel: true, read: false });
    take(target, { block: target.block, offset: target.start });

    return true;
  }

  function close(): void {
    if (state.kind === 'closed') return;
    const { vid, heldId } = state;
    dispatch({ type: 'close' }); // calls the AI off if it was asking
    showHint();
    const where = locateGroup(editor.blocks, vid);
    session.end();
    letGo(heldId);
    decor.setRows(null);
    focusStyle.textContent = '';
    list.replaceChildren();
    ui.set({ panel: false });
    editor.focus();

    if (where) alternatives.rest(where);
  }

  /** The Word, Sentence and Paragraph tabs: the same spot, read at another scope. */
  function rescope(scope: Scope | null): void {
    const model = group();
    const spot = state.kind === 'closed' ? null : state.spot;

    if (!model || !spot || !scope || model.scope === scope) return;
    // A target nothing was added to gives way; a real group stays the answer inside itself.
    letGo();
    const target = alternatives.targetAt(spot, scope) ?? alternatives.targetAt(spot);

    if (target) take(target);
    else close();
  }

  /** Cycles Word -> Sentence -> Paragraph (or backwards on Shift+Tab) around the current spot. */
  function stepScope(delta: 1 | -1): void {
    const model = group();
    const spot = state.kind === 'closed' ? null : state.spot;

    if (!model || !spot) return;
    const at = SCOPES.indexOf(model.scope);

    if (at < 0) return;

    for (let step = 1; step < SCOPES.length; step++) {
      const next = SCOPES[(at + delta * step + SCOPES.length) % SCOPES.length];

      if (alternatives.targetAt(spot, next)) {
        rescope(next);

        return;
      }
    }
  }

  // --- the writer's hands ---------------------------------------------------------------------

  root.addEventListener('keydown', (event) => {
    if (state.kind === 'closed' || event.isComposing || event.metaKey || event.ctrlKey || event.altKey) return;

    if (event.key === 'Tab') {
      event.preventDefault();
      stepScope(event.shiftKey ? -1 : 1);
    }
  });

  list.addEventListener('focusin', (event) => {
    const row = closestTo(event.target, '.row');

    if (row && indexOf(row) >= 0) show(indexOf(row));
  });
  list.addEventListener('input', (event) => {
    const row = closestTo(event.target, '.row');

    if (row) typed(row);
  });
  list.addEventListener('mousedown', (event) => {
    // A press beside the text (on the marker, or past the end of the line) lands in the row.
    const row = closestTo(event.target, '.row');

    if (!row || closestTo(event.target, '.text')) return;
    event.preventDefault();
    caretToEnd(textOf(row));
  });
  list.addEventListener('paste', (event) => {
    event.preventDefault();
    const text = clean(event.clipboardData?.getData('text/plain') ?? '');

    if (text) document.execCommand('insertText', false, text);
  });
  list.addEventListener('keydown', (event) => {
    const row = closestTo(event.target, '.row');

    if (!row) return;
    const at = rows().indexOf(row);

    if (event.metaKey || event.ctrlKey || event.altKey) return;

    if (event.key === 'Enter') {
      event.preventDefault();

      if (state.kind !== 'closed' && !hasDraftRow(state)) {
        const { vid } = state;
        dispatch({ type: 'draft', draft: true });
        editor.mark({ label: 'row', vid });
        sync();
      }

      focusRow(rows().length - 1);
    } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault();
      const next = at + (event.key === 'ArrowUp' ? -1 : 1);

      if (next >= 0 && next < rows().length) focusRow(next);
    } else if (event.key === 'Backspace' && indexOf(row) < 0 && at > 0 && textOf(row).textContent === '') {
      event.preventDefault();
      focusRow(at - 1);
    }
  });
  // On the window in the bubble phase so overlays above the panel (context menu, cards,
  // source view, Lab popover and walkthrough) take Escape first, while Esc still closes
  // the panel after focus has moved back to the page (and never interrupts IME composition).
  window.addEventListener('keydown', (event) => {
    if (state.kind === 'closed' || event.defaultPrevented || event.isComposing || event.key !== 'Escape') return;
    event.preventDefault();
    close();
  });

  for (const tab of tabs) {
    tab.addEventListener('mousedown', (event) => event.preventDefault());
    tab.addEventListener('click', () => rescope(scopeOf(tab.dataset.scope)));
  }

  // Clicking a word in the page, or selecting some of it, moves the panel there.
  editor.root.addEventListener('mouseup', () => {
    if (state.kind === 'closed') return;
    const target = alternatives.target();

    if (!target || target.vid === targetVid()) return;
    take(target, { block: target.block, offset: target.start });
  });

  // Undo and redo of the empty row's own step: the row goes, or comes back, and nothing else.
  // Any undo or redo while asking takes the asking row's footing away: the AI is called off
  // before the rows are brought in line, so that a late answer or failure finds nothing to
  // write on (B1).
  editor.on('history', ({ direction, meta, claim }) => {
    rowStep = state.kind !== 'closed' && isRowStep(meta);

    if (rowStep) claim.taken = true;

    if (state.kind === 'asking') {
      dispatch({ type: 'travel', draft: rowStep ? direction === 'redo' : true });

      return;
    }

    if (rowStep) dispatch({ type: 'draft', draft: direction === 'redo' });
  });

  // The document changed some other way: undo, an edit in the page, cycling under the pointer.
  editor.on('change', ({ label }) => {
    if (state.kind === 'closed' || own) return;
    const model = group();

    if (!model) {
      close();

      return;
    }

    // Undo that leaves the target with nothing but itself (a batch of suggestions taken
    // back) leaves it as it was when it was taken: waiting, with an empty row.
    const traveled = label === 'undo' || label === 'redo';

    if (traveled && !rowStep && model.variants.length === 1) dispatch({ type: 'draft', draft: true });
    const focused = rows().findIndex((row) => row.contains(document.activeElement));
    sync(true);

    if (traveled && rowStep) focusRow(hasDraftRow(state) ? rows().length - 1 : (group()?.active ?? 0));
    else if (focused >= 0) focusRow(Math.min(focused, rows().length - 1));
    rowStep = false;
  });

  // Read mode is just the text: going into it puts the panel away.
  ui.on((_flags, patch) => {
    if (patch.read === true) close();
  });

  commands.register('alternatives', () => {
    if (state.kind !== 'closed') {
      close();

      return;
    }

    open();
  });

  return {
    open,
    close,
    isOpen: () => state.kind !== 'closed',
    /** The id of the group the panel is working on, or null. */
    target: targetVid,
    /** The panel's machine as it stands (doc/panel-state.ts), for tests. */
    state: () => state,

    /** What the AI feature does to the list. */
    ai: {
      /** `ask(vid)` is called when a row asks for suggestions, `cancel()` when that is called off. */
      on(ask: (vid: string) => void, cancel: () => void) {
        hooks = { ask, cancel };
      },
      /** Makes the empty row ask, as if `??` had been typed in it. */
      begin() {
        if (state.kind !== 'browsing') return false;
        beginAsk(null);

        return true;
      },
      /** A suggestion has come. It shows as a row, though it is not a variant until the batch is in. */
      arrive(text: string) {
        if (state.kind !== 'asking') return;
        dispatch({ type: 'arrive', text });
        sync();
      },
      /** The answer is complete: `commit` puts the batch in the document, the asking row goes, and the caret returns to the active row. */
      finish(commit: () => void) {
        if (state.kind !== 'asking') return;
        dispatch({ type: 'finish' });
        quietly(commit);
        sync(true);
        focusRow(group()?.active ?? 0);
      },
      /** It did not work: nothing changes, the row shakes, and the reason shows for a few seconds. */
      fail(reason: string) {
        // Only an asking row fails: once the panel has left asking (an undo, a cancel), a
        // late failure has nothing to write `??` on (B1).
        if (state.kind !== 'asking') return;
        dispatch({ type: 'fail', reason });
        sync();
        const row = lastRow();

        if (!row) return;
        textOf(row).textContent = '??';
        row.classList.add('shake');
        caretToEnd(textOf(row));
        showHint(reason, true);
      },
      /** Calls the asking off from outside (its context changed): the row waits empty again. */
      cancel() {
        if (state.kind !== 'asking') return false;
        const focused = list.contains(document.activeElement);
        dispatch({ type: 'cancel' });
        sync(true);

        if (focused) focusRow(rows().length - 1);

        return true;
      },
    },
  };
}
