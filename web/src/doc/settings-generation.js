// Settings fan-out order (M31). The shell stamps every `settings.changed` broadcast with
// `_generation`, the count of settings changes so far. A broadcast older than one already
// taken arrived out of order and is dropped. One with the same generation is taken: the
// shell sends several for one change (the look, then a switch), and the look follows the
// system's light and dark without any change to what is kept.

export const GENERATION_KEY = '_generation';

/**
 * Whether a broadcast stamped `incoming` is to be taken, given the newest taken so far.
 * A broadcast with no generation (an older shell, the browser shim) is always taken.
 * @returns {{ accept: boolean, current: number }}
 */
export function acceptSettingsGeneration(current, incoming) {
  const known = Number.isFinite(current) ? current : -Infinity;
  if (!Number.isFinite(incoming)) return { accept: true, current: known };
  if (incoming < known) return { accept: false, current: known };
  return { accept: true, current: incoming };
}

/** The settings in a broadcast, without its generation: never kept, never sent back. */
export function withoutGeneration(changed) {
  if (!changed || typeof changed !== 'object') return changed;
  const { [GENERATION_KEY]: _ignored, ...rest } = changed;
  return rest;
}
