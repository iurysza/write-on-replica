import { byId, closestTo } from './dom.ts';

const ABOVE = 25.5; // from the middle of the control to the middle of the label
const EDGE = { left: 12, right: 21.8 }; // how near the sides of the window a label may come
const INSTANT_WINDOW_MS = 200; // skip entrance animation when sweeping between adjacent controls

interface Note {
  control: HTMLElement;
  text: string;
  ms: number;
  timer: number | undefined;
}

export interface Tooltips {
  say(control: HTMLElement, text: string, ms?: number): void;
}

export function initTooltips(): Tooltips {
  const tip = byId('tooltip', HTMLElement);
  let current: HTMLElement | null = null;
  let note: Note | null = null;
  let lastHiddenAt = 0;

  function show(control: HTMLElement | null, text: string | undefined): void {
    tip.classList.toggle('is-note', Boolean(note));

    if (!control || !text) {
      if (tip.classList.contains('is-showing')) lastHiddenAt = performance.now();
      tip.classList.remove('is-showing');
      delete tip.dataset.instant;

      return;
    }

    const alreadyOpen = tip.classList.contains('is-showing') || performance.now() - lastHiddenAt < INSTANT_WINDOW_MS;

    if (alreadyOpen) tip.dataset.instant = '';
    else delete tip.dataset.instant;
    tip.textContent = text;
    const at = control.getBoundingClientRect();
    const width = tip.offsetWidth;
    const height = tip.offsetHeight;
    const middle = at.top + at.height / 2;
    const left = at.left + at.width / 2 - width / 2;
    const above = middle - ABOVE - height / 2 >= 0;
    const top = above ? middle - ABOVE : middle + ABOVE;
    tip.dataset.side = above ? 'top' : 'bottom';
    tip.style.left = `${Math.max(EDGE.left, Math.min(left, innerWidth - EDGE.right - width))}px`;
    tip.style.top = `${top - height / 2}px`;
    tip.classList.add('is-showing');
  }

  const refresh = (): void => (note ? show(note.control, note.text) : show(current, current?.dataset.tip));

  function attend(control: HTMLElement | null): void {
    if (control === current) return;
    current?.classList.remove('is-hovered');
    current = control;
    current?.classList.add('is-hovered');
    refresh();
  }

  function unsay(): void {
    clearTimeout(note?.timer);
    note = null;
  }

  const count = (said: Note): void => {
    clearTimeout(said.timer);
    said.timer = setTimeout(() => {
      unsay();
      refresh();
    }, said.ms);
  };

  document.addEventListener('mouseover', (event) => attend(closestTo(event.target, '.control')));
  document.documentElement.addEventListener('mouseleave', () => attend(null));
  window.addEventListener('blur', () => {
    attend(null);
    clearTimeout(note?.timer);
  });
  window.addEventListener('focus', () => {
    if (note) count(note);
  });
  document.addEventListener('mousedown', (event) => {
    if (note) {
      unsay();
      refresh();
    }

    // Keep the caret and selection in the text while the chrome is used.
    if (closestTo(event.target, '.control')) event.preventDefault();
  });

  return {
    say(control, text, ms = 4000) {
      unsay();
      const said: Note = { control, text, ms, timer: undefined };
      note = said;

      if (document.hasFocus()) count(said);
      refresh();
    },
  };
}
