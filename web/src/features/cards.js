// Modal cards over the page: Keyboard Shortcuts and The Lab guide.

import { createOverlays } from '../doc/overlays.js';

const el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};

function makeHeader(titleText, onClose) {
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

function shortcutsCard(keys, { header }) {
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

export function createCards({ editor, keys, ui = null, overlays = createOverlays() }) {
  const card = document.getElementById('card');
  const scrim = document.getElementById('scrim');
  let showing = null;

  /**
   * Puts the card away. The text gets the keyboard back only when nothing else is still
   * over it: never the editor behind the source view or the palette (C3).
   */
  function close({ focus = true } = {}) {
    if (!showing) return;
    showing = null;
    document.body.classList.remove('is-card');
    overlays.closed('card');
    if (focus && !ui?.get('source') && !ui?.get('palette')) editor.focus();
  }
  // Another overlay opening over a card puts the card away without taking the keyboard.
  overlays.register('card', () => close({ focus: false }));

  const helpers = {
    close: () => close(),
    header: (titleText) => makeHeader(titleText, () => close()),
  };
  const makers = { shortcuts: () => shortcutsCard(keys, helpers) };

  function open(name) {
    // Whatever else is over the page (the palette, the source view, the Lab's menu) goes first (C2, C3).
    overlays.opening({ kind: 'card', name });
    card.replaceChildren(...makers[name](helpers));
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
    /** Adds a kind of card: `make(helpers)` returns its contents. */
    define(name, make) {
      makers[name] = make;
    },
    open,
    close: () => close(),
    /** Opens the card, or closes it if it is the one showing. */
    toggle: (name) => (showing === name ? close() : open(name)),
    showing: () => showing,
  };
}
