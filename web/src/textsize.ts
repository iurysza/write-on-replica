import { isNumber } from './types/json.ts';
import type { Incoming } from './types/json.ts';

export const USUAL = 20;
export const SMALLEST = 12;
export const LARGEST = 40;
export const STEP = 2;
const USUAL_LINE = 36;

export function sizeFrom(value: Incoming): number {
  if (!isNumber(value) || !Number.isFinite(value)) return USUAL;
  const stepped = USUAL + Math.round((value - USUAL) / STEP) * STEP;

  return Math.min(LARGEST, Math.max(SMALLEST, stepped));
}

export const larger = (size: Incoming): number => sizeFrom(sizeFrom(size) + STEP);
export const smaller = (size: Incoming): number => sizeFrom(sizeFrom(size) - STEP);

export const scaleOf = (size: Incoming): number => sizeFrom(size) / USUAL;

/** The distance between lines. WebKit places line boxes on whole pixels, so it is a whole number. */
export const lineOf = (size: Incoming): number => Math.round(scaleOf(size) * USUAL_LINE);
