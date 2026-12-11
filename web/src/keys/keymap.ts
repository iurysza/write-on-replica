// Which keys ask for which command. There is a table of keys for each mode, and one,
// `global`, that holds in every mode. A key is looked up in the table of the mode the
// keyboard is in, then in `global`.
//
// The keys come from two places: the defaults, which the app and its features give, and
// the person's own (keybindings.json), which for each command they name replace the
// default keys of that command. A key of the person's is taken from any default that had it.
//
// Nothing here knows of the page: see features/shortcuts.js for that.

import { parseKeys } from './chord.ts';
import type { Chord } from '../types/keys.ts';
import { isJsonObject } from '../types/json.ts';
import type { Incoming, JsonValue } from '../types/json.ts';

interface ModeTable {
  byKeys: Map<Chord, string>;
  byCommand: Map<string, Chord[]>;
  starts: Map<Chord, Set<string>>;
}

type Prefix = { kind: 'idle' } | { kind: 'prefix'; chord: Chord; mode: string };

export type FeedResult = { command: string } | { pending: Chord } | null;

export type Bindings = Record<string, Chord | readonly Chord[]>;

export const GLOBAL = 'global';

export interface ReservedOwner {
  command: string;
  label: string;
}

export interface ReservedOwners {
  readonly [chord: string]: ReservedOwner;
}

export interface CommandLabels {
  readonly [command: string]: string;
}

export const RESERVED_OWNER: ReservedOwners = {
  'Cmd+Q': { command: 'quit', label: 'Quit' },
  'Cmd+W': { command: 'close', label: 'Close' },
  'Cmd+,': { command: 'settings', label: 'Settings' },
  'Cmd+M': { command: 'minimize', label: 'Minimize' },
};

export const MUST_KEEP_KEY: CommandLabels = {
  quit: 'Quit',
  close: 'Close',
  settings: 'Settings',
  minimize: 'Minimize',
};

export function createKeymap() {
  const defaults = new Map<string, Map<string, Chord[]>>(); // mode -> Map(command -> [keys])
  let own = new Map<string, Map<string, Chord[]>>(); // the same, from the person's file
  let fileEntries = new Map<string, Set<string>>(); // mode -> Set(command) present in the file (including ignored entries)
  let rowProblems = new Map<string, Map<string, string>>(); // mode -> Map(command -> plain problem string)
  let lastDialogProblems: string[] = [];
  let tables = new Map<string, ModeTable>();
  let prefix: Prefix = { kind: 'idle' };

  function build(): void {
    tables = new Map();

    for (const mode of new Set([...defaults.keys(), ...own.keys()])) {
      const mine = own.get(mode) ?? new Map<string, Chord[]>();
      const byKeys = new Map<Chord, string>();

      const claim = (command: string, keys: Chord[]) => {
        for (const key of keys) if (!byKeys.has(key)) byKeys.set(key, command);
      };

      for (const [command, keys] of mine) claim(command, keys);

      for (const [command, keys] of defaults.get(mode) ?? []) if (!mine.has(command)) claim(command, keys);
      const byCommand = new Map<string, Chord[]>();
      const starts = new Map<Chord, Set<string>>();

      for (const [key, command] of byKeys) {
        byCommand.set(command, [...(byCommand.get(command) ?? []), key]);
        const presses = key.split(' ');

        for (let n = 1; n < presses.length; n += 1) {
          const prefix = presses.slice(0, n).join(' ');
          let commands = starts.get(prefix);

          if (!commands) starts.set(prefix, (commands = new Set()));
          commands.add(command);
        }
      }

      tables.set(mode, { byKeys, byCommand, starts });
    }

    prefix = { kind: 'idle' };
  }

  const places = (mode: string): ModeTable[] => (mode === GLOBAL ? [GLOBAL] : [mode, GLOBAL]).map((name) => tables.get(name)).filter((table): table is ModeTable => Boolean(table));

  return {
    addDefaults(mode: string, bindings: Bindings): void {
      let table = defaults.get(mode);

      if (!table) defaults.set(mode, (table = new Map()));

      for (const [command, keys] of Object.entries(bindings)) table.set(command, [keys].flat().map(parseKeys));
      build();
    },

    /**
     * Takes the person's keys: `{ keys: { command: keys }, modes: { mode: { command: keys } } }`,
     * where keys is one ("Ctrl+B"), a list, or null or [] for none. What cannot be used is
     * left out and said in the list that comes back; the rest holds. `config` is the parsed
     * file, so anything; `known` says whether a name is a command, for one that has no default keys.
     */
    configure(config: Incoming, known: (command: string) => boolean = () => false): string[] {
      const problems: string[] = [];
      const guardProblems: string[] = [];
      own = new Map();
      fileEntries = new Map();
      rowProblems = new Map();
      const named = (mode: string, command: string): boolean => [...defaults.values()].some((table) => table.has(command)) || known(command) || (defaults.get(mode)?.has(command) ?? false);

      const take = (mode: string, bindings: Incoming, where: string): void => {
        if (!isJsonObject(bindings)) return void problems.push(`${where} has to be a list of commands and their keys, in { }.`);
        const table = new Map<string, Chord[]>();
        const taken = new Map<Chord, string>();
        const inModeFile = new Set<string>();
        const modeRowProblems = new Map<string, string>();

        for (const [command, value] of Object.entries(bindings)) {
          if (!named(mode, command)) {
            problems.push(`${where}: there is no command "${command}".`);
            continue;
          }

          inModeFile.add(command);
          const written: JsonValue[] = value === null ? [] : [value].flat();
          const parsed: Chord[] = [];
          const syntaxErrors: string[] = [];

          for (const one of written) {
            try {
              parsed.push(parseKeys(one));
            } catch (reason) {
              const msg = reason instanceof Error ? reason.message : String(reason);
              syntaxErrors.push(`${where}, "${command}": ${msg}.`);
            }
          }

          let reservedHit: { chord: string; owner: string } | null = null;

          for (const key of parsed) {
            for (const chord of key.split(' ')) {
              const owned = RESERVED_OWNER[chord];

              if (owned && !(mode === GLOBAL && command === owned.command)) {
                reservedHit = { chord, owner: owned.label };
                break;
              }
            }

            if (reservedHit) break;
          }

          for (const err of syntaxErrors) problems.push(err);

          if (reservedHit) {
            const msg = `${reservedHit.chord} is reserved for ${reservedHit.owner}. Ignored in keybindings.json; default kept.`;
            modeRowProblems.set(command, msg);
            guardProblems.push(`${where}, "${command}": ${msg}`);
            continue;
          }

          const keys: Chord[] = [];

          for (const key of parsed) {
            if (taken.has(key)) problems.push(`${where}: ${key} is given to "${taken.get(key)}" and to "${command}". The first has it.`);
            else if (!keys.includes(key)) keys.push(key);

            if (!taken.has(key)) taken.set(key, command);
          }

          if (mode === GLOBAL && MUST_KEEP_KEY[command] && !keys.length) {
            const msg = `${MUST_KEEP_KEY[command]} must keep a shortcut. Ignored in keybindings.json; default kept.`;
            modeRowProblems.set(command, msg);
            guardProblems.push(`${where}, "${command}": ${msg}`);
            continue;
          }

          if (keys.length || !written.length) table.set(command, keys);
        }

        own.set(mode, table);
        fileEntries.set(mode, inModeFile);

        if (modeRowProblems.size) rowProblems.set(mode, modeRowProblems);
      };

      if (!isJsonObject(config)) problems.push('The file has to be one { } with "keys" in it.');
      else {
        for (const name of Object.keys(config)) if (name !== 'keys' && name !== 'modes') problems.push(`"${name}" is not something the file can say: it has "keys" and "modes".`);

        if ('keys' in config) take(GLOBAL, config.keys, '"keys"');

        if ('modes' in config) {
          if (!isJsonObject(config.modes)) problems.push('"modes" has to be a list of modes, in { }.');
          else for (const [mode, bindings] of Object.entries(config.modes)) take(mode, bindings, `"modes", "${mode}"`);
        }
      }

      build();

      for (const [mode, { byKeys, starts }] of tables) {
        for (const start of starts.keys()) if (byKeys.has(start) && own.get(mode)?.size) problems.push(`${mode}: ${start} is a key of its own ("${byKeys.get(start)}") and the start of a longer one, which it keeps from being reached.`);
      }

      lastDialogProblems = [...problems];

      return [...problems, ...guardProblems];
    },

    feed(mode: string, chord: Chord): FeedResult {
      const tries = prefix.kind === 'prefix' && prefix.mode === mode ? [`${prefix.chord} ${chord}`, chord] : [chord];
      prefix = { kind: 'idle' };

      for (const keys of tries) {
        for (const { byKeys } of places(mode)) {
          const command = byKeys.get(keys);

          if (command !== undefined) return { command };
        }

        if (places(mode).some(({ starts }) => starts.has(keys))) {
          prefix = { kind: 'prefix', chord: keys, mode };

          return { pending: keys };
        }
      }

      return null;
    },

    reset(): void {
      prefix = { kind: 'idle' };
    },

    get pending(): string {
      return prefix.kind === 'prefix' ? prefix.chord : '';
    },

    commandFor(mode: string, keys: Chord): string | null {
      for (const { byKeys } of places(mode)) {
        const command = byKeys.get(keys);

        if (command !== undefined) return command;
      }

      return null;
    },

    completions(mode: string, prefix: Chord): string[] {
      const found = new Set<string>();

      for (const { starts } of places(mode)) {
        for (const command of starts.get(prefix) ?? []) found.add(command);
      }

      return [...found];
    },

    keysFor(command: string, mode: string = GLOBAL): Chord[] {
      return places(mode).flatMap(({ byCommand }) => byCommand.get(command) ?? []);
    },

    keysIn(mode: string, command: string): Chord[] {
      return [...(tables.get(mode)?.byCommand.get(command) ?? [])];
    },

    defaultsFor(command: string, mode: string = GLOBAL): Chord[] {
      return [...(defaults.get(mode)?.get(command) ?? [])];
    },

    isOverridden(mode: string, command: string): boolean {
      return Boolean(own.get(mode)?.has(command));
    },

    hasFileEntry(mode: string, command: string): boolean {
      return Boolean(fileEntries.get(mode)?.has(command));
    },

    rowProblem(mode: string, command: string): string | null {
      return rowProblems.get(mode)?.get(command) ?? null;
    },

    dialogProblems(): string[] {
      return [...lastDialogProblems];
    },

    defaultCommands(mode: string = GLOBAL): string[] {
      return [...(defaults.get(mode)?.keys() ?? [])];
    },

    commands(): string[] {
      return [...new Set([...defaults.values(), ...own.values()].flatMap((table) => [...table.keys()]))];
    },

    modes(): string[] {
      return [...tables.keys()];
    },
  };
}

export type Keymap = ReturnType<typeof createKeymap>;
