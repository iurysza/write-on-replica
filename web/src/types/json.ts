// What crosses a boundary into the page: JSON from a file, localStorage, the model, or a
// message the Swift shell sends. Every such value is a `JsonValue` until a decoder below,
// or a parser built from them, turns it into a domain type. These guards are the one place
// the page asks a raw value what it is; the rest of the code branches on domain values.

/** Any value JSON can hold. */
export type JsonValue = null | boolean | number | string | readonly JsonValue[] | JsonObject;

/** A JSON object: names to JSON values. */
export interface JsonObject {
  readonly [key: string]: JsonValue;
}

/**
 * A value as it arrives from outside the page's types: JSON, or `undefined` when a field is
 * missing. Swift messages and `JSON.parse` results are typed as this, never as `any`.
 */
export type Incoming = JsonValue | undefined;

/** Read JSON text. Throws as `JSON.parse` does. */
export function parseJson(text: string): JsonValue {
  const value: JsonValue = JSON.parse(text);

  return value;
}

/** A string (not a String object). */
export function isString(value: Incoming): value is string {
  return String(value) === value;
}

/** A number, including NaN and the infinities, as `typeof value === 'number'` has it. */
export function isNumber(value: Incoming): value is number {
  return Object.is(Number(value), value);
}

/** `true` or `false`. */
export function isBoolean(value: Incoming): value is boolean {
  return value === true || value === false;
}

/** A JSON object: not null, not an array. */
export function isJsonObject(value: Incoming): value is JsonObject {
  return value !== null && value !== undefined && Object(value) === value && !Array.isArray(value);
}

/** A JSON array. */
export function isJsonArray(value: Incoming): value is readonly JsonValue[] {
  return Array.isArray(value);
}

/** A string, or null when it is anything else. */
export function stringOr(value: Incoming): string | null {
  return isString(value) ? value : null;
}
