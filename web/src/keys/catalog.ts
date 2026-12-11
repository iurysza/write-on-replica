// Builds the live command catalog for Settings ▸ Shortcuts from defaults.js and the active
// keymap so Swift never keeps a hardcoded copy of commands.
//
// Editing keybindings.json, checking reserved keys, and resolving conflicts all live in
// Sources/WriteOn/KeyBindingsEditor.swift (the sole writer of keybindings.json).

import { GLOBAL } from './keymap.ts';
import type { Keymap } from './keymap.ts';
import type { CatalogItem, KeymapEntry } from '../types/keys.ts';

export interface BuildCatalogOptions {
  defaults: readonly KeymapEntry[];
  keymap: Keymap;
  yields?: (command: string) => boolean;
}

/** Settings groups, by command. */
interface CommandGroups {
  readonly [command: string]: string;
}

/** How Settings names a Vim command, and the group it is listed under. */
interface VimMeta {
  label: string;
  group: string;
}

/** Vim command names and groups, by command. */
interface VimMetas {
  readonly [command: string]: VimMeta;
}

const GLOBAL_GROUPS: CommandGroups = {
  bold: 'Writing',
  italic: 'Writing',
  code: 'Writing',
  'heading.1': 'Writing',
  'heading.2': 'Writing',
  'heading.3': 'Writing',
  codeblock: 'Writing',
  quote: 'Writing',
  'list.bullet': 'Writing',
  'list.number': 'Writing',
  ghost: 'Writing',
  undo: 'Writing',
  redo: 'Writing',
  alternatives: 'Alternatives',
  'ai-alternatives': 'Alternatives',
  'alternatives.next': 'Alternatives',
  'alternatives.previous': 'Alternatives',
  alternates: 'Alternatives',
  review: 'Review',
  'review.next': 'Review',
  'review.previous': 'Review',
  'review.apply': 'Review',
  'review.resolve': 'Review',
  stash: 'Overflow & Lab',
  overflow: 'Overflow & Lab',
  use: 'Overflow & Lab',
  lab: 'Overflow & Lab',
  read: 'View',
  source: 'View',
  palette: 'View',
  'view.fontLarger': 'View',
  'view.fontSmaller': 'View',
  'view.fontReset': 'View',
  shortcuts: 'View',
  new: 'File',
  open: 'File',
  save: 'File',
  'save-as': 'File',
  post: 'File',
  settings: 'Window & App',
  close: 'Window & App',
  minimize: 'Window & App',
  quit: 'Window & App',
  'vim.toggle': 'Window & App',
};

const GLOBAL_GROUP_ORDER = ['Writing', 'Alternatives', 'Review', 'Overflow & Lab', 'View', 'File', 'Window & App', 'Other'];

const VIM_META: VimMetas = {
  'vim.toggle': { label: 'Toggle Vim Mode', group: 'Window & App' },
  'vim.normal': { label: 'Return to normal mode', group: 'Mode' },
  'vim.left': { label: 'Move left', group: 'Motions' },
  'vim.down': { label: 'Move down', group: 'Motions' },
  'vim.up': { label: 'Move up', group: 'Motions' },
  'vim.right': { label: 'Move right', group: 'Motions' },
  'vim.wordForward': { label: 'Next word', group: 'Motions' },
  'vim.wordBackward': { label: 'Previous word', group: 'Motions' },
  'vim.wordEnd': { label: 'End of word', group: 'Motions' },
  'vim.lineStart': { label: 'Start of line', group: 'Motions' },
  'vim.firstNonBlank': { label: 'First non-blank character', group: 'Motions' },
  'vim.lineEnd': { label: 'End of line', group: 'Motions' },
  'vim.top': { label: 'Top of document', group: 'Motions' },
  'vim.bottom': { label: 'Bottom of document', group: 'Motions' },
  'vim.insert': { label: 'Insert before caret', group: 'Insert' },
  'vim.append': { label: 'Insert after caret', group: 'Insert' },
  'vim.insertLineStart': { label: 'Insert at start of line', group: 'Insert' },
  'vim.appendLineEnd': { label: 'Insert at end of line', group: 'Insert' },
  'vim.openBelow': { label: 'Open line below', group: 'Insert' },
  'vim.openAbove': { label: 'Open line above', group: 'Insert' },
  'vim.delete': { label: 'Delete', group: 'Operators & edits' },
  'vim.change': { label: 'Change', group: 'Operators & edits' },
  'vim.yank': { label: 'Yank', group: 'Operators & edits' },
  'vim.deleteChar': { label: 'Delete character', group: 'Operators & edits' },
  'vim.putAfter': { label: 'Put after caret', group: 'Operators & edits' },
  'vim.putBefore': { label: 'Put before caret', group: 'Operators & edits' },
  'vim.undo': { label: 'Undo', group: 'Operators & edits' },
  'vim.redo': { label: 'Redo', group: 'Operators & edits' },
  'vim.cancel': { label: 'Cancel pending operator or count', group: 'Operators & edits' },
  'vim.visual': { label: 'Visual selection', group: 'Visual' },
  'vim.visualLine': { label: 'Visual line selection', group: 'Visual' },
  'vim.visualExit': { label: 'Exit visual selection', group: 'Visual' },
};

const MODE_ORDER = [GLOBAL, 'normal', 'visual', 'insert'];

function inferGlobalGroup(entry: { command: string; group?: string | undefined }): string {
  if (entry.group) return entry.group;

  if (GLOBAL_GROUPS[entry.command]) return GLOBAL_GROUPS[entry.command];

  if (entry.command.startsWith('text.')) return 'Writing';

  if (entry.command.startsWith('alternatives.')) return 'Alternatives';

  if (entry.command.startsWith('review.')) return 'Review';

  if (entry.command.startsWith('view.')) return 'View';

  if (entry.command.startsWith('lab.')) return 'Overflow & Lab';

  if (entry.command.startsWith('file.')) return 'File';

  if (entry.command.startsWith('vim.')) return 'Window & App';

  return 'Other';
}

/**
 * Builds the live command catalog from `defaults` (DEFAULTS in defaults.js) and `keymap`.
 * Commands added to defaults.js at runtime appear automatically without copying the list.
 */
export function buildCatalog({ defaults, keymap, yields = () => false }: BuildCatalogOptions): CatalogItem[] {
  const byCommand = new Map(defaults.map((entry) => [entry.command, entry]));
  const items: CatalogItem[] = [];

  const globalSeen = new Set<string>();
  const globalRaw: CatalogItem[] = [];

  for (const entry of defaults) {
    globalSeen.add(entry.command);
    globalRaw.push({
      mode: GLOBAL,
      group: inferGlobalGroup(entry),
      command: entry.command,
      label: entry.label || entry.command,
      defaults: keymap.defaultsFor(entry.command, GLOBAL),
      keys: keymap.keysIn(GLOBAL, entry.command),
      custom: keymap.isOverridden(GLOBAL, entry.command),
      inFile: keymap.hasFileEntry(GLOBAL, entry.command),
      problem: keymap.rowProblem(GLOBAL, entry.command),
      native: Boolean(entry.native),
      yields: Boolean(yields(entry.command)),
    });
  }

  for (const command of keymap.defaultCommands(GLOBAL)) {
    if (globalSeen.has(command)) continue;
    globalSeen.add(command);
    const meta: VimMeta | undefined = VIM_META[command];
    globalRaw.push({
      mode: GLOBAL,
      group: inferGlobalGroup({ command, group: meta?.group }),
      command,
      label: meta?.label || command,
      defaults: keymap.defaultsFor(command, GLOBAL),
      keys: keymap.keysIn(GLOBAL, command),
      custom: keymap.isOverridden(GLOBAL, command),
      inFile: keymap.hasFileEntry(GLOBAL, command),
      problem: keymap.rowProblem(GLOBAL, command),
      native: false,
      yields: Boolean(yields(command)),
    });
  }

  for (const group of GLOBAL_GROUP_ORDER) {
    for (const item of globalRaw) if (item.group === group) items.push(item);
  }

  for (const item of globalRaw) {
    if (!GLOBAL_GROUP_ORDER.includes(item.group)) items.push(item);
  }

  for (const mode of MODE_ORDER) {
    if (mode === GLOBAL) continue;
    const names = keymap.defaultCommands(mode);

    if (!names.length) continue;
    const seenGroups: string[] = [];

    const perMode = names.map((command): CatalogItem => {
      const def = byCommand.get(command);
      const meta: VimMeta | undefined = VIM_META[command];
      const group = meta?.group || (command.startsWith('alternatives.') ? 'Alternatives' : 'Other');

      if (!seenGroups.includes(group)) seenGroups.push(group);

      return {
        mode,
        group,
        command,
        label: meta?.label || def?.label || command,
        defaults: keymap.defaultsFor(command, mode),
        keys: keymap.keysIn(mode, command),
        custom: keymap.isOverridden(mode, command),
        inFile: keymap.hasFileEntry(mode, command),
        problem: keymap.rowProblem(mode, command),
        native: false,
        yields: Boolean(yields(command)),
      };
    });

    for (const group of seenGroups) {
      for (const item of perMode) if (item.group === group) items.push(item);
    }
  }

  return items;
}
