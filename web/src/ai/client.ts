// The page's side of an AI request. The shell does the asking (it holds the key); the page
// starts a request over the bridge and receives the answer as events, a piece at a time:
//
//   page  -> shell   ai.start  { id, messages, maxTokens, effort, schema? }
//   shell -> page    ai.delta  { id, text }      as the answer streams
//                    ai.done   { id }
//                    ai.error  { id, message, cutShort }   one line a person can read;
//                              cutShort if the answer ran out of room after it began
//   page  -> shell   ai.cancel { id }
//   page  -> shell   ai.model  {} -> { model }   the name of the model in force

import type { AIRequest } from './prompts.ts';
import type { AIStartParams, BridgePageToShell, BridgeShellEvents, PageToShellMethod, ShellEventName } from '../types/bridge.ts';

/**
 * The bridge the client needs: the page's `native` object (native.ts), described by its
 * shape so this module stays free of the shell.
 */
export interface AINative {
  call<M extends PageToShellMethod>(method: M, params?: BridgePageToShell[M]['params']): Promise<BridgePageToShell[M]['reply']>;
  on<E extends ShellEventName>(event: E, listener: (payload: BridgeShellEvents[E]) => void): () => void;
}

interface LiveRequest {
  onText: (text: string) => void;
  resolve: () => void;
  reject: (reason: unknown) => void;
}

/** A request under way. */
export interface AIRequestHandle {
  done: Promise<void>;
  cancel: () => void;
}

export interface AIClient {
  model: () => Promise<string | null>;
  start: (request: AIRequest, onText: (text: string) => void) => AIRequestHandle;
  cancelAll: () => void;
}

export function createAIClient(native: AINative): AIClient {
  const live = new Map<string, LiveRequest>(); // id -> { onText, resolve, reject }
  let serial = 0;

  const settle = (id: string, how: (request: LiveRequest) => void): void => {
    const request = live.get(id);

    if (!request) return;
    live.delete(id);
    how(request);
  };

  const cancel = (id: string): void => {
    if (!live.has(id)) return;
    settle(id, (r) => r.reject(Object.assign(new Error('canceled'), { canceled: true })));
    native.call('ai.cancel', { id }).catch(() => {});
  };

  native.on('ai.delta', ({ id, text }) => live.get(id)?.onText(text));
  native.on('ai.done', ({ id }) => settle(id, (request) => request.resolve()));
  native.on('ai.error', ({ id, message, cutShort }) => settle(id, (request) => request.reject(Object.assign(new Error(message), { cutShort: Boolean(cutShort) }))));

  return {
    /** The name of the model a request goes to now, or null if the shell cannot say. */
    model: () => native.call('ai.model').then((reply) => reply?.model ?? null, () => null),

    /**
     * Starts a request. `onText` is called with each piece of the answer as it comes.
     * `done` rejects with a reason to show, or with an error whose `canceled` is true if the
     * request was called off. The reason's `cutShort` is true if the answer ran out of room
     * after it began.
     */
    start(request, onText) {
      serial += 1;
      const id = `ai${serial}`;
      const done = new Promise<void>((resolve, reject) => live.set(id, { onText, resolve, reject }));
      const params: AIStartParams = { id, ...request };
      native.call('ai.start', params).catch((error) => settle(id, (r) => r.reject(error)));

      return {
        done,
        cancel() {
          cancel(id);
        },
      };
    },

    /** Calls off every request under way, as if each had been canceled (a closing window). */
    cancelAll() {
      for (const id of [...live.keys()]) cancel(id);
    },
  };
}
