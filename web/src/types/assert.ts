// Exhaustiveness for discriminated unions. Called in the `default` of a switch over every
// tag of a union: if a tag is added and not handled, the call no longer type-checks. At run
// time, a value that slipped past the types (a malformed event from the page) throws.

export function assertNever(value: never, context = 'unexpected value'): never {
  const tag = value !== null && typeof value === 'object' ? ((value as { type?: unknown; kind?: unknown }).type ?? (value as { kind?: unknown }).kind) : value;
  throw new Error(`${context}: ${String(tag)}`);
}
