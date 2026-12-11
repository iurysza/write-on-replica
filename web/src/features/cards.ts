import { createOverlays } from '../doc/overlays.ts';
import { byId } from './dom.ts';
import type { Overlays } from '../doc/overlays.ts';
import type { Editor } from '../editor/editor.ts';
import type { UI } from '../state.ts';
import type { Keys } from '../types/features.ts';

export interface CardHelpers {
  close(): void;
  header(titleText: string): HTMLElement;
}

export type CardMaker = (helpers: CardHelpers) => Node[];

export interface CardsOptions {
  editor: Pick<Editor, 'focus'>;
  keys: Pick<Keys, 'listed'>;
  ui?: Pick<UI, 'get'> | null;
  overlays?: Overlays;
}

export interface Cards {
  define(name: string, make: CardMaker): void;
  open(name: string): void;
  close(): void;
  toggle(name: string): void;
  showing(): string | null;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);

  if (className) node.className = className;

  if (text !== undefined) node.textContent = text;

  return node;
}

function makeHeader(titleText: string, onClose: () => void): HTMLElement {
  const head = el('header', 'card-head');
  head.append(el('h2', 'title', titleText));
  const closeBtn = el('button', 'card-close');
  closeBtn.type = 'button';
  closeBtn.setAttribute('aria-label', 'Close');
  closeBtn.append(el('kbd', 'kbd', 'Esc'));
  closeBtn.addEventListener('click', onClose);
  head.append(closeBtn);

  return head;
}

function shortcutsCard(keys: Pick<Keys, 'listed'>, { header }: CardHelpers): Node[] {
  const body = el('div', 'card-body');
  const list = el('div', 'list card-group');

  for (const shortcut of keys.listed()) {
    const row = el('div', 'shortcut');
    row.append(el('span', 'label', shortcut.label), el('span', 'keys', shortcut.keys));
    list.append(row);
  }

  const note = el(
    'p',
    'note',
    'Point at underlined text and use arrow keys to cycle alternatives, or Delete to remove. In Vim Normal or Visual mode, use Tab and Shift+Tab.',
  );

  body.append(list, note);

  return [header('Keyboard Shortcuts'), body];
}

export function createCards({ editor, keys, ui = null, overlays = createOverlays() }: CardsOptions): Cards {
  const card = byId('card', HTMLElement);
  const scrim = byId('scrim', HTMLElement);
  let showing: string | null = null;

  function close({ focus = true }: { focus?: boolean } = {}): void {
    if (!showing) return;
    showing = null;
    document.body.classList.remove('is-card');
    overlays.closed('card');

    if (focus && !ui?.get('source') && !ui?.get('palette')) editor.focus();
  }

  overlays.register('card', () => close({ focus: false }));

  const helpers: CardHelpers = {
    close: () => close(),
    header: (titleText) => makeHeader(titleText, () => close()),
  };

  const makers = new Map<string, CardMaker>([['shortcuts', () => shortcutsCard(keys, helpers)]]);

  function open(name: string): void {
    overlays.opening({ kind: 'card', name });
    const make = makers.get(name);

    if (!make) throw new Error(`no card called ${name}`);
    card.replaceChildren(...make(helpers));
    card.dataset.card = name;
    card.scrollTop = 0;
    showing = name;
    document.body.classList.add('is-card');
  }

  scrim.addEventListener('mousedown', (event) => {
    event.preventDefault();
    close();
  });
  window.addEventListener(
    'keydown',
    (event) => {
      if (!showing || event.isComposing || event.key !== 'Escape') return;
      event.preventDefault();
      event.stopImmediatePropagation();
      close();
    },
    true,
  );

  return {
    define(name, make) {
      makers.set(name, make);
    },
    open,
    close: () => close(),
    toggle: (name) => (showing === name ? close() : open(name)),
    showing: () => showing,
  };
}
