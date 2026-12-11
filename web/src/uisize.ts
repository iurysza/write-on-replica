import { isString } from './types/json.ts';
import type { Incoming } from './types/json.ts';

export type UISizeId = 'small' | 'usual' | 'large';

export interface UISize {
  readonly id: UISizeId;
  readonly label: string;
  readonly scale: number;
}

export const USUAL: UISizeId = 'usual';

export const SIZES: readonly UISize[] = [
  { id: 'small', label: 'Small', scale: 0.88 },
  { id: 'usual', label: 'Default', scale: 1 },
  { id: 'large', label: 'Large', scale: 1.18 },
];

const BY_ID = new Map<string, UISize>(SIZES.map((entry) => [entry.id, entry]));

export function uiSizeFrom(value: Incoming): UISizeId {
  if (!isString(value)) return USUAL;

  if (value === 'default') return USUAL;

  return BY_ID.get(value)?.id ?? USUAL;
}

export function cssScaleOf(value: Incoming): string | null {
  const id = uiSizeFrom(value);

  return id === USUAL ? null : String(scaleOf(id));
}

export function scaleOf(value: Incoming): number {
  return BY_ID.get(uiSizeFrom(value))?.scale ?? 1;
}
