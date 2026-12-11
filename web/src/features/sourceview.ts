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

export type SourceTab = 'markdown' | 'saved' | 'readable';

const TABS: readonly SourceTab[] = ['markdown', 'saved', 'readable'];
const tabFrom = (value: string | undefined): SourceTab => TABS.find((tab) => tab === value) ?? 'saved';

interface Left {
  view: SourceTab;
  top: number;
  pad: string;
}

type SourceState =
  | { kind: 'closed'; left: Left | null }
  | { kind: 'open'; view: SourceTab; caret: EditorSelection | null; left: Left | null };

export interface SourceViewOptions {
  editor: Editor;
  ui: UI;
  commands: Commands;
  native: Native;
  trimmed?: () => DocState | null;
  overlays?: Overlays;
}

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
  let state: SourceState = { kind: 'closed', left: null };
  let relabel = 0;

  const markdown = (doc: DocState): string => plainText(doc, { withoutGhost: true, markdown: true });

  const text = (): string => {
    const doc = editor.getState();

    if (view === 'markdown') return markdown(trimmed() ?? doc);

    return view === 'readable' ? readable(doc) : serialize(doc);
  };

  function line({ kind, text: content }: FilePart): HTMLDivElement {
    const node = document.createElement('div');
    node.className = kind === 'text' ? 'line' : `line dim ${kind}`;
    node.textContent = content;
    const indent = view === 'readable' && kind === 'meta' ? content.length - content.trimStart().length : 0;

    if (indent) node.style.cssText = `padding-left: ${indent}ch; text-indent: -${indent}ch`;

    return node;
  }

  function show(next: SourceTab, at: Pick<Left, 'top' | 'pad'> | null = null): void {
    view = next;

    for (const tab of tabs) tab.classList.toggle('active', tab.dataset.view === view);
    const doc = editor.getState();
    const cut = view === 'markdown' ? trimmed() : null;
    const piece = view === 'markdown' ? markdown(cut ?? doc) : null;

    const shown: FilePart[] =
      piece === null ? sourceLines(doc, { readable: view === 'readable' }) : piece.split('\n').map((content) => ({ kind: 'text', text: content }));

    body.replaceChildren(...shown.map(line));
    const size = new TextEncoder().encode(piece ?? serialize(doc)).length;
    bytes.textContent = `${size.toLocaleString('en-US')} bytes${cut ? TRIMMED : ''}`;
    fit();
    body.style.paddingTop = at?.pad ?? '';
    body.scrollTop = at?.top ?? 0;
    const recorded = view === 'readable' && !at ? body.querySelector('.meta') : null;

    if (!recorded) return;
    const wanted = recorded.getBoundingClientRect().top - body.getBoundingClientRect().top - ABOVE;
    body.style.paddingTop = `${Math.ceil(wanted) - wanted}px`;
    body.scrollTop = Math.ceil(wanted);
  }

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
    overlays.opening({ kind: 'source' });
    const { left } = state;
    state = { kind: 'open', view, caret: editor.selection(), left };
    ui.set({ source: true, read: false });

    if (left) show(left.view, left);
    else show('markdown');
    body.focus({ preventScroll: true });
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

  document.addEventListener(
    'mousedown',
    (event) => {
      if (state.kind !== 'open' || (event.target instanceof Node && card.contains(event.target)) || closestTo(event.target, '#open-source')) return;
      close();
    },
    true,
  );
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
  ui.on((_flags, patch) => {
    if (patch.read === true) close();
  });
  window.addEventListener('resize', () => {
    if (state.kind === 'open') fit();
  });

  commands.register('source', () => (state.kind === 'open' ? close() : open()));
  byId('open-source', HTMLElement).addEventListener('click', () => commands.run('source'));

  return { open, close, isOpen: () => state.kind === 'open' };
}
