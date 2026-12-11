import { isJsonObject, type Incoming } from './json.ts';

const tagOf = (seen: Incoming): Incoming => (isJsonObject(seen) ? (seen.type ?? seen.kind) : seen);

export function assertNever(value: never, context = 'unexpected value'): never {
  throw new Error(`${context}: ${String(tagOf(value))}`);
}
