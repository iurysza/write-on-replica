// The page's only door to the shell. Inside the app every call goes over the bridge;
// in an ordinary browser a small shim answers instead, so the page can be developed
// without the app.

import { acceptSettingsGeneration, withoutGeneration } from './doc/settings-generation.js';

/**
 * @typedef {import('./types/bridge.d.ts').BridgePageToShell} BridgePageToShell
 * @typedef {import('./types/bridge.d.ts').BridgeShellEvents} BridgeShellEvents
 * @typedef {import('./types/bridge.d.ts').BridgeShellRequests} BridgeShellRequests
 */

const handler = globalThis.webkit?.messageHandlers?.writeon;
const listeners = new Map();
const answers = new Map();

const SETTINGS = 'write_on.settings';
const stored = () => {
  try {
    const raw = localStorage.getItem(SETTINGS);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
};

/** @type {Record<string, (params: any) => any>} */
const shim = {
  'app.info': () => ({ inApp: false, version: 'browser' }),
  'app.ready': () => null,
  'settings.get': stored,
  'settings.set': (changes) => {
    localStorage.setItem(SETTINGS, JSON.stringify({ ...stored(), ...changes }));
    return null;
  },
  // A stand-in for the AI: a few fixed suggestions, a piece at a time.
  'ai.start': ({ id }) => {
    const pieces = ['first idea\n', 'second ', 'idea\n', 'third idea\n', 'fourth idea\n', 'fifth idea\n'];
    pieces.forEach((text, i) => setTimeout(() => globalThis.__writeon.emit('ai.delta', { id, text }), 150 + i * 90));
    setTimeout(() => globalThis.__writeon.emit('ai.done', { id }), 150 + pieces.length * 90);
    return null;
  },
  'ai.cancel': () => null,
  'ai.model': () => ({ model: null }),
  // A browser has no file of keys, no menu bar to show them in and no shell to ask.
  'keys.get': () => ({ text: null }),
  'keys.resolved': () => null,
  'app.command': () => null,
  'clipboard.write': ({ text }) => navigator.clipboard.writeText(text).then(() => null),
  'browser.open': ({ url }) => {
    window.open(url, '_blank', 'noopener');
    return null;
  },
  // A browser has no files of the app's: the page opens on the welcome piece and stays there.
  'doc.start': () => ({ kind: 'welcome' }),
  'doc.state': () => null,
  'doc.autosave': () => ({ status: 'saved' }),
  'file.open': () => null,
  'file.save': () => ({ saved: false }),
  'scan.capture': () => null,
  'scan.clear': () => null,
  log: ({ level, message }) => {
    (level === 'error' ? console.error : console.log)(message);
    return null;
  },
};

export const native = {
  inApp: Boolean(handler),

  /**
   * Ask the shell to do something. Rejects with an Error carrying the shell's message.
   * @template {keyof BridgePageToShell} M
   * @param {M} method
   * @param {BridgePageToShell[M]['params']} [params]
   * @returns {Promise<BridgePageToShell[M]['reply']>}
   */
  async call(method, params = /** @type {any} */ ({})) {
    if (handler) {
      try {
        return /** @type {any} */ (await handler.postMessage({ method, params: /** @type {any} */ (params) }));
      } catch (reason) {
        throw reason instanceof Error ? reason : new Error(String(reason));
      }
    }
    const answer = shim[method];
    if (!answer) throw new Error(`unknown bridge method: ${method}`);
    return /** @type {any} */ (answer(params));
  },

  /**
   * Listen for an event pushed by the shell. Returns a function that stops listening.
   * @template {keyof BridgeShellEvents} E
   * @param {E} event
   * @param {(payload: BridgeShellEvents[E]) => void} listener
   * @returns {() => void}
   */
  on(event, listener) {
    if (!listeners.has(event)) listeners.set(event, new Set());
    listeners.get(event).add(listener);
    return () => listeners.get(event)?.delete(listener);
  },

  /**
   * Says how to answer a question the shell may ask (`Bridge.ask` there).
   * @template {keyof BridgeShellRequests} Q
   * @param {Q} question
   * @param {(params: BridgeShellRequests[Q]['params']) => BridgeShellRequests[Q]['reply'] | Promise<BridgeShellRequests[Q]['reply']>} reply
   */
  answer(question, reply) {
    answers.set(question, reply);
  },

  /** Lets the browser shim answer more methods (used by features as they arrive). */
  provide(method, answer) {
    shim[method] = answer;
  },
};

// The newest settings broadcast taken (M31): one that arrives after a newer one is dropped,
// and no listener ever sees the generation it came with.
let settingsGeneration = -Infinity;

/** The generation of the newest `settings.changed` the page has taken. */
export const lastSettingsGeneration = () => settingsGeneration;

globalThis.__writeon = {
  emit(event, payload) {
    if (event === 'settings.changed' && payload && typeof payload === 'object') {
      const { accept, current } = acceptSettingsGeneration(settingsGeneration, payload._generation);
      if (!accept) return;
      settingsGeneration = current;
      payload = withoutGeneration(payload);
    }
    for (const listener of listeners.get(event) ?? []) listener(payload);
  },
  async answer(question, params) {
    const reply = answers.get(question);
    if (!reply) throw new Error(`the page has no answer for: ${question}`);
    return (await reply(params ?? {})) ?? null;
  },
};
