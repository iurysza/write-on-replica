// The size of the text of the piece, in px. The app comes with 20px on lines 36px apart
// (design spec 4); a person can make it larger or smaller, a step at a time.

export const USUAL = 20;
export const SMALLEST = 12;
export const LARGEST = 40;
export const STEP = 2;
const USUAL_LINE = 36;

/** A size the app can show: a whole step between the smallest and the largest. Anything else is the usual. */
export function sizeFrom(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return USUAL;
  const stepped = USUAL + Math.round((value - USUAL) / STEP) * STEP;
  return Math.min(LARGEST, Math.max(SMALLEST, stepped));
}

export const larger = (size) => sizeFrom(sizeFrom(size) + STEP);
export const smaller = (size) => sizeFrom(sizeFrom(size) - STEP);

/** How much larger than usual: marks and distances measured at the usual size are multiplied by this. */
export const scaleOf = (size) => sizeFrom(size) / USUAL;

/** The distance between lines. WebKit places line boxes on whole pixels, so it is a whole number. */
export const lineOf = (size) => Math.round(scaleOf(size) * USUAL_LINE);
