/** A chord or sequence in its one spelling, as parseKeys gives it: "Ctrl+B", "g g". */
export type Chord = string;

export interface KeymapEntry {
  readonly command: string;
  readonly keys: readonly Chord[];
  readonly label: string;
  readonly feature?: boolean;
  readonly card?: boolean;
  readonly native?: boolean;
  readonly group?: string;
}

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

export interface PaletteExtra {
  command: string;
  label?: string;
  group?: string;
  keys?: Chord | Chord[] | null;
}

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

export interface RankedPaletteItem extends PaletteItem {
  indices: number[];
}
