import { textOf, locateGroup } from '../doc/blocks.ts';
import { IDLE, transitionAIAlts, checkAIAltsState, contextFor } from '../doc/ai-alts-state.ts';
import { alternativesRequest } from '../ai/prompts.ts';
import { LineStream, suggestionFilter } from '../ai/parse.ts';
import { assertNever } from '../types/assert.ts';
import type { AIClient, AIRequestHandle } from '../ai/client.ts';
import type { Commands } from '../commands.ts';
import type { Editor } from '../editor/editor.ts';
import type { AIAltsEffect, AIAltsEvent, AIAltsState } from '../types/machines.ts';
import type { Alternatives } from './alternatives.ts';
import type { Panel } from './panel.ts';

export interface AIAlternativesOptions {
  editor: Editor;
  panel: Panel;
  alternatives: Pick<Alternatives, 'addMany'>;
  ai: Pick<AIClient, 'start'>;
  commands: Commands;
}

export interface AIAlternatives {
  stop(): void;
  seal(): void;
  state(): AIAltsState;
}

interface LiveAsk {
  id: number;
  stream: AIRequestHandle | null;
  timer: ReturnType<typeof setTimeout> | 0;
  began: number;
}


const MIN_DANCE_MS = 750;
const BETWEEN_MS = 140;

export function initAIAlternatives({ editor, panel, alternatives, ai, commands }: AIAlternativesOptions): AIAlternatives {
  let state: AIAltsState = IDLE;
  let live: LiveAsk | null = null;
  let serial = 0;

  function dispatch(event: AIAltsEvent): void {
    const result = transitionAIAlts(state, event);
    state = result.state;
    checkAIAltsState(state);

    for (const effect of result.effects) run(effect);
  }

  function run(effect: AIAltsEffect): void {
    switch (effect.type) {
      case 'cancel':
        if (live) {
          live.stream?.cancel();

          if (state.kind !== 'streaming' || state.id !== live.id) {
            clearTimeout(live.timer);
            live = null;
          }
        }

        break;
      case 'show':
        panel.ai.arrive(effect.text);
        break;
      case 'fail':
        live = null;
        panel.ai.fail(effect.message);
        break;
      case 'callOff':
        live = null;
        panel.ai.cancel();
        break;
      case 'commit': {
        live = null;
        const { vid, texts } = effect;
        panel.ai.finish(() => alternatives.addMany(vid, texts, { ai: true }));

        break;
      }

      default:
        assertNever(effect, 'AI alternatives effect');
    }
  }

  function stop(): void {
    dispatch({ type: 'stop' });
  }

  function ask(vid: string): void {
    stop();

    if (state.kind === 'sealed') return;
    const group = editor.groups[vid];
    const where = locateGroup(editor.blocks, vid);

    if (!group || !where) return;
    const request = alternativesRequest({ scope: group.scope, paragraph: textOf(editor.blocks[where.block]), start: where.start, end: where.end, existing: group.variants });
    const accept = suggestionFilter({ existing: group.variants, count: request.count, scope: group.scope });
    const lines = new LineStream();
    const id = ++serial;
    const mine: LiveAsk = { id, stream: null, timer: 0, began: performance.now() };
    live = mine;
    dispatch({ type: 'start', id, vid, context: contextFor(editor.blocks, vid) });

    const take = (found: string[]): void => {
      const texts: string[] = [];

      for (const line of found) {
        const text = accept(line);

        if (text) texts.push(text);
      }

      dispatch({ type: 'accept', id, texts, count: request.count });
    };

    const step = (): void => {
      mine.timer = 0;

      if (live !== mine) return;
      dispatch({ type: 'step', id });

      if (live === mine && state.kind === 'streaming' && state.id === id && (state.waiting.length || state.ended)) {
        mine.timer = setTimeout(step, BETWEEN_MS);
      }
    };

    const wake = (): void => {
      if (live === mine && !mine.timer) mine.timer = setTimeout(step, Math.max(0, MIN_DANCE_MS - (performance.now() - mine.began)));
    };

    const stream = ai.start({ messages: request.messages, maxTokens: request.maxTokens, effort: request.effort }, (text) => {
      take(lines.push(text));
      wake();
    });

    mine.stream = stream;
    stream.done.then(
      () => {
        take(lines.flush());
        dispatch({ type: 'done', id });
        wake();
      },
      (reason) => {
        // The client rejects with an Error (ai/client.ts); `canceled` marks one called off.
        const error = reason instanceof Error ? reason : new Error(String(reason));

        if ('canceled' in error && error.canceled === true) return;
        dispatch({ type: 'error', id, message: error.message });
        wake();
      },
    );
  }

  panel.ai.on(ask, stop);

  editor.on('change', () => {
    if (state.kind !== 'streaming') return;
    dispatch({ type: 'edited', context: contextFor(editor.blocks, state.vid) });
  });

  function seal(): void {
    dispatch({ type: 'seal' });
  }

  // The command opens the panel on the selection or word, or stays on the target it has,
  // and asks at once. The panel stays open once suggestions finish so the writer can review them.
  commands.register('ai-alternatives', () => {
    const ready = document.activeElement === editor.root ? panel.open() || panel.isOpen() : panel.isOpen() || panel.open();

    if (!ready) return;
    panel.ai.begin();
  });

  return { stop, seal, state: () => state };
}
