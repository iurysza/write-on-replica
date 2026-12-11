// Shapes shared by the keys modules (web/src/keys) and the features that drive them.
// Type-only: imported with `import type`, so Node never loads this file.

/** A chord or sequence in its one spelling, as parseKeys gives it: "Ctrl+B", "g g". */
export type Chord = string;

/** One command the app comes with (DEFAULTS in keys/defaults.ts). */
export interface KeymapEntry {
  readonly command: string;
  readonly keys: readonly Chord[];
  readonly label: string;
  /** Using it turns the tools on, out of read mode. */
  readonly feature?: boolean;
  /** `false`: not in the card that lists the shortcuts. */
  readonly card?: boolean;
  /** The shell does it (a menu item of its own), not the page. */
  readonly native?: boolean;
  readonly group?: string;
}

/** One row of the live command catalog built by keys/catalog.ts. */
export interface CatalogItem {
  mode: string;
  group: string;
  command: string;
  label: string;
  defaults: Chord[];
  keys: Chord[];
  custom: boolean;
  inFile: boolean;
  problem: string | null;
  native: boolean;
  yields: boolean;
}

/** An extra palette entry outside the catalog (the Lab walk-through actions). */
export interface PaletteExtra {
  command: string;
  label?: string;
  group?: string;
  keys?: Chord | Chord[] | null;
}

/** One item of the Command Palette snapshot (keys/palette.ts). */
export interface PaletteItem {
  command: string;
  label: string;
  group: string;
  keys: Chord;
  allKeys: Chord[];
  native: boolean;
  enabled: boolean;
  order: number;
}

/** A palette item as filterPaletteItems gives it back, with the label's matched indices. */
export interface RankedPaletteItem extends PaletteItem {
  indices: number[];
}
