// Settings fan-out order (M31). The shell stamps every `settings.changed` broadcast with
// `_generation`, the count of settings changes so far. A broadcast older than one already
// taken arrived out of order and is dropped. One with the same generation is taken: the
// shell sends several for one change (the look, then a switch), and the look follows the
// system's light and dark without any change to what is kept.

import { isJsonObject, isNumber, type Incoming, type JsonValue } from '../types/json.ts';

export const GENERATION_KEY = '_generation' as const;

export interface GenerationVerdict {
  accept: boolean;
  current: number;
}

export function acceptSettingsGeneration(current: number, incoming: Incoming): GenerationVerdict {
  const known = Number.isFinite(current) ? current : -Infinity;

  if (!isNumber(incoming) || !Number.isFinite(incoming)) return { accept: true, current: known };

  if (incoming < known) return { accept: false, current: known };

  return { accept: true, current: incoming };
}

export function withoutGeneration(changed: JsonValue): JsonValue {
  if (!isJsonObject(changed)) return changed;
  const { [GENERATION_KEY]: _ignored, ...rest } = changed;

  return rest;
}
