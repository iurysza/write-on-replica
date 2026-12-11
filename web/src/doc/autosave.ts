// Auto-save scheduling and state machine (pure, no DOM).
//
// Debounces edits so typing stays fast, caps continuous-typing delay with a max-wait timer
// so a hard crash never loses much work, tracks revisions so an in-flight write can never
// clear a newer edit, and keeps file-write failures loud without spamming repeated notes.
//
// The machine is `transitionAutosave(state, event) -> { state, effects, result }`, a pure
// function. `createAutosaveController` is the thin shell around it: it owns the real timers,
// reads the page's text, calls `persist` and reports to `onState`.
//
// State (`kind` is derived from the regions below and always kept in step with them):
//
//   'clean'      idle: no timer armed, no write in flight, no file problem
//   'scheduled'  a debounce and/or max-wait timer is armed
//   'writing'    a `doc.autosave` write is in flight (timers may be armed behind it)
//   'problem'    idle, but the last write to the backing file failed or is held
//   'sealed'     the window is closing and the page handed over its last text: no timer is
//                ever armed again and no new write starts. Absorbing.
//
// Two regions are orthogonal and both live in the state: timers (`timers.debounce`,
// `timers.maxWait`) and the write in flight (`write`, plus `rerun` when a run was asked for
// while it was busy). `checkAutosaveState` rejects combinations that must never exist.

import type {
  AutosaveEffect,
  AutosaveEvent,
  AutosaveKind,
  AutosaveOutcome,
  AutosavePayload,
  AutosaveProblem,
  AutosaveSnapshot,
  AutosaveStartKind,
  AutosaveState,
  AutosaveStatus,
  AutosaveTimer,
} from '../types/machines.ts';
import { assertNever } from '../types/assert.ts';

export type FlushedText = AutosavePayload & { changed: boolean; revision: number };

export type AutosaveResult =
  | { status: 'sealed' | 'queued' | 'clean' }
  | AutosaveOutcome
  | FlushedText
  | null
  | undefined;

export interface AutosaveStep {
  state: AutosaveState;
  effects: AutosaveEffect[];
  result: AutosaveResult;
  with(earlier: AutosaveEffect[]): AutosaveStep;
}

type AutosaveRegions = Omit<AutosaveState, 'kind'> & { kind?: AutosaveKind };

export const AUTOSAVE_DEBOUNCE_MS = 800;
export const AUTOSAVE_MAX_MS = 3000;

export function isBlankText(text: string | null | undefined): boolean {
  return !text || text.trim() === '';
}

export function initialAutosaveState(): AutosaveState {
  return derive({
    kind: 'clean',
    sealed: false,
    revision: 0,
    savedRevision: 0,
    savedText: null,
    initialText: null,
    startKind: 'blank',
    holdFile: false, // a file opened with an unreadable write_on record: disk stays untouched until manual Save
    problem: null, // { status, note } when writing to the backing file failed or is held
    lastNotedStatus: null,
    epoch: 0,
    timers: { debounce: false, maxWait: false },
    write: null,
    rerun: false,
    flush: null,
    flushSerial: 0,
  });
}

function phase(s: Pick<AutosaveState, 'sealed' | 'write' | 'timers' | 'problem'>): AutosaveKind {
  if (s.sealed) return 'sealed';

  if (s.write) return 'writing';

  if (s.timers.debounce || s.timers.maxWait) return 'scheduled';

  if (s.problem) return 'problem';

  return 'clean';
}

function derive(s: AutosaveRegions): AutosaveState {
  return { ...s, kind: phase(s) };
}

export function checkAutosaveState(s: AutosaveState): AutosaveState {
  const fail = (why: string): never => {
    throw new Error(`invalid autosave state: ${why}`);
  };

  if (s.kind !== phase(s)) fail(`kind ${s.kind} but regions say ${phase(s)}`);

  if (s.rerun && !s.write) fail('rerun without a write in flight');

  if (s.sealed && (s.timers.debounce || s.timers.maxWait)) fail('timer armed after seal');

  if (s.sealed && s.rerun) fail('rerun queued after seal');

  if (s.savedRevision > s.revision) fail('saved revision ahead of revision');

  if (s.flush && s.flush.rev > s.revision) fail('flush ahead of revision');

  return s;
}

export function isAutosaveDirty(s: AutosaveState): boolean {
  return Boolean(s.problem) || s.savedText === null || s.revision !== s.savedRevision;
}

const disarmAll = (s: AutosaveState, effects: AutosaveEffect[]): AutosaveState => {
  if (s.timers.debounce) effects.push({ type: 'disarm', timer: 'debounce' });

  if (s.timers.maxWait) effects.push({ type: 'disarm', timer: 'maxWait' });

  return { ...s, timers: { debounce: false, maxWait: false } };
};

const schedule = (s: AutosaveState, effects: AutosaveEffect[]): AutosaveState => {
  if (s.sealed) return s;

  if (s.timers.debounce) effects.push({ type: 'disarm', timer: 'debounce' });
  effects.push({ type: 'arm', timer: 'debounce' });

  if (!s.timers.maxWait) effects.push({ type: 'arm', timer: 'maxWait' });

  return { ...s, timers: { debounce: true, maxWait: true } };
};

function applyOutcome(
  s: AutosaveState,
  outcome: AutosaveOutcome | null | undefined,
  { text, rev }: { text: string; rev: number },
  effects: AutosaveEffect[],
): AutosaveState {
  const status: AutosaveStatus = outcome?.status ?? 'failed';

  if (status === 'superseded') return s;

  if (status === 'saved') {
    const savedRevision = rev === s.revision ? rev : s.savedRevision;
    effects.push({ type: 'state', dirty: rev !== s.revision, status: 'saved', note: null });

    return { ...s, savedText: text, problem: null, lastNotedStatus: null, savedRevision };
  }

  if (status === 'kept') {
    effects.push({ type: 'state', dirty: true, status: 'kept', note: null });

    return { ...s, savedText: null, problem: null };
  }

  const note = outcome?.note ?? null;
  const showNote = note && status !== s.lastNotedStatus ? note : null;
  effects.push({ type: 'state', dirty: true, status, note: showNote });

  return { ...s, problem: { status, note }, lastNotedStatus: showNote ? status : s.lastNotedStatus };
}

function describe(s: AutosaveState, snapshot: AutosaveSnapshot): AutosavePayload {
  const { text, name } = snapshot;

  return {
    text,
    name,
    empty: isBlankText(text),
    pristine: s.startKind === 'welcome' && text === s.initialText,
    holdFile: s.holdFile,
  };
}

export function transitionAutosave(state: AutosaveState, event: AutosaveEvent): AutosaveStep {
  const effects: AutosaveEffect[] = [];
  let s = state;
  let result: AutosaveResult;

  switch (event.type) {
    case 'reset': {
      if (s.sealed) break;
      s = disarmAll(s, effects);
      const dirty = Boolean(event.dirty);
      const revision = s.revision + 1;
      s = {
        ...s,
        epoch: s.epoch + 1,
        startKind: event.kind,
        holdFile: Boolean(event.holdFile),
        initialText: event.text,
        savedText: dirty ? null : event.text,
        problem: event.problem ?? null,
        lastNotedStatus: event.problem?.status ?? null,
        revision,
        savedRevision: dirty ? revision - 1 : revision,
        rerun: false,
        flush: null,
      };
      break;
    }

    case 'edit': {
      s = { ...s, revision: s.revision + 1 };
      s = schedule(s, effects);
      break;
    }

    case 'timer': {
      s = { ...s, timers: { ...s.timers, [event.timer]: false } };

      return transitionAutosave(derive(s), { type: 'run', snapshot: event.snapshot }).with(effects);
    }

    case 'run': {
      s = disarmAll(s, effects);

      if (s.sealed) {
        result = { status: 'sealed' };
        break;
      }

      if (s.write) {
        s = { ...s, rerun: true };
        result = { status: 'queued' };
        break;
      }

      const rev = s.revision;

      // Not writing and not sealed: the controller read a snapshot for this run. Without one
      // there is no text to write; this threw a TypeError before, and still does.
      if (!event.snapshot) throw new TypeError('autosave: run needs a snapshot when not writing or sealed');
      const payload = describe(s, event.snapshot);

      if (!s.problem && s.savedText !== null && payload.text === s.savedText) {
        s = { ...s, savedRevision: rev };
        effects.push({ type: 'state', dirty: false, status: 'clean', note: null });
        result = { status: 'clean' };
        break;
      }

      const write = { rev, epoch: s.epoch, text: payload.text, flushId: s.flush?.id ?? 0 };
      s = { ...s, write };
      effects.push({ type: 'persist', payload: { ...payload, revision: rev }, write });
      break;
    }

    case 'persisted': {
      const { write, outcome } = event;

      if (s.write !== write) break;
      s = { ...s, write: null };

      if (write.epoch === s.epoch) {
        // A flush the shell took at this revision owns the outcome, but only over a write that
        // started before it. A write that started after the flush is newer news and settles it.
        const overlapped = s.flush && s.flush.rev === write.rev && write.flushId < s.flush.id;

        if (!overlapped) {
          if (s.flush && s.flush.rev <= write.rev) s = { ...s, flush: null };
          s = applyOutcome(s, outcome, write, effects);
        }
      }

      // A rerun is served whatever the epoch: an edit to the next document may have asked
      // meanwhile. Newer revisions only count within the same document.
      const newer = write.epoch === s.epoch && s.revision > write.rev && !s.timers.debounce;

      if (s.rerun || newer) {
        s = { ...s, rerun: false };
        s = schedule(s, effects);
      }

      result = outcome;
      break;
    }

    case 'prepareFlush': {
      s = disarmAll(s, effects);
      const rev = s.revision;
      const payload = describe(s, event.snapshot);
      const changed = Boolean(s.problem) || s.savedText === null || payload.text !== s.savedText || rev !== s.savedRevision;
      const id = s.flushSerial + 1;
      s = { ...s, flushSerial: id, flush: { rev, text: payload.text, id } };

      if (event.seal === true) s = { ...s, sealed: true, rerun: false };
      // Not sealing: a rerun asked for during a write in flight stays asked for. If the shell
      // never acknowledges this flush (its 3 s timeout), the rerun still writes the text.
      result = { ...payload, changed, revision: rev };
      break;
    }

    case 'flushed': {
      const { outcome } = event;

      if (!s.flush || outcome?.revision !== s.flush.rev) break;
      const { text, rev } = s.flush;
      s = { ...s, flush: null };
      s = applyOutcome(s, outcome, { text, rev }, effects);
      break;
    }

    case 'manualSave': {
      s = disarmAll(s, effects);
      const { text, rev } = event;
      s = {
        ...s,
        rerun: false,
        savedText: text,
        startKind: 'file',
        holdFile: false,
        problem: null,
        lastNotedStatus: null,
        savedRevision: rev === s.revision ? rev : s.savedRevision,
      };
      effects.push({ type: 'state', dirty: rev !== s.revision, status: 'saved', note: null });

      if (s.revision > rev) s = schedule(s, effects);
      break;
    }

    default:
      assertNever(event, 'unknown autosave event');
  }

  return withEffects(checkAutosaveState(derive(s)), effects, result);
}

function withEffects(state: AutosaveState, effects: AutosaveEffect[], result: AutosaveResult): AutosaveStep {
  return {
    state,
    effects,
    result,
    /** Puts `earlier` effects in front, for an event that is two steps. */
    with(earlier: AutosaveEffect[]) {
      return withEffects(state, [...earlier, ...effects], result);
    },
  };
}

type TimerId = ReturnType<typeof setTimeout>;

export interface AutosaveDispatch {
  result: AutosaveResult;
  done: Promise<AutosaveResult>;
}

export interface AutosaveControllerOptions {
  debounceMs?: number;
  maxWaitMs?: number;
  setTimer?: (fn: () => void, ms: number) => TimerId;
  clearTimer?: (id: TimerId) => void;
  readSnapshot: () => AutosaveSnapshot;
  persist: (payload: AutosavePayload & { revision: number }) => AutosaveOutcome | null | undefined | PromiseLike<AutosaveOutcome | null | undefined>;
  onState?: (state: { dirty: boolean; status: AutosaveStatus; note: string | null }) => void;
}

export function createAutosaveController({
  debounceMs = AUTOSAVE_DEBOUNCE_MS,
  maxWaitMs = AUTOSAVE_MAX_MS,
  setTimer = (fn, ms) => setTimeout(fn, ms),
  clearTimer = (id) => clearTimeout(id),
  readSnapshot,
  persist,
  onState,
}: AutosaveControllerOptions) {
  let state = initialAutosaveState();
  const ids: Record<AutosaveTimer, TimerId | 0> = { debounce: 0, maxWait: 0 };
  const delays: Record<AutosaveTimer, number> = { debounce: debounceMs, maxWait: maxWaitMs };

  // Reads the text only when the machine is going to use it.
  const snapshotFor = () => (state.write || state.sealed ? null : readSnapshot());

  function dispatch(event: AutosaveEvent): AutosaveDispatch {
    const step = transitionAutosave(state, event);
    state = step.state;
    let written: Promise<AutosaveResult> | null = null;

    for (const effect of step.effects) {
      if (effect.type === 'arm') {
        const timer = effect.timer;
        ids[timer] = setTimer(() => {
          ids[timer] = 0;
          void dispatch({ type: 'timer', timer, snapshot: snapshotFor() }).done;
        }, delays[timer]);
      } else if (effect.type === 'disarm') {
        const id = ids[effect.timer];

        if (id) clearTimer(id);
        ids[effect.timer] = 0;
      } else if (effect.type === 'state') {
        onState?.({ dirty: effect.dirty, status: effect.status, note: effect.note });
      } else if (effect.type === 'persist') {
        const { write } = effect;
        let pending: Promise<AutosaveOutcome | null | undefined>;

        try {
          pending = Promise.resolve(persist(effect.payload));
        } catch {
          pending = Promise.resolve({ status: 'failed' });
        }

        const settle = (outcome: AutosaveOutcome | null | undefined) => dispatch({ type: 'persisted', write, outcome }).result;
        written = pending.then(settle, () => settle({ status: 'failed' }));
      }
    }

    return { result: step.result, done: written ?? Promise.resolve(step.result) };
  }

  return {
    get state() {
      return state;
    },
    get revision() {
      return state.revision;
    },
    get dirty() {
      return isAutosaveDirty(state);
    },
    get problem() {
      return state.problem;
    },

    reset({
      kind,
      text,
      dirty = false,
      holdFile = false,
      problem = null,
    }: {
      kind: AutosaveStartKind;
      text: string;
      dirty?: boolean;
      holdFile?: boolean;
      problem?: AutosaveProblem | null;
    }) {
      dispatch({ type: 'reset', kind, text, dirty, holdFile, problem });
    },

    markChanged() {
      dispatch({ type: 'edit' });
    },

    isDirtyText(text: string): boolean {
      return Boolean(state.problem) || state.savedText === null || text !== state.savedText;
    },

    prepareFlush({ seal = false }: { seal?: boolean } = {}): FlushedText {
      const { result } = dispatch({ type: 'prepareFlush', snapshot: readSnapshot(), seal });

      // transitionAutosave always answers prepareFlush with the flush it describes.
      if (!result || !('changed' in result)) throw new Error('autosave: prepareFlush gave no flush');

      return result;
    },

    applyFlushed(outcome: AutosaveOutcome | null | undefined) {
      dispatch({ type: 'flushed', outcome });
    },

    applyManualSave(text: string, rev: number) {
      dispatch({ type: 'manualSave', text, rev });
    },

    runNow(): Promise<AutosaveResult> {
      return dispatch({ type: 'run', snapshot: snapshotFor() }).done;
    },
  };
}
