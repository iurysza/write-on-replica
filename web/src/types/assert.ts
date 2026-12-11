// Exhaustiveness for discriminated unions. Called in the `default` of a switch over every
// tag of a union: if a tag is added and not handled, the call no longer type-checks. At run
// time, a value that slipped past the types (a malformed event from the page) throws.

import { isJsonObject, type Incoming } from './json.ts';

/** What slipped past the types came from outside (JSON): name it by its tag when it has one. */
const tagOf = (seen: Incoming): Incoming => (isJsonObject(seen) ? (seen.type ?? seen.kind) : seen);

export function assertNever(value: never, context = 'unexpected value'): never {
  throw new Error(`${context}: ${String(tagOf(value))}`);
}
