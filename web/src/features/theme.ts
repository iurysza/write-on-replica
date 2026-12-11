// The colors of the app: the theme chosen in Settings, and whether the window lets what is
// behind it show through. Which theme the window is in is the shell's to say (it knows the
// two that are chosen, and whether the system is in its light or its dark look); the page is
// told its name, reads its file from web/themes and sets its colors on <html>, over those
// of styles/base.css. In the theme the app comes in nothing is set at all: base.css has
// those colors already.
//
// A translucent window has no ground of the page's: the shell paints the theme's ground
// behind the page, as thin as the strength in Settings says.

import { USUAL, PROPERTIES, idFrom, themeFrom, propertiesOf } from '../theme.ts';
import type { Theme, ThemeKind, ThemeProperties } from '../theme.ts';
import type { Native } from '../native.ts';
import type { InterfaceSettings } from '../types/bridge.ts';
import type { JsonValue } from '../types/json.ts';

/** Reads the file of the theme called `id`: a theme (theme.ts), or null if there is none to be had. */
export async function readTheme(id: string): Promise<Theme | null> {
  try {
    const answer = await fetch(`themes/${id}.json`, { cache: 'no-store' });

    if (!answer.ok) return null;
    const raw: JsonValue = await answer.json();

    return themeFrom(raw, id);
  } catch {
    return null;
  }
}

export interface ThemeOptions {
  native: Native;
  /** What the shell says the window is in. */
  saved?: Pick<InterfaceSettings, 'theme' | 'translucent'> | null;
  /** How a theme's file is read. */
  read?: (id: string) => Promise<Theme | null>;
}

/** The theme handle. */
export interface ThemeHandle {
  /** Done when the theme the window opened in has been put on. */
  readonly ready: Promise<void>;
  /** The theme the shell names. */
  readonly chosen: string;
  /** The theme the page is in. */
  readonly shown: string;
  /** Whether that is a light one or a dark one. */
  readonly kind: ThemeKind;
  readonly translucent: boolean;
  /** Calls `listener(id)` when the page is in another theme. Returns a function that stops it. */
  on(listener: (id: string) => void): () => boolean;
}

export function initTheme({ native, saved = {}, read = readTheme }: ThemeOptions): ThemeHandle {
  const root = document.documentElement;
  const listeners = new Set<(id: string) => void>();
  let chosen = USUAL; // what the shell says
  let shown = USUAL; // what the page is in: the same, unless that theme's file cannot be read
  let kind: ThemeKind = 'dark';
  let asked = 0;
  let booted = false;
  let switchTimer = 0;
  // Replaced at once: a Promise runs its executor before the constructor returns.
  let resolveReady: () => void = () => {};

  const ready = new Promise<void>((resolve) => {
    resolveReady = resolve;
  });

  async function show(next: string | undefined): Promise<void> {
    chosen = idFrom(next, USUAL);
    asked += 1;
    const mine = asked;
    const theme = chosen === USUAL ? null : await read(chosen);

    // Another theme was asked for while this one was being read.
    if (mine !== asked) return;
    const properties: Partial<ThemeProperties> = theme ? propertiesOf(theme) : {};
    const nextShown = theme ? chosen : USUAL;

    if (booted && nextShown !== shown) {
      root.classList.add('is-theme-switching');
      clearTimeout(switchTimer);
      switchTimer = setTimeout(() => root.classList.remove('is-theme-switching'), 220);
    }

    for (const name of PROPERTIES) {
      const value = properties[name];

      if (value !== undefined) root.style.setProperty(name, value);
      else root.style.removeProperty(name);
    }

    // The browser's own parts (a scroll bar, the spelling panel's marks) follow.
    root.style.colorScheme = theme ? theme.kind : '';
    const before = shown;
    shown = nextShown;
    kind = theme ? theme.kind : 'dark';
    booted = true;
    resolveReady();

    if (shown !== before) for (const listener of listeners) listener(shown);
  }

  const through = (on: boolean | undefined): boolean => root.classList.toggle('is-translucent', on === true);

  native.on('settings.changed', (changed) => {
    if (changed?.translucent !== undefined) through(changed.translucent);

    if (changed?.theme !== undefined) show(changed.theme);
  });
  through(saved?.translucent);
  show(saved?.theme);

  return {
    ready,
    get chosen() {
      return chosen;
    },
    get shown() {
      return shown;
    },
    get kind() {
      return kind;
    },
    get translucent() {
      return root.classList.contains('is-translucent');
    },
    on(listener) {
      listeners.add(listener);

      return () => listeners.delete(listener);
    },
  };
}
