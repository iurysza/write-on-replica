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
  ShellReply,
  ShellRequestName,
} from './types/bridge.ts';
import { isJsonObject, parseJson, type JsonObject, type JsonValue } from './types/json.ts';

type Params<M extends PageToShellMethod> = BridgePageToShell[M]['params'];

type Reply<M extends PageToShellMethod> = BridgePageToShell[M]['reply'];

/** A method's params: optional when it declares them optional. */
type CallArgs<M extends PageToShellMethod> = undefined extends Params<M> ? [params?: Params<M>] : [params: Params<M>];

type Listener<E extends ShellEventName> = (payload: BridgeShellEvents[E]) => void;

type Answer<Q extends ShellRequestName> = (
  params: BridgeShellRequests[Q]['params'],
) => BridgeShellRequests[Q]['reply'] | Promise<BridgeShellRequests[Q]['reply']>;

/** How the browser shim answers one method: what the shell would, from the same params. */
type ShimAnswer<M extends PageToShellMethod> = (params: Params<M>) => Reply<M> | Promise<Reply<M>>;

type Shim = { [M in PageToShellMethod]?: ShimAnswer<M> };

/** Each event's listeners, under its own name, so each set holds listeners of its own payload. */
type ListenerTable = { [E in ShellEventName]: Set<Listener<E>> };

/** An answer as the shell's door calls it: with the JSON the shell sent. */
type DoorAnswer = (params: JsonObject) => ShellReply | Promise<ShellReply>;

const handler = globalThis.webkit?.messageHandlers?.writeon;

const listeners: ListenerTable = {
  'ai.delta': new Set(),
  'ai.done': new Set(),
  'ai.error': new Set(),
  'doc.autosaved': new Set(),
  'draft.opened': new Set(),
  'file.opened': new Set(),
  'keys.changed': new Set(),
  'menu.command': new Set(),
  'settings.changed': new Set(),
};

const answers = new Map<string, DoorAnswer>();

const SETTINGS = 'write_on.settings';

const stored = (): InterfaceSettings => {
  try {
    const raw = localStorage.getItem(SETTINGS);
    const kept = raw ? parseJson(raw) : null;

    // SAFETY: only `settings.set` below writes this key, always with a JSON of InterfaceSettings.
    return isJsonObject(kept) ? (kept as InterfaceSettings) : {};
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
  async call<M extends PageToShellMethod>(method: M, ...args: CallArgs<M>): Promise<Reply<M>> {
    const [params] = args;

    if (handler) {
      try {
        const reply = await handler.postMessage({ method, params: params ?? {} });

        // SAFETY: the shell answers `method` with the reply its handler declares (bridge.ts,
        // kept in step with the Swift handlers by scripts/lint.mjs).
        return reply as Reply<M>;
      } catch (reason) {
        throw reason instanceof Error ? reason : new Error(String(reason));
      }
    }

    const answer: ShimAnswer<M> | undefined = shim[method];

    if (!answer) throw new Error(`unknown bridge method: ${method}`);

    // SAFETY: a method whose params are optional is answered as if sent `{}`, as the shell is.
    return answer(params ?? ({} as Params<M>));
  },

  /** Listen for an event pushed by the shell. Returns a function that stops listening. */
  on<E extends ShellEventName>(event: E, listener: Listener<E>): () => void {
    const set: Set<Listener<E>> = listeners[event];

    set.add(listener);

    return () => set.delete(listener);
  },

  /** Says how to answer a question the shell may ask (`Bridge.ask` there). */
  answer<Q extends ShellRequestName>(question: Q, reply: Answer<Q>): void {
    // The shell's params are JSON; each question's params type names the fields it reads,
    // every one of them `Incoming`, so the JSON object is read through it.
    answers.set(question, (params) => reply(params));
  },
};

/** The bridge handle features are given. */
export type Native = typeof native;

// The newest settings broadcast taken (M31): one that arrives after a newer one is dropped,
// and no listener ever sees the generation it came with.
let settingsGeneration = -Infinity;

/** The generation of the newest `settings.changed` the page has taken. */
export const lastSettingsGeneration = (): number => settingsGeneration;

/** Hands an event's payload to its listeners. */
function deliver<E extends ShellEventName>(event: E, payload: BridgeShellEvents[E]): void {
  const set: Set<Listener<E>> = listeners[event];

  for (const listener of set) listener(payload);
}

/** Whether a name the shell sent is one of the page's events. */
const isEventName = (event: string): event is ShellEventName => Object.hasOwn(listeners, event);

// The shell's way in. Names and payloads come from Swift as JSON.
globalThis.__writeon = {
  emit(event: string, payload: JsonValue) {
    if (!isEventName(event)) return;
    let delivered = payload;

    if (event === 'settings.changed' && isJsonObject(payload)) {
      const { accept, current } = acceptSettingsGeneration(settingsGeneration, payload._generation);

      if (!accept) return;
      settingsGeneration = current;
      delivered = withoutGeneration(payload);
    }

    // SAFETY: the shell emits each event with the payload bridge.ts declares for it
    // (BridgeShellEvents, kept in step with the Swift emitters by scripts/lint.mjs).
    deliver(event, delivered as BridgeShellEvents[typeof event]);
  },
  async answer(question: string, params?: JsonObject) {
    const reply = answers.get(question);

    if (!reply) throw new Error(`the page has no answer for: ${question}`);

    return (await reply(params ?? {})) ?? null;
  },
};
