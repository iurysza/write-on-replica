// The person's keys as a file: keybindings.json. It is JSON that may have comments in it
// and a comma after the last entry, since it is written by hand.

import type { KeymapEntry } from '../types/keys.ts';
import { isString, parseJson } from '../types/json.ts';
import type { Incoming, JsonValue } from '../types/json.ts';

/** The file as read: whatever JSON it holds (keymap.configure checks its shape), and what was wrong with it. */
export interface ReadConfigResult {
  config: JsonValue;
  problems: string[];
}

/** The text as plain JSON: leading BOM gone, comments blanked out line for line, and trailing commas gone. */
export function plainJSON(text: string): string {
  const source = text.startsWith('\uFEFF') ? text.slice(1) : text;

  const copy = (from: string, write: (from: string, i: number) => [string, number]): string => {
    let out = '';
    let i = 0;

    while (i < from.length) {
      if (from[i] === '"') {
        const start = i;
        i += 1;

        while (i < from.length && from[i] !== '"') i += from[i] === '\\' ? 2 : 1;
        i += 1;
        out += from.slice(start, i);
      } else {
        const [wrote, next] = write(from, i);
        out += wrote;
        i = next;
      }
    }

    return out;
  };

  const uncommented = copy(source, (from, i): [string, number] => {
    if (from.startsWith('//', i)) {
      const end = from.indexOf('\n', i);

      return ['', end < 0 ? from.length : end];
    }

    if (from.startsWith('/*', i)) {
      const end = from.indexOf('*/', i + 2);
      const stop = end < 0 ? from.length : end + 2;

      return [from.slice(i, stop).replace(/[^\n]/g, ' '), stop];
    }

    return [from[i], i + 1];
  });

  return copy(uncommented, (from, i): [string, number] => [from[i] === ',' && /^\s*[}\]]/.test(from.slice(i + 1)) ? '' : from[i], i + 1]);
}

/** Reads the file's text. A file that is not there, or is empty, says nothing. */
export function readConfig(text: Incoming): ReadConfigResult {
  if (!isString(text) || !plainJSON(text).trim()) return { config: {}, problems: [] };

  try {
    const config = parseJson(plainJSON(text));

    return { config, problems: [] };
  } catch (reason) {
    const msg = reason instanceof Error ? reason.message : String(reason);

    return { config: {}, problems: [`The file is not JSON, so none of it is used: ${msg}`] };
  }
}

/**
 * A file to start from: every command with its default keys, each commented out, so that
 * the file changes nothing until a line is changed. `defaults` is [{ command, keys, label }].
 */
export function template(defaults: readonly KeymapEntry[]): string {
  const width = Math.max(...defaults.map(({ command }) => command.length));
  const lines = defaults.map(({ command, keys, label }) => `    // ${`"${command}":`.padEnd(width + 3)} ${JSON.stringify(keys).replaceAll('","', '", "')},${label ? `  // ${label}` : ''}`);

  return `// Write On: your own keys.
//
// To change the keys of a command, take the // off its line and edit the keys.
//   "bold": ["Cmd+B"]         one key
//   "bold": ["Ctrl+B", "F5"]  two keys for the same command
//   "post": []                no key at all
// A key is Ctrl, Cmd, Alt and Shift with a key, joined by +. The keys with names are
// Return, Escape, Tab, Space, Backspace, Delete, Up, Down, Left, Right, Home, End, PageUp,
// PageDown and F1 to F12. A command you leave out keeps the keys it has below.
//
// The file is read when the app opens, and again when you come back to the app. If part
// of it cannot be used the app says which part, and uses the rest.
{
  "keys": {
${lines.join('\n')}
  }
}
`;
}
