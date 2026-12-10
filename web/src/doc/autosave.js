// Auto-save scheduling and state machine (pure, no DOM).
//
// Debounces edits so typing stays fast, caps continuous-typing delay with a max-wait timer
// so a hard crash never loses much work, tracks revisions so an in-flight write can never
// clear a newer edit, and keeps file-write failures loud without spamming repeated notes.

export const AUTOSAVE_DEBOUNCE_MS = 800;
export const AUTOSAVE_MAX_MS = 3000;

export function isBlankText(text) {
  return !text || text.trim() === '';
}

export function createAutosaveController({
  debounceMs = AUTOSAVE_DEBOUNCE_MS,
  maxWaitMs = AUTOSAVE_MAX_MS,
  setTimer = (fn, ms) => setTimeout(fn, ms),
  clearTimer = (id) => clearTimeout(id),
  readSnapshot,
  persist,
  onState,
}) {
  let revision = 0;
  let savedRevision = 0;
  let savedText = null;
  let initialText = null;
  let startKind = 'blank';
  let holdFile = false; // true when a file opened with an unreadable write_on record: keep disk untouched until manual Save
  let problem = null; // { status, note } when writing to the backing file failed or is held
  let lastNotedStatus = null;
  let inFlight = false;
  let rerun = false;
  let debounceTimer = 0;
  let maxWaitTimer = 0;
  let epoch = 0; // incremented on reset() so an in-flight write from a prior document is ignored
  let lastFlush = null; // { rev, text } remembered from prepareFlush

  function clearTimers() {
    if (debounceTimer) clearTimer(debounceTimer);
    if (maxWaitTimer) clearTimer(maxWaitTimer);
    debounceTimer = 0;
    maxWaitTimer = 0;
  }

  function schedule() {
    if (debounceTimer) clearTimer(debounceTimer);
    debounceTimer = setTimer(() => {
      debounceTimer = 0;
      void runNow();
    }, debounceMs);
    if (!maxWaitTimer) {
      maxWaitTimer = setTimer(() => {
        maxWaitTimer = 0;
        void runNow();
      }, maxWaitMs);
    }
  }

  function isPristine(text) {
    return startKind === 'welcome' && text === initialText;
  }

  function applyOutcome(outcome, { text, rev }) {
    const status = outcome?.status ?? 'failed';
    if (status === 'superseded') return;
    if (status === 'saved') {
      savedText = text;
      problem = null;
      lastNotedStatus = null;
      if (rev === revision) savedRevision = rev;
      onState?.({ dirty: rev !== revision, status: 'saved', note: null });
      return;
    }
    if (status === 'kept') {
      savedText = null;
      problem = null;
      onState?.({ dirty: true, status: 'kept', note: null });
      return;
    }
    const note = outcome?.note ?? null;
    problem = { status, note };
    const showNote = note && status !== lastNotedStatus ? note : null;
    if (showNote) lastNotedStatus = status;
    onState?.({ dirty: true, status, note: showNote });
  }

  async function runNow() {
    clearTimers();
    if (inFlight) {
      rerun = true;
      return { status: 'queued' };
    }
    const rev = revision;
    const myEpoch = epoch;
    const { text, name } = readSnapshot();
    const empty = isBlankText(text);
    const pristine = isPristine(text);
    if (!problem && savedText !== null && text === savedText) {
      if (rev === revision) savedRevision = rev;
      onState?.({ dirty: rev !== revision, status: 'clean', note: null });
      return { status: 'clean' };
    }
    inFlight = true;
    let outcome;
    try {
      outcome = await persist({ text, name, empty, pristine, holdFile, revision: rev });
    } catch {
      outcome = { status: 'failed' };
    } finally {
      inFlight = false;
    }
    // If reset() ran while this write was in flight, drop the stale response.
    if (myEpoch !== epoch) return outcome;
    if (lastFlush?.rev !== rev) {
      applyOutcome(outcome, { text, rev });
    }
    if (rerun || (revision > rev && !debounceTimer)) {
      rerun = false;
      schedule();
    }
    return outcome;
  }

  return {
    get revision() {
      return revision;
    },
    get dirty() {
      return Boolean(problem) || savedText === null || revision !== savedRevision;
    },
    get problem() {
      return problem;
    },

    /** Resets tracking when a document is opened or switched in this window. */
    reset({ kind, text, dirty = false, holdFile: hold = false, problem: initialProblem = null }) {
      clearTimers();
      epoch += 1;
      startKind = kind;
      holdFile = Boolean(hold);
      initialText = text;
      savedText = dirty ? null : text;
      problem = initialProblem;
      lastNotedStatus = initialProblem?.status ?? null;
      revision += 1;
      savedRevision = dirty ? revision - 1 : revision;
      rerun = false;
      lastFlush = null;
    },

    /** Records a user edit and schedules a debounced autosave. */
    markChanged() {
      revision += 1;
      schedule();
    },

    /** True when `text` differs from what is known to be saved, or a file error stands. */
    isDirtyText(text) {
      return Boolean(problem) || savedText === null || text !== savedText;
    },

    /** Cancels pending timers and returns the current document snapshot for an immediate shell flush. */
    prepareFlush() {
      clearTimers();
      rerun = false;
      const rev = revision;
      const { text, name } = readSnapshot();
      const empty = isBlankText(text);
      const pristine = isPristine(text);
      const changed = Boolean(problem) || savedText === null || text !== savedText || rev !== savedRevision;
      lastFlush = { rev, text };
      return { text, name, empty, pristine, holdFile, changed, revision: rev };
    },

    /** Applies the shell's acknowledgement after a flush completes (focus loss, sleep). */
    applyFlushed(outcome) {
      if (!lastFlush || outcome?.revision !== lastFlush.rev) return;
      const { text, rev } = lastFlush;
      lastFlush = null;
      applyOutcome(outcome, { text, rev });
    },

    /** Applies a successful explicit Save / Save As. */
    applyManualSave(text, rev) {
      clearTimers();
      rerun = false;
      savedText = text;
      startKind = 'file';
      holdFile = false;
      problem = null;
      lastNotedStatus = null;
      if (rev === revision) savedRevision = rev;
      onState?.({ dirty: rev !== revision, status: 'saved', note: null });
    },

    runNow,
  };
}
