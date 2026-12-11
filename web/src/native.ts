// The page's only door to the shell. Inside the app every call goes over the bridge;
// in an ordinary browser a small shim answers instead, so the page can be developed
// without the app.

import { acceptSettingsGeneration, withoutGeneration } from './doc/settings-generation.ts';
import type {
  BridgePageToShell,
  BridgeShellEvents,
  BridgeShellRequests,
  InterfaceSettings,
  PageToShellMethod,
  ShellEventName,
  ShellRequestName,
} from './types/bridge.ts';

type Params<M extends PageToShellMethod> = BridgePageToShell[M]['params'];

type Reply<M extends PageToShellMethod> = BridgePageToShell[M]['reply'];

type Listener<E extends ShellEventName> = (payload: BridgeShellEvents[E]) => void;

type Answer<Q extends ShellRequestName> = (
  params: BridgeShellRequests[Q]['params'],
) => BridgeShellRequests[Q]['reply'] | Promise<BridgeShellRequests[Q]['reply']>;

/** How the browser shim answers one method: what the shell would, from the same params. */
type ShimAnswer<M extends PageToShellMethod> = (params: NonNullable<Params<M>>) => Reply<M> | Promise<Reply<M>>;

type Shim = { [M in PageToShellMethod]?: ShimAnswer<M> };

const handler = globalThis.webkit?.messageHandlers?.writeon;

// Keyed by name, so one map holds listeners of every event. Each set only ever holds
// listeners for its own key; `on` and `emit` are where that is kept.
const listeners = new Map<ShellEventName, Set<(payload: unknown) => void>>();
const answers = new Map<ShellRequestName, (params: unknown) => unknown>();

const SETTINGS = 'write_on.settings';

const stored = (): InterfaceSettings => {
  try {
    const raw = localStorage.getItem(SETTINGS);

    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
};

const shim: Shim = {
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

  /** Ask the shell to do something. Rejects with an Error carrying the shell's message. */
  async call<M extends PageToShellMethod>(method: M, params: Params<M> = {} as NonNullable<Params<M>>): Promise<Reply<M>> {
    if (handler) {
      try {
        // The shell answers with the reply its handler for `method` declares (bridge.ts).
        return (await handler.postMessage({ method, params: params as Record<string, unknown> })) as Reply<M>;
      } catch (reason) {
        throw reason instanceof Error ? reason : new Error(String(reason));
      }
    }

    const answer = shim[method] as ShimAnswer<M> | undefined;

    if (!answer) throw new Error(`unknown bridge method: ${method}`);

    return answer(params as NonNullable<Params<M>>);
  },

  /** Listen for an event pushed by the shell. Returns a function that stops listening. */
  on<E extends ShellEventName>(event: E, listener: Listener<E>): () => void {
    let set = listeners.get(event);

    if (!set) listeners.set(event, (set = new Set()));
    // Stored under its own event's name, so it is only ever handed that event's payload.
    const stored = listener as (payload: unknown) => void;
    set.add(stored);

    return () => listeners.get(event)?.delete(stored);
  },

  /** Says how to answer a question the shell may ask (`Bridge.ask` there). */
  answer<Q extends ShellRequestName>(question: Q, reply: Answer<Q>): void {
    answers.set(question, reply as (params: unknown) => unknown);
  },

  /** Lets the browser shim answer more methods (used by features as they arrive). */
  provide<M extends PageToShellMethod>(method: M, answer: ShimAnswer<M>): void {
    (shim as Record<M, ShimAnswer<M>>)[method] = answer;
  },
};

/** The bridge handle features are given. */
export type Native = typeof native;

// The newest settings broadcast taken (M31): one that arrives after a newer one is dropped,
// and no listener ever sees the generation it came with.
let settingsGeneration = -Infinity;

/** The generation of the newest `settings.changed` the page has taken. */
export const lastSettingsGeneration = (): number => settingsGeneration;

// The shell's way in. Names and payloads come from Swift, so they are taken as unknown here.
globalThis.__writeon = {
  emit(event: string, payload: unknown) {
    if (event === 'settings.changed' && payload && typeof payload === 'object') {
      const { accept, current } = acceptSettingsGeneration(settingsGeneration, (payload as { _generation?: unknown })._generation);

      if (!accept) return;
      settingsGeneration = current;
      payload = withoutGeneration(payload);
    }

    for (const listener of listeners.get(event as ShellEventName) ?? []) listener(payload);
  },
  async answer(question: string, params?: Record<string, unknown>) {
    const reply = answers.get(question as ShellRequestName);

    if (!reply) throw new Error(`the page has no answer for: ${question}`);

    return (await reply(params ?? {})) ?? null;
  },
};
