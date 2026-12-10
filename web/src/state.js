// The state of the interface (not of the document): which mode, which panels. Each flag
// is mirrored as a class on <body> so the stylesheets can follow it.

const flags = {
  read: true, // only the text and the word count
  alternates: true, // underlines, dots and margin bars showing
  panel: false, // alternatives panel open
  overflow: false,
  review: false,
  lab: false,
  source: false,
  palette: false,
  sound: true,
  vim: false,
  vimVisualLines: false,
};
const listeners = new Set();
// Changes waiting to be told. A listener that sets a flag (review turning Overflow off) does
// not tell the others in the middle of the round: its change is told after it, and every
// listener is given the flags as they are when it is called, never an older copy (S5).
const queue = [];
let delivering = false;

function paint() {
  if (typeof document === 'undefined') return;
  for (const [name, on] of Object.entries(flags)) document.body.classList.toggle(`is-${name}`, Boolean(on));
}

function deliver() {
  if (delivering) return;
  delivering = true;
  try {
    while (queue.length) {
      const patch = queue.shift();
      for (const listener of [...listeners]) listener({ ...flags }, patch);
    }
  } finally {
    delivering = false;
    queue.length = 0;
  }
}

export const ui = {
  get: (name) => flags[name],

  set(patch) {
    let changed = false;
    for (const [name, value] of Object.entries(patch)) {
      if (flags[name] === value) continue;
      flags[name] = value;
      changed = true;
    }
    if (!changed) return;
    paint();
    queue.push(patch);
    deliver();
  },

  toggle(name) {
    ui.set({ [name]: !flags[name] });
  },

  on(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },

  paint,
};
