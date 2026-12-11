// Overflow (design spec 6.8): a panel down the right of the window for writing that is
// wanted nearby but not in the piece. Its text belongs to the document: it is saved in the
// same file and shares the page's one history. What moves between the two, and how the
// gaps close behind it, is worked out in doc/overflow.ts.

import { stash, takeFromOverflow, placeInPage } from '../doc/overflow.ts';
import { byId, within } from './dom.ts';
import type { Commands } from '../commands.ts';
import type { Editor } from '../editor/editor.ts';
import type { UI } from '../state.ts';
import type { Pos } from '../types/doc.ts';

const EDGE = 110; // how far inside the window a line must be to be clear of the fading edges

export interface Overflow {
  open(): void;
  close(): void;
  isOpen(): boolean;
}

export function createOverflow({ editor, ui, commands }: { editor: Editor; ui: UI; commands: Commands }): Overflow {
  const panel = byId('overflow', HTMLElement);
  const field = within(panel, 'textarea', HTMLTextAreaElement);
  const toggle = byId('toggle-overflow', HTMLElement);
  const scroller = byId('scroll', HTMLElement);
  let caret: Pos | null = null;
  let dragged: { start: number; end: number } | null = null;

  function show(): void {
    const old = field.value;
    const next = editor.overflow;

    if (old === next) return;
    let tail = 0;

    while (tail < old.length && tail < next.length && old[old.length - 1 - tail] === next[next.length - 1 - tail]) tail += 1;
    field.value = next;

    if (document.activeElement === field) field.setSelectionRange(next.length - tail, next.length - tail);
  }

  field.addEventListener('input', () => {
    editor.change(
      'overflow',
      (draft) => {
        draft.overflow = field.value;
      },
      { coalesceKey: 'overflow' },
    );
  });
  field.addEventListener('beforeinput', (event) => {
    if (event.inputType !== 'historyUndo' && event.inputType !== 'historyRedo') return;
    event.preventDefault();
    commands.run(event.inputType === 'historyUndo' ? 'undo' : 'redo');
  });

  editor.on('change', ({ label }) => {
    if (label === 'load') caret = null;
    show();
  });
  editor.on('selection', (selection) => {
    if (selection) caret = selection.end;
  });

  const inSight = (): boolean => ui.get('overflow') && !ui.get('read');

  ui.on(() => {
    toggle.setAttribute('aria-pressed', String(ui.get('overflow')));

    if (!inSight() && document.activeElement === field) editor.focus();
  });

  commands.register('overflow', () => {
    if (ui.get('overflow') && ui.get('read')) ui.set({ read: false });
    else ui.set({ overflow: !ui.get('overflow'), read: false });
  });
  toggle.addEventListener('click', () => commands.run('overflow'));

  commands.register(
    'stash',
    () => {
      const selection = editor.selection();
      editor.change('stash', (draft) => {
        const made = stash(draft.blocks, draft.overflow, selection);

        if (!made) return;
        draft.blocks = made.blocks;
        draft.overflow = made.overflow;
        draft.selection = { start: made.caret };
      });
      ui.set({ overflow: true, read: false });
      field.scrollTop = field.scrollHeight;
    },
    { enabled: () => Boolean(stash(editor.blocks, editor.overflow, editor.selection())) },
  );

  function reveal(index: number): void {
    const box = editor.blockElement(index)?.getBoundingClientRect();

    if (!box) return;

    if (box.bottom > innerHeight - EDGE) scroller.scrollTop += box.bottom - (innerHeight - EDGE);
    else if (box.top < EDGE) scroller.scrollTop -= EDGE - box.top;
  }

  /** Where the caret lands once `use` has moved the words; written from inside the change. */
  interface Landing {
    at: Pos | null;
  }

  function use(start: number, end: number, at: Pos | null): void {
    const taken = takeFromOverflow(editor.overflow, start, end);

    if (!taken) return;
    const landed: Landing = { at: null };
    editor.change('use', (draft) => {
      const placed = placeInPage(draft.blocks, at, taken.text);
      draft.blocks = placed.blocks;
      draft.overflow = taken.overflow;
      landed.at = placed.caret;
    });

    if (!landed.at) return;
    editor.focus();
    editor.select(landed.at);
    reveal(landed.at.block);
  }

  commands.register('use', () => use(field.selectionStart, field.selectionEnd, caret), {
    enabled: () => document.activeElement === field,
    yields: true,
  });

  field.addEventListener('dragstart', () => {
    dragged = field.selectionEnd > field.selectionStart ? { start: field.selectionStart, end: field.selectionEnd } : null;
  });
  field.addEventListener('dragend', () => {
    dragged = null;
  });
  document.addEventListener(
    'drop',
    (event) => {
      if (!dragged || !(event.target instanceof Node) || !editor.root.contains(event.target)) return;
      const { start, end } = dragged;
      dragged = null;
      event.preventDefault();
      event.stopPropagation();
      const at = editor.positionFromPoint(event.clientX, event.clientY);

      if (at) use(start, end, at);
    },
    true,
  );

  show();

  return {
    open: () => ui.set({ overflow: true, read: false }),
    close: () => ui.set({ overflow: false }),
    isOpen: () => ui.get('overflow'),
  };
}
