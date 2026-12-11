// What crosses a boundary into the page: JSON from a file, localStorage, the model, or a
// message the Swift shell sends. Every such value is a `JsonValue` until a decoder below,
// or a parser built from them, turns it into a domain type. These guards are the one place
// the page asks a raw value what it is; the rest of the code branches on domain values.

export type JsonValue = null | boolean | number | string | readonly JsonValue[] | JsonObject;

export interface JsonObject {
  readonly [key: string]: JsonValue;
}

export type Incoming = JsonValue | undefined;

export function parseJson(text: string): JsonValue {
  const value: JsonValue = JSON.parse(text);

  return value;
}

export function isString(value: Incoming): value is string {
  return String(value) === value;
}

/** A number, including NaN and the infinities, as `typeof value === 'number'` has it. */
export function isNumber(value: Incoming): value is number {
  return Object.is(Number(value), value);
}

export function isBoolean(value: Incoming): value is boolean {
  return value === true || value === false;
}

export function isJsonObject(value: Incoming): value is JsonObject {
  return value !== null && value !== undefined && Object(value) === value && !Array.isArray(value);
}

export function isJsonArray(value: Incoming): value is readonly JsonValue[] {
  return Array.isArray(value);
}

export function stringOr(value: Incoming): string | null {
  return isString(value) ? value : null;
}
