// The source view (design spec 6.11): the piece and its file, in a card over the page.
// "Markdown" is the piece as it reads now, to take elsewhere: the version of each thing
// that is showing, with nothing ghosted, nothing from Overflow and none of what the file
// keeps for this app. While a trim is out, the tab also leaves out the words that the trim
// fades, and says so. "As saved" is exactly what Save writes; "Readable" lays the recorded
// state out for a person and jumps to it. It is for reading: nothing in it changes the
// document. (The clip's card has the last two tabs. The first is this replica's own.)

import { serialize, readable, sourceLines, plainText } from '../doc/format.ts';
import type { FilePart } from '../doc/format.ts';
import { createOverlays } from '../doc/overlays.ts';
import { byId, closestTo, within } from './dom.ts';
import type { Commands } from '../commands.ts';
import type { Overlays } from '../doc/overlays.ts';
import type { Editor, EditorSelection } from '../editor/editor.ts';
import type { Native } from '../native.ts';
import type { UI } from '../state.ts';
import type { DocState } from '../types/doc.ts';

const ABOVE = 7.7; // how far below the top of the view the jump to the recorded state leaves it
const COPIED_MS = 1500;
const TRIMMED = ' · with the trim’s cuts made';

/** The tabs of the card (data-view in web/index.html). */
export type SourceTab = 'markdown' | 'saved' | 'readable';

const TABS: readonly SourceTab[] = ['markdown', 'saved', 'readable'];
const tabFrom = (value: string | undefined): SourceTab => TABS.find((tab) => tab === value) ?? 'saved';

/** Where the card was left: the tab, how far down it was scrolled and the pad above the text. */
interface Left {
  view: SourceTab;
  top: number;
  pad: string;
}

/**
 * `left` is from the last closing, null for a document not yet looked at; `caret` is the
 * page's selection, given back on closing.
 */
type SourceState =
  | { kind: 'closed'; left: Left | null }
  | { kind: 'open'; view: SourceTab; caret: EditorSelection | null; left: Left | null };

export interface SourceViewOptions {
  editor: Editor;
  ui: UI;
  commands: Commands;
  native: Native;
  /** The document with the cuts of the trim that is out, or null when no trim is out. */
  trimmed?: () => DocState | null;
  overlays?: Overlays;
}

/** The source view handle. */
export interface SourceView {
  open(): void;
  close(): void;
  isOpen(): boolean;
}

export function createSourceView({ editor, ui, commands, native, trimmed = () => null, overlays = createOverlays() }: SourceViewOptions): SourceView {
  const card = byId('source', HTMLElement);
  const body = within(card, '.body', HTMLElement);
  const tabs = [...card.querySelectorAll<HTMLElement>('.tab')];
  const bytes = within(card, '.bytes', HTMLElement);
  const copy = within(card, '.copy', HTMLElement);
  let view: SourceTab = 'markdown';
  // The card comes back as it was left: on the same tab, at the same place in the file.
  let state: SourceState = { kind: 'closed', left: null };
  let relabel = 0;

  /** The piece as it reads now, as Markdown. Not a file: no line break is added at its end. */
  const markdown = (doc: DocState): string => plainText(doc, { withoutGhost: true, markdown: true });

  /** What the tab that is showing shows, and what Copy copies. */
  const text = (): string => {
    const doc = editor.getState();

    if (view === 'markdown') return markdown(trimmed() ?? doc);

    return view === 'readable' ? readable(doc) : serialize(doc);
  };

  function line({ kind, text: content }: FilePart): HTMLDivElement {
    const node = document.createElement('div');
    node.className = kind === 'text' ? 'line' : `line dim ${kind}`;
    node.textContent = content;
    // A line set in from the margin wraps to its own indent.
    const indent = view === 'readable' && kind === 'meta' ? content.length - content.trimStart().length : 0;

    if (indent) node.style.cssText = `padding-left: ${indent}ch; text-indent: -${indent}ch`;

    return node;
  }

  /**
   * Shows tab `next`. Readable jumps to the recorded state; `at`, if given, is a place to
   * go back to instead (as left on closing).
   */
  function show(next: SourceTab, at: Pick<Left, 'top' | 'pad'> | null = null): void {
    view = next;

    for (const tab of tabs) tab.classList.toggle('active', tab.dataset.view === view);
    const doc = editor.getState();
    const cut = view === 'markdown' ? trimmed() : null;
    const piece = view === 'markdown' ? markdown(cut ?? doc) : null;

    const shown: FilePart[] =
      piece === null ? sourceLines(doc, { readable: view === 'readable' }) : piece.split('\n').map((content) => ({ kind: 'text', text: content }));

    body.replaceChildren(...shown.map(line));
    // The size is the file's, as in the clip, whichever way the file is laid out; on
    // Markdown, which is not the file, it is the size of what is there to copy.
    const size = new TextEncoder().encode(piece ?? serialize(doc)).length;
    bytes.textContent = `${size.toLocaleString('en-US')} bytes${cut ? TRIMMED : ''}`;
    fit();
    body.style.paddingTop = at?.pad ?? '';
    body.scrollTop = at?.top ?? 0;
    const recorded = view === 'readable' && !at ? body.querySelector('.meta') : null;

    if (!recorded) return;
    // Scrolling goes by whole pixels; the rest of the distance is made up above the text.
    const wanted = recorded.getBoundingClientRect().top - body.getBoundingClientRect().top - ABOVE;
    body.style.paddingTop = `${Math.ceil(wanted) - wanted}px`;
    body.scrollTop = Math.ceil(wanted);
  }

  /**
   * Makes each line of the file as tall as its lines of text are in the clip (see the
   * note in styles/popovers.css), whatever number of them it wraps to at this width.
   */
  function fit(): void {
    const style = getComputedStyle(body);
    const set = parseFloat(style.lineHeight);
    const scale = parseFloat(style.getPropertyValue('--ui-scale')) || 1;
    const pitch = parseFloat(style.getPropertyValue('--pitch')) * scale;
    const rows = [...body.children].filter((row) => row instanceof HTMLElement);

    for (const row of rows) row.style.height = '';
    const heights = rows.map((row) => row.offsetHeight);
    rows.forEach((row, i) => {
      row.style.height = `${Math.max(1, Math.round(heights[i] / set)) * pitch}px`;
    });
  }

  function open(): void {
    if (state.kind === 'open') return;
    // Whatever else is over the page (the palette, a card, the Lab's menu) goes first (C2).
    overlays.opening({ kind: 'source' });
    const { left } = state;
    state = { kind: 'open', view, caret: editor.selection(), left };
    ui.set({ source: true, read: false });

    if (left) show(left.view, left);
    else show('markdown');
    body.focus({ preventScroll: true }); // the keys now scroll the file, and none reach the page
  }

  function close(): void {
    if (state.kind !== 'open') return;
    const { caret } = state;
    state = { kind: 'closed', left: { view, top: body.scrollTop, pad: body.style.paddingTop } };
    ui.set({ source: false });
    overlays.closed('source');
    editor.focus();

    if (caret) editor.select(caret.start, caret.end);
  }

  overlays.register('source', () => close());

  for (const tab of tabs) tab.addEventListener('click', () => show(tabFrom(tab.dataset.view)));

  copy.addEventListener('click', async () => {
    try {
      await native.call('clipboard.write', { text: text() });
      copy.textContent = 'Copied';
    } catch {
      copy.textContent = 'Not copied';
    }

    clearTimeout(relabel);
    relabel = setTimeout(() => {
      copy.textContent = 'Copy';
    }, COPIED_MS);
  });
  // The buttons work without taking the keyboard from the text.
  within(card, 'header', HTMLElement).addEventListener('mousedown', (event) => event.preventDefault());

  // A press anywhere off the card puts it away, and is still a press on whatever it landed
  // on: in the clip the Overflow button answers to the pointer with the card up, and one
  // click on it swaps the card for Overflow. (The card's own button is left to open and
  // close it by itself.)
  document.addEventListener(
    'mousedown',
    (event) => {
      if (state.kind !== 'open' || (event.target instanceof Node && card.contains(event.target)) || closestTo(event.target, '#open-source')) return;
      close();
    },
    true,
  );
  // Another document is another file: it is looked at from the top.
  editor.on('change', ({ label }) => {
    if (label === 'load') state = { ...state, left: null };
  });
  window.addEventListener(
    'keydown',
    (event) => {
      if (state.kind !== 'open' || event.isComposing || event.key !== 'Escape') return;
      event.preventDefault();
      event.stopImmediatePropagation();
      close();
    },
    true,
  );
  // Read mode is just the text.
  ui.on((_flags, patch) => {
    if (patch.read === true) close();
  });
  window.addEventListener('resize', () => {
    if (state.kind === 'open') fit(); // the lines wrap differently now
  });

  commands.register('source', () => (state.kind === 'open' ? close() : open()));
  byId('open-source', HTMLElement).addEventListener('click', () => commands.run('source'));

  return { open, close, isOpen: () => state.kind === 'open' };
}
