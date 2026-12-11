// AI alternatives (design spec 6.6). A row of `??` in the panel asks the model for other
// ways to say the target, in the context of its paragraph. The marks dance while it
// thinks, for at least 750 ms; the suggestions then arrive one after another and go into
// the document together, as one step to undo. If it fails, nothing changes.
//
// When all the suggestions asked for are in, the app stops listening: some models go on
// writing until they run out of room. An answer that breaks off still gives the lines that
// came whole.

import { textOf, locateGroup } from '../doc/blocks.ts';
import { IDLE, transitionAIAlts, checkAIAltsState, contextFor } from '../doc/ai-alts-state.ts';
import { alternativesRequest } from '../ai/prompts.ts';
import { LineStream, suggestionFilter } from '../ai/parse.ts';

const MIN_DANCE_MS = 750;
const BETWEEN_MS = 140; // from one suggestion's arrival to the next

export function initAIAlternatives({ editor, panel, alternatives, ai, commands, keys }) {
  // Where the asking is (doc/ai-alts-state.js): idle, streaming one request, or sealed.
  let state = IDLE;
  // The live request's own handles: its stream and the timer that shows the next suggestion.
  let live = null; // { id, stream, timer, began }
  let serial = 0;
  // The command was asked for from the text in a mode where typing is not writing (Vim's
  // normal or visual mode): when the batch is in, the panel closes and the caret is back on
  // the group, so that Tab goes through what came.
  let returning = false;

  function dispatch(event) {
    const result = transitionAIAlts(state, event);
    state = result.state;
    checkAIAltsState(state);
    for (const effect of result.effects) run(effect);
  }

  function run(effect) {
    switch (effect.type) {
      case 'cancel':
        if (live) {
          live.stream?.cancel();
          // Still streaming this request: all that was asked for is in, and what came is
          // still shown one at a time. Otherwise the request is over.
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
        panel.ai.cancel?.();
        break;
      case 'commit': {
        live = null;
        const { vid, texts } = effect;
        panel.ai.finish(() => alternatives.addMany(vid, texts, { ai: true }));
        if (effect.returning && panel.target() === vid) {
          panel.close();
          if (!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
            const mark = document.querySelector(`#decor .mark[data-vid="${CSS.escape(vid)}"]`);
            mark?.animate([{ opacity: 0.35 }, { opacity: 1 }], { duration: 220, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' });
          }
        }
        break;
      }
    }
  }

  function stop() {
    dispatch({ type: 'stop' });
  }

  function ask(vid) {
    stop();
    if (state.kind === 'sealed') return;
    const group = editor.groups[vid];
    const where = locateGroup(editor.blocks, vid);
    if (!group || !where) return;
    const request = alternativesRequest({ scope: group.scope, paragraph: textOf(editor.blocks[where.block]), start: where.start, end: where.end, existing: group.variants });
    // Nothing the model sends is taken as given: lines are cleaned, repeats and extras dropped.
    const accept = suggestionFilter({ existing: group.variants, count: request.count, scope: group.scope });
    const lines = new LineStream();
    const id = ++serial;
    const mine = { id, stream: null, timer: 0, began: performance.now() };
    live = mine;
    dispatch({ type: 'start', id, vid, returning, context: contextFor(editor.blocks, vid) });
    returning = false;

    const take = (found) => {
      const texts = [];
      for (const line of found) {
        const text = accept(line);
        if (text) texts.push(text);
      }
      dispatch({ type: 'accept', id, texts, count: request.count });
    };
    const step = () => {
      mine.timer = 0;
      if (live !== mine) return;
      dispatch({ type: 'step', id });
      if (live === mine && state.kind === 'streaming' && state.id === id && (state.waiting.length || state.ended)) {
        mine.timer = setTimeout(step, BETWEEN_MS);
      }
    };
    const wake = () => {
      if (live === mine && !mine.timer) mine.timer = setTimeout(step, Math.max(0, MIN_DANCE_MS - (performance.now() - mine.began)));
    };

    mine.stream = ai.start({ messages: request.messages, maxTokens: request.maxTokens, effort: request.effort }, (text) => {
      take(lines.push(text));
      wake();
    });
    mine.stream.done.then(
      () => {
        take(lines.flush());
        dispatch({ type: 'done', id });
        wake();
      },
      (error) => {
        if (error.canceled) return;
        dispatch({ type: 'error', id, message: error.message });
        wake();
      },
    );
  }

  panel.ai.on(ask, stop);

  // While it streams, an edit around the target (or one that takes it away) makes what is
  // coming stale: it is called off and nothing is added (B4). Cycling the target, or the
  // panel's own changes to what it shows, leave its context as it was.
  editor.on('change', () => {
    if (state.kind !== 'streaming') return;
    dispatch({ type: 'edited', context: contextFor(editor.blocks, state.vid) });
  });

  // A closing window: no more suggestions arrive and nothing is added to the document.
  function seal() {
    dispatch({ type: 'seal' });
  }

  // The command opens the panel on the selection or word, or stays on the target it has,
  // and asks at once.
  commands.register('ai-alternatives', () => {
    const fromText = !keys.typing && document.activeElement === editor.root;
    if (!(panel.open() || panel.isOpen())) return;
    returning = fromText;
    if (!panel.ai.begin()) returning = false;
  });

  return { stop, seal, state: () => state };
}
