// An alternative group: one stretch of the document and the versions written for it.
//
//   { scope: 'word' | 'sentence' | 'paragraph', variants: string[], active: number, ai?: string[] }
//
// `variants[active]` is the text showing in the document. `ai` lists the variants that
// came from the AI, by their text; a variant the writer edits no longer matches and so
// counts as theirs. The key is left out when it would be empty, as in the saved file.

import type { Groups, Scope, VariantGroup } from '../types/doc.ts';
import type { Incoming } from '../types/json.ts';
import { isJsonArray, isJsonObject, isNumber, isString } from '../types/json.ts';

export const SCOPES: readonly Scope[] = ['word', 'sentence', 'paragraph'];

export function makeGroup(scope: Scope, text: string): VariantGroup {
  return { scope, variants: [text], active: 0 };
}

function forgetAI(group: VariantGroup, text: string): void {
  if (!group.ai) return;

  if (group.variants.includes(text)) return; // another variant still has this text
  group.ai = group.ai.filter((v) => v !== text);

  if (group.ai.length === 0) delete group.ai;
}

/**
 * Adds a variant. Text is trimmed; empty text and exact duplicates are refused.
 * Returns the new variant's index, or -1 if nothing was added.
 */
export function addVariant(group: VariantGroup, text: string, { ai = false }: { ai?: boolean } = {}): number {
  const value = text.trim();

  if (!value || group.variants.includes(value)) return -1;
  group.variants.push(value);

  if (ai) group.ai = [...(group.ai ?? []), value];

  return group.variants.length - 1;
}

/**
 * Removes a variant. If it was showing, the next one shows instead (the last, when the
 * removed one was last). The text that was active otherwise stays active.
 */
/** What `removeVariant` took out, and the index showing after it. */
export interface RemovedVariant {
  removed: string;
  active: number;
}

export function removeVariant(group: VariantGroup, index: number): RemovedVariant {
  const [removed] = group.variants.splice(index, 1);

  if (index < group.active) group.active -= 1;
  group.active = Math.max(0, Math.min(group.active, group.variants.length - 1));
  forgetAI(group, removed);

  return { removed, active: group.active };
}

export function setVariantText(group: VariantGroup, index: number, text: string): void {
  const previous = group.variants[index];

  if (previous === text) return;
  group.variants[index] = text;
  forgetAI(group, previous);
}

/** Returns whether the active variant changed. */
export function setActive(group: VariantGroup, index: number): boolean {
  if (!Number.isInteger(index) || index < 0 || index >= group.variants.length || index === group.active) return false;
  group.active = index;

  return true;
}

export function isAI(group: VariantGroup, index: number): boolean {
  return group.ai?.includes(group.variants[index]) ?? false;
}

/** The group with its keys in the order the file uses, and no empty `ai`. */
export function tidyGroup(group: VariantGroup): VariantGroup {
  const tidy: VariantGroup = { scope: group.scope, variants: [...group.variants], active: group.active };
  const ai = (group.ai ?? []).filter((v) => group.variants.includes(v));

  if (ai.length) tidy.ai = ai;

  return tidy;
}

export function cloneGroups(groups: Groups): Groups {
  const copy: Groups = {};

  for (const [id, group] of Object.entries(groups)) copy[id] = tidyGroup(group);

  return copy;
}

/** The strings of a JSON array, or null when it is not an array of strings only. */
function stringsOf(value: Incoming): string[] | null {
  if (!isJsonArray(value)) return null;
  const strings = value.filter(isString);

  return strings.length === value.length ? strings : null;
}

/**
 * The group a file records, or null when it is malformed. The file is one someone else may
 * have touched, so each field is checked.
 */
export function readGroup(value: Incoming): VariantGroup | null {
  if (!isJsonObject(value)) return null;
  const scope = SCOPES.find((candidate) => candidate === value.scope);
  const variants = stringsOf(value.variants);
  const active = value.active;
  const ai = value.ai === undefined ? undefined : stringsOf(value.ai);

  if (scope === undefined || variants === null || variants.length === 0 || ai === null) return null;

  if (!isNumber(active) || !Number.isInteger(active) || active < 0 || active >= variants.length) return null;
  const group: VariantGroup = { scope, variants, active };

  if (ai !== undefined) group.ai = ai;

  return group;
}
