// The state of the interface (not of the document): which mode, which panels. Each flag
// is mirrored as a class on <body> so the stylesheets can follow it.

/** Every interface flag, each mirrored as `is-<name>` on <body>. */
export interface UIFlags {
  read: boolean;
  alternates: boolean;
  panel: boolean;
  overflow: boolean;
  review: boolean;
  lab: boolean;
  source: boolean;
  palette: boolean;
  sound: boolean;
  vim: boolean;
  vimVisualLines: boolean;
}

export type UIFlag = keyof UIFlags;

export type UIPatch = Partial<UIFlags>;

/** Called with the flags as they are now and the change that is being told. */
export type UIListener = (flags: UIFlags, patch: UIPatch) => void;

const flags: UIFlags = {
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

/** Every flag's name, in the order `flags` lists them. */
const FLAG_NAMES = ['read', 'alternates', 'panel', 'overflow', 'review', 'lab', 'source', 'palette', 'sound', 'vim', 'vimVisualLines'] as const satisfies readonly UIFlag[];

/** Fails to type-check when a flag is added to UIFlags and not to FLAG_NAMES. */
export type FlagNamesComplete = [Exclude<UIFlag, (typeof FLAG_NAMES)[number]>] extends [never] ? true : never;

const flagNamesComplete: FlagNamesComplete = true;

void flagNamesComplete;

const listeners = new Set<UIListener>();

// Changes waiting to be told. A listener that sets a flag (review turning Overflow off) does
// not tell the others in the middle of the round: its change is told after it, and every
// listener is given the flags as they are when it is called, never an older copy (S5).
const queue: UIPatch[] = [];
let delivering = false;

function paint(): void {
  if (typeof document === 'undefined') return;

  for (const [name, on] of Object.entries(flags)) document.body.classList.toggle(`is-${name}`, Boolean(on));
}

function deliver(): void {
  if (delivering) return;
  delivering = true;

  try {
    for (let patch = queue.shift(); patch !== undefined; patch = queue.shift()) {
      // A snapshot: a listener added or removed while delivering waits for the next patch.
      for (const listener of Array.from(listeners)) listener({ ...flags }, patch);
    }
  } finally {
    delivering = false;
    queue.length = 0;
  }
}

export const ui = {
  get: <F extends UIFlag>(name: F): UIFlags[F] => flags[name],

  set(patch: UIPatch): void {
    let changed = false;

    for (const name of FLAG_NAMES) {
      const value = patch[name];

      // A flag the patch does not name (or names as undefined) is left as it is.
      if (value === undefined || flags[name] === value) continue;
      flags[name] = value;
      changed = true;
    }

    if (!changed) return;
    paint();
    queue.push(patch);
    deliver();
  },

  toggle(name: UIFlag): void {
    ui.set({ [name]: !flags[name] });
  },

  on(listener: UIListener): () => boolean {
    listeners.add(listener);

    return () => listeners.delete(listener);
  },

  paint,
};

/** The interface flags handle features are given. */
export type UI = typeof ui;
