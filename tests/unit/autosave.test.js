import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAutosaveController, isBlankText } from '../../web/src/doc/autosave.ts';

function makeClock() {
  let now = 0;
  let nextId = 1;
  const timers = new Map();
  return {
    setTimer(fn, ms) {
      const id = nextId++;
      timers.set(id, { fn, at: now + ms });
      return id;
    },
    clearTimer(id) {
      timers.delete(id);
    },
    async advance(ms) {
      const target = now + ms;
      while (true) {
        let earliest = null;
        for (const [id, entry] of timers) {
          if (entry.at <= target && (!earliest || entry.at < earliest.entry.at)) earliest = { id, entry };
        }
        if (!earliest) break;
        now = earliest.entry.at;
        timers.delete(earliest.id);
        earliest.entry.fn();
        await Promise.resolve();
        await Promise.resolve();
      }
      now = target;
    },
    get pending() {
      return timers.size;
    },
  };
}

test('isBlankText treats empty and whitespace-only strings as blank', () => {
  assert.equal(isBlankText(''), true);
  assert.equal(isBlankText('\n'), true);
  assert.equal(isBlankText('  \n\t '), true);
  assert.equal(isBlankText('a\n'), false);
  assert.equal(isBlankText('<!-- overflow -->\n\nNote\n'), false);
});

test('debounce resets on each keystroke and saves once typing pauses', async () => {
  const clock = makeClock();
  let text = '\n';
  const persisted = [];
  const states = [];
  const ctrl = createAutosaveController({
    debounceMs: 800,
    maxWaitMs: 3000,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    readSnapshot: () => ({ text, name: 'Notes' }),
    persist: async (payload) => {
      persisted.push(payload);
      return { status: 'saved' };
    },
    onState: (s) => states.push(s),
  });
  ctrl.reset({ kind: 'blank', text: '\n' });

  text = 'H\n';
  ctrl.markChanged();
  await clock.advance(400);
  text = 'Hi\n';
  ctrl.markChanged();
  await clock.advance(400);
  assert.equal(persisted.length, 0);
  assert.equal(ctrl.dirty, true);

  await clock.advance(400);
  assert.equal(persisted.length, 1);
  assert.equal(persisted[0].text, 'Hi\n');
  assert.equal(persisted[0].empty, false);
  assert.equal(ctrl.dirty, false);
  assert.equal(states.at(-1).dirty, false);
});

test('max-wait caps continuous typing delay so crash recovery stays fresh', async () => {
  const clock = makeClock();
  let text = '';
  const persisted = [];
  const ctrl = createAutosaveController({
    debounceMs: 800,
    maxWaitMs: 3000,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    readSnapshot: () => ({ text, name: '' }),
    persist: async (payload) => {
      persisted.push(payload.text);
      return { status: 'saved' };
    },
  });
  ctrl.reset({ kind: 'blank', text: '\n' });

  for (let i = 1; i <= 10; i++) {
    text = `word${i}\n`;
    ctrl.markChanged();
    await clock.advance(350);
  }
  // 10 * 350ms = 3500ms -> maxWait (3000ms) fired once despite constant typing.
  assert.equal(persisted.length, 1);
  assert.equal(persisted[0], 'word9\n');

  // After typing stops, debounce flushes the final word.
  await clock.advance(800);
  assert.equal(persisted.length, 2);
  assert.equal(persisted[1], 'word10\n');
  assert.equal(ctrl.dirty, false);
});

test('a newer edit during an in-flight write keeps dirty true and triggers another write', async () => {
  const clock = makeClock();
  let text = 'first\n';
  let releaseWrite;
  const persisted = [];
  const ctrl = createAutosaveController({
    debounceMs: 500,
    maxWaitMs: 2000,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    readSnapshot: () => ({ text, name: '' }),
    persist: (payload) =>
      new Promise((resolve) => {
        persisted.push(payload.text);
        releaseWrite = () => resolve({ status: 'saved' });
      }),
  });
  ctrl.reset({ kind: 'file', text: 'orig\n' });
  ctrl.markChanged();
  await clock.advance(500);
  assert.deepEqual(persisted, ['first\n']);

  // Edit arrives while first write is in flight.
  text = 'second\n';
  ctrl.markChanged();
  releaseWrite();
  await Promise.resolve();
  await Promise.resolve();

  // First write finished, but document must stay dirty because `second` is newer!
  assert.equal(ctrl.dirty, true);
  await clock.advance(500);
  assert.deepEqual(persisted, ['first\n', 'second\n']);
  releaseWrite();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(ctrl.dirty, false);
});

test('file conflict / missing / failed keeps dirty true and deduplicates repeated tooltip notes', async () => {
  const clock = makeClock();
  let text = 'one\n';
  const notes = [];
  let nextOutcome = { status: 'conflict', note: 'Changed outside.' };
  const ctrl = createAutosaveController({
    debounceMs: 200,
    maxWaitMs: 1000,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    readSnapshot: () => ({ text, name: 'doc' }),
    persist: async () => nextOutcome,
    onState: ({ note }) => {
      if (note) notes.push(note);
    },
  });
  ctrl.reset({ kind: 'file', text: 'orig\n' });

  ctrl.markChanged();
  await clock.advance(200);
  assert.equal(ctrl.dirty, true);
  assert.deepEqual(notes, ['Changed outside.']);

  // Second edit with the same failure status does not spam the note again.
  text = 'two\n';
  ctrl.markChanged();
  await clock.advance(200);
  assert.equal(ctrl.dirty, true);
  assert.deepEqual(notes, ['Changed outside.']);

  // Different failure status DOES notify.
  nextOutcome = { status: 'missing', note: 'File deleted.' };
  text = 'three\n';
  ctrl.markChanged();
  await clock.advance(200);
  assert.deepEqual(notes, ['Changed outside.', 'File deleted.']);

  // Manual save clears problem and dirty state.
  ctrl.applyManualSave(text, ctrl.revision);
  assert.equal(ctrl.dirty, false);
  assert.equal(ctrl.problem, null);
});

test('undoing back to the welcome text marks pristine and skips redundant writes when unchanged', async () => {
  const clock = makeClock();
  const WELCOME = '# Welcome\n\nIntro.\n';
  let text = WELCOME;
  const persisted = [];
  const ctrl = createAutosaveController({
    debounceMs: 200,
    maxWaitMs: 1000,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    readSnapshot: () => ({ text, name: 'Welcome' }),
    persist: async (payload) => {
      persisted.push(payload);
      return { status: 'saved' };
    },
  });
  ctrl.reset({ kind: 'welcome', text: WELCOME });

  // Edit then undo before debounce fires: no disk write needed.
  text = '# Welcome\n\nEdit.\n';
  ctrl.markChanged();
  text = WELCOME;
  ctrl.markChanged();
  await clock.advance(200);
  assert.equal(persisted.length, 0);
  assert.equal(ctrl.dirty, false);

  // Edit, let autosave write, then undo back to WELCOME: signals pristine=true so shell discards draft.
  text = '# Welcome\n\nEdit.\n';
  ctrl.markChanged();
  await clock.advance(200);
  assert.equal(persisted.length, 1);
  assert.equal(persisted[0].pristine, false);

  text = WELCOME;
  ctrl.markChanged();
  await clock.advance(200);
  assert.equal(persisted.length, 2);
  assert.equal(persisted[1].pristine, true);
});

test('prepareFlush cancels timers and applyFlushed clears dirty on matching revision', async () => {
  const clock = makeClock();
  let text = 'typed\n';
  const ctrl = createAutosaveController({
    debounceMs: 800,
    maxWaitMs: 3000,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    readSnapshot: () => ({ text, name: '' }),
    persist: async () => ({ status: 'saved' }),
  });
  ctrl.reset({ kind: 'blank', text: '\n' });
  ctrl.markChanged();
  assert.equal(clock.pending > 0, true);

  const snap = ctrl.prepareFlush();
  assert.equal(clock.pending, 0);
  assert.equal(snap.changed, true);
  assert.equal(snap.text, 'typed\n');
  assert.equal(snap.empty, false);

  ctrl.applyFlushed({ status: 'saved', revision: snap.revision });
  assert.equal(ctrl.dirty, false);
});

test('a stale in-flight write is ignored after reset() switches documents', async () => {
  const clock = makeClock();
  let text = 'old doc\n';
  let finishOldWrite;
  const ctrl = createAutosaveController({
    debounceMs: 200,
    maxWaitMs: 1000,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    readSnapshot: () => ({ text, name: '' }),
    persist: () => new Promise((resolve) => { finishOldWrite = resolve; }),
  });
  ctrl.reset({ kind: 'blank', text: '\n' });
  ctrl.markChanged();
  await clock.advance(200);

  // Switch document while old write is still in flight.
  text = 'new doc\n';
  ctrl.reset({ kind: 'file', text: 'new doc\n' });
  assert.equal(ctrl.dirty, false);

  // Old write fails — must NOT taint the newly opened document.
  finishOldWrite({ status: 'failed', note: 'stale failure' });
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(ctrl.dirty, false);
  assert.equal(ctrl.problem, null);
});

test('a superseded write outcome does not overwrite state or show a stale note', async () => {
  const clock = makeClock();
  let text = 'one\n';
  const notes = [];
  const ctrl = createAutosaveController({
    debounceMs: 200,
    maxWaitMs: 1000,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    readSnapshot: () => ({ text, name: '' }),
    persist: async () => ({ status: 'superseded', note: 'stale' }),
    onState: ({ note }) => {
      if (note) notes.push(note);
    },
  });
  ctrl.reset({ kind: 'file', text: 'orig\n' });
  ctrl.markChanged();
  await clock.advance(200);
  assert.equal(ctrl.problem, null);
  assert.deepEqual(notes, []);
});

test('holdFile keeps auto-save off the backing file until manual Save resumes it', async () => {
  const clock = makeClock();
  let text = 'orig\n';
  const calls = [];
  const notes = [];
  const ctrl = createAutosaveController({
    debounceMs: 200,
    maxWaitMs: 1000,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    readSnapshot: () => ({ text, name: 'damaged' }),
    persist: async (payload) => {
      calls.push(payload);
      return payload.holdFile ? { status: 'held', note: 'Not auto-saving.' } : { status: 'saved' };
    },
    onState: ({ note }) => {
      if (note) notes.push(note);
    },
  });
  ctrl.reset({ kind: 'file', text: 'orig\n', holdFile: true });
  assert.equal(ctrl.dirty, false);

  text = 'edited\n';
  ctrl.markChanged();
  await clock.advance(200);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].holdFile, true);
  assert.equal(ctrl.dirty, true);
  assert.deepEqual(notes, ['Not auto-saving.']);

  const flush = ctrl.prepareFlush();
  assert.equal(flush.holdFile, true);

  // Manual Save clears holdFile; subsequent edits auto-save normally.
  ctrl.applyManualSave(text, ctrl.revision);
  assert.equal(ctrl.dirty, false);
  text = 'resumed\n';
  ctrl.markChanged();
  await clock.advance(200);
  assert.equal(calls.length, 2);
  assert.equal(calls[1].holdFile, false);
  assert.equal(ctrl.dirty, false);
});

test('relaunching a held document starts dirty with holdFile, avoids duplicate notes, and clears on manual Save', async () => {
  const clock = makeClock();
  let text = 'restored\n';
  const notes = [];
  const calls = [];
  const ctrl = createAutosaveController({
    debounceMs: 200,
    maxWaitMs: 1000,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    readSnapshot: () => ({ text, name: 'damaged' }),
    persist: async (payload) => {
      calls.push(payload);
      return payload.holdFile ? { status: 'held', note: 'Not auto-saving.' } : { status: 'saved' };
    },
    onState: ({ note }) => {
      if (note) notes.push(note);
    },
  });
  ctrl.reset({ kind: 'file', text: 'restored\n', dirty: true, holdFile: true, problem: { status: 'held', note: 'Not auto-saving.' } });
  assert.equal(ctrl.dirty, true);
  assert.equal(ctrl.isDirtyText('restored\n'), true);

  text = 'restored + more\n';
  ctrl.markChanged();
  await clock.advance(200);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].holdFile, true);
  assert.deepEqual(notes, []); // already shown on relaunch

  ctrl.applyManualSave(text, ctrl.revision);
  assert.equal(ctrl.dirty, false);
  assert.equal(ctrl.problem, null);
});

// --- The pure machine: every transition of transitionAutosave ------------------------------------

import { transitionAutosave, initialAutosaveState, checkAutosaveState, isAutosaveDirty } from '../../web/src/doc/autosave.ts';

const snap = (text, name = '') => ({ text, name });
const run = (state, ...events) => {
  let s = state;
  const all = [];
  let last;
  for (const e of events) {
    last = transitionAutosave(s, e);
    s = last.state;
    all.push(...last.effects);
  }
  return { state: s, effects: all, result: last?.result };
};
const types = (effects) => effects.map((e) => (e.timer ? `${e.type}:${e.timer}` : e.type));
const opened = (text = 'saved\n', extra = {}) => run(initialAutosaveState(), { type: 'reset', kind: 'file', text, ...extra }).state;

test('machine: starts clean and reset gives a clean document at a new revision and epoch', () => {
  const s0 = initialAutosaveState();
  assert.equal(s0.kind, 'clean');
  const { state, effects } = run(s0, { type: 'reset', kind: 'file', text: 'a\n' });
  assert.equal(state.kind, 'clean');
  assert.equal([state.revision, state.savedRevision, state.epoch].join(), '1,1,1');
  assert.equal(isAutosaveDirty(state), false);
  assert.deepEqual(effects, []);
});

test('machine: reset dirty (recovered or held) starts dirty and in problem when given one', () => {
  const held = run(initialAutosaveState(), { type: 'reset', kind: 'file', text: 'a\n', dirty: true, holdFile: true, problem: { status: 'held', note: 'n' } }).state;
  assert.equal(held.kind, 'problem');
  assert.equal(held.holdFile, true);
  assert.equal(isAutosaveDirty(held), true);
  const recovered = run(initialAutosaveState(), { type: 'reset', kind: 'recovered', text: 'a\n', dirty: true }).state;
  assert.equal(recovered.kind, 'clean');
  assert.equal(isAutosaveDirty(recovered), true);
});

test('machine: edit arms both timers once and re-arms only the debounce on the next edit', () => {
  const a = run(opened(), { type: 'edit' });
  assert.equal(a.state.kind, 'scheduled');
  assert.deepEqual(types(a.effects), ['arm:debounce', 'arm:maxWait']);
  const b = run(a.state, { type: 'edit' });
  assert.deepEqual(types(b.effects), ['disarm:debounce', 'arm:debounce']);
  assert.equal(b.state.revision, 3);
});

test('machine: a timer firing starts a write at the current revision (scheduled -> writing)', () => {
  const s = run(opened(), { type: 'edit' }).state;
  const { state, effects } = run(s, { type: 'timer', timer: 'debounce', snapshot: snap('new\n') });
  assert.equal(state.kind, 'writing');
  assert.deepEqual(types(effects), ['disarm:maxWait', 'persist']);
  assert.equal(effects[1].payload.revision, 2);
  assert.equal(effects[1].payload.text, 'new\n');
});

test('machine: run with text equal to what is saved is clean without a write', () => {
  const s = run(opened('same\n'), { type: 'edit' }).state;
  const { state, effects, result } = run(s, { type: 'run', snapshot: snap('same\n') });
  assert.equal(result.status, 'clean');
  assert.equal(state.kind, 'clean');
  assert.equal(isAutosaveDirty(state), false);
  assert.deepEqual(types(effects), ['disarm:debounce', 'disarm:maxWait', 'state']);
});

test('machine: run while writing queues a rerun, and the answer re-schedules it (writing -> scheduled)', () => {
  let s = run(opened(), { type: 'edit' }, { type: 'run', snapshot: snap('one\n') }).state;
  const write = s.write;
  s = run(s, { type: 'edit' }).state;
  const queued = run(s, { type: 'run', snapshot: null });
  assert.equal(queued.result.status, 'queued');
  assert.equal(queued.state.rerun, true);
  const done = run(queued.state, { type: 'persisted', write, outcome: { status: 'saved' } });
  assert.equal(done.state.kind, 'scheduled');
  assert.equal(done.state.rerun, false);
  assert.equal(isAutosaveDirty(done.state), true, 'the newer edit is still owed');
  assert.deepEqual(done.effects.at(0), { type: 'state', dirty: true, status: 'saved', note: null });
});

test('machine: persisted saved, kept, failed and superseded outcomes', () => {
  const writing = () => run(opened(), { type: 'edit' }, { type: 'run', snapshot: snap('x\n') }).state;
  const s1 = writing();
  const saved = run(s1, { type: 'persisted', write: s1.write, outcome: { status: 'saved' } }).state;
  assert.equal([saved.kind, isAutosaveDirty(saved), saved.savedText].join(), 'clean,false,x\n');
  const s2 = writing();
  const kept = run(s2, { type: 'persisted', write: s2.write, outcome: { status: 'kept' } }).state;
  assert.equal([kept.kind, isAutosaveDirty(kept), kept.savedText].join(), 'clean,true,');
  const s3 = writing();
  const failed = run(s3, { type: 'persisted', write: s3.write, outcome: { status: 'conflict', note: 'changed' } });
  assert.equal(failed.state.kind, 'problem');
  assert.deepEqual(failed.effects.at(-1), { type: 'state', dirty: true, status: 'conflict', note: 'changed' });
  const s4 = writing();
  const sup = run(s4, { type: 'persisted', write: s4.write, outcome: { status: 'superseded' } });
  assert.equal(sup.state.kind, 'clean');
  assert.equal(sup.state.savedText, 'saved\n');
  assert.deepEqual(sup.effects, []);
});

test('machine: problem -> writing -> clean once the file takes the text again', () => {
  let s = run(opened(), { type: 'edit' }, { type: 'run', snapshot: snap('x\n') }).state;
  s = run(s, { type: 'persisted', write: s.write, outcome: { status: 'failed', note: 'disk' } }).state;
  assert.equal(s.kind, 'problem');
  // The same text is written again because a problem stands, not skipped as clean.
  const retry = run(s, { type: 'run', snapshot: snap('x\n') });
  assert.equal(retry.state.kind, 'writing');
  const done = run(retry.state, { type: 'persisted', write: retry.state.write, outcome: { status: 'saved' } }).state;
  assert.equal(done.kind, 'clean');
});

test('machine: an answer for a write it is not waiting for changes nothing', () => {
  const s = run(opened(), { type: 'edit' }, { type: 'run', snapshot: snap('x\n') }).state;
  const stranger = { ...s.write };
  const { state, effects } = run(s, { type: 'persisted', write: stranger, outcome: { status: 'saved' } });
  assert.deepEqual(state, s);
  assert.deepEqual(effects, []);
});

test('machine: a write from before reset is dropped but its queued rerun still runs', () => {
  let s = run(opened(), { type: 'edit' }, { type: 'run', snapshot: snap('old\n') }).state;
  const write = s.write;
  s = run(s, { type: 'reset', kind: 'file', text: 'next\n' }, { type: 'edit' }, { type: 'run', snapshot: null }).state;
  assert.equal(s.rerun, true);
  const done = run(s, { type: 'persisted', write, outcome: { status: 'failed', note: 'stale' } });
  assert.equal(done.state.problem, null, 'the old document’s failure is not this one’s');
  assert.equal(done.state.kind, 'scheduled');
});

test('machine (fix O1.1): a non-sealing flush during a write keeps the queued rerun', () => {
  let s = run(opened(), { type: 'edit' }, { type: 'run', snapshot: snap('one\n') }).state;
  const write = s.write;
  s = run(s, { type: 'edit' }, { type: 'run', snapshot: null }).state;
  const flushed = run(s, { type: 'prepareFlush', snapshot: snap('two\n') });
  assert.equal(flushed.state.rerun, true);
  assert.equal(flushed.result.changed, true);
  assert.equal(flushed.result.revision, 3);
  // The shell never acknowledges (its 3 s timeout): the rerun still writes the text.
  const done = run(flushed.state, { type: 'persisted', write, outcome: { status: 'saved' } });
  assert.equal(done.state.kind, 'scheduled');
});

test('machine (fix O1.2): an unacknowledged flush does not hide a later write’s outcome', () => {
  let s = run(opened(), { type: 'edit' }).state;
  s = run(s, { type: 'prepareFlush', snapshot: snap('x\n') }).state;
  assert.notEqual(s.flush, null);
  // No doc.autosaved comes. The next write at the same revision must still settle the state.
  s = run(s, { type: 'run', snapshot: snap('x\n') }).state;
  const done = run(s, { type: 'persisted', write: s.write, outcome: { status: 'conflict', note: 'n' } });
  assert.equal(done.state.kind, 'problem');
  assert.equal(done.state.flush, null);
});

test('machine: a write in flight before the flush does not overwrite the flush’s outcome', () => {
  let s = run(opened(), { type: 'edit' }, { type: 'run', snapshot: snap('x\n') }).state;
  const write = s.write;
  s = run(s, { type: 'prepareFlush', snapshot: snap('x\n') }).state;
  s = run(s, { type: 'flushed', outcome: { status: 'saved', revision: 2 } }).state;
  assert.equal(s.kind, 'writing');
  assert.equal(isAutosaveDirty(s), false);
  const late = run(s, { type: 'persisted', write, outcome: { status: 'saved' } });
  assert.equal(isAutosaveDirty(late.state), false);
  // Overlapped while the flush is still unacknowledged: the flush owns the outcome.
  let o = run(opened(), { type: 'edit' }, { type: 'run', snapshot: snap('x\n') }).state;
  const w2 = o.write;
  o = run(o, { type: 'prepareFlush', snapshot: snap('x\n') }).state;
  const hidden = run(o, { type: 'persisted', write: w2, outcome: { status: 'failed', note: 'n' } });
  assert.equal(hidden.state.problem, null);
  assert.deepEqual(hidden.effects, []);
});

test('machine: flushed applies only the matching revision', () => {
  let s = run(opened(), { type: 'edit' }, { type: 'prepareFlush', snapshot: snap('x\n') }).state;
  const wrong = run(s, { type: 'flushed', outcome: { status: 'saved', revision: 99 } });
  assert.deepEqual(wrong.state, s);
  const right = run(s, { type: 'flushed', outcome: { status: 'saved', revision: 2 } });
  assert.equal(isAutosaveDirty(right.state), false);
  assert.equal(right.state.flush, null);
  s = run(opened(), { type: 'flushed', outcome: { status: 'saved', revision: 1 } }).state;
  assert.equal(s.kind, 'clean');
});

test('machine: prepareFlush disarms timers and reports unchanged text as unchanged', () => {
  const s = run(opened('a\n'), { type: 'edit' }).state;
  const r = run(s, { type: 'prepareFlush', snapshot: snap('a\n') });
  assert.deepEqual(types(r.effects), ['disarm:debounce', 'disarm:maxWait']);
  assert.equal(r.state.kind, 'clean');
  assert.equal(r.result.changed, true, 'revision moved even though the text did not');
  const idle = run(opened('a\n'), { type: 'prepareFlush', snapshot: snap('a\n') });
  assert.equal(idle.result.changed, false);
});

test('machine: a sealing flush is absorbing: no timer, write, rerun or reset after it', () => {
  let s = run(opened(), { type: 'edit' }, { type: 'run', snapshot: snap('one\n') }).state;
  const write = s.write;
  s = run(s, { type: 'edit' }, { type: 'run', snapshot: null }).state;
  const sealed = run(s, { type: 'prepareFlush', snapshot: snap('two\n'), seal: true });
  assert.equal(sealed.state.kind, 'sealed');
  assert.equal(sealed.state.rerun, false);
  s = sealed.state;
  for (const e of [{ type: 'edit' }, { type: 'run', snapshot: snap('three\n') }, { type: 'timer', timer: 'debounce', snapshot: snap('three\n') }, { type: 'reset', kind: 'file', text: 'z\n' }]) {
    const r = run(s, e);
    assert.equal(r.state.kind, 'sealed', e.type);
    assert.equal(r.effects.some((x) => x.type === 'arm' || x.type === 'persist'), false, `${e.type} arms or writes nothing`);
    s = r.state;
  }
  const late = run(s, { type: 'persisted', write, outcome: { status: 'saved' } });
  assert.equal(late.state.kind, 'sealed');
  assert.equal(late.effects.some((x) => x.type === 'arm'), false);
});

test('machine: manualSave settles state and schedules edits made while the panel was up', () => {
  const s = run(opened(), { type: 'edit' }).state;
  const atRev = run(s, { type: 'manualSave', text: 'x\n', rev: 2 });
  assert.equal(atRev.state.kind, 'clean');
  assert.equal(atRev.state.startKind, 'file');
  assert.equal(isAutosaveDirty(atRev.state), false);
  const later = run(s, { type: 'edit' }, { type: 'manualSave', text: 'x\n', rev: 2 });
  assert.equal(later.state.kind, 'scheduled');
  assert.equal(isAutosaveDirty(later.state), true);
  assert.deepEqual(later.effects.filter((e) => e.type === 'state').at(-1), { type: 'state', dirty: true, status: 'saved', note: null });
});

test('machine: checkAutosaveState rejects impossible states and unknown events throw', () => {
  const s = opened();
  assert.throws(() => checkAutosaveState({ ...s, rerun: true }), /rerun without a write/);
  assert.throws(() => checkAutosaveState({ ...s, kind: 'writing' }), /kind writing/);
  assert.throws(() => checkAutosaveState({ ...s, sealed: true, kind: 'sealed', timers: { debounce: true, maxWait: false } }), /timer armed after seal/);
  assert.throws(() => transitionAutosave(s, { type: 'nope' }), /unknown autosave event/);
});

test('controller: prepareFlush({ seal: true }) stops timers firing and later edits from writing', async () => {
  const clock = makeClock();
  let text = 'a\n';
  const persisted = [];
  const ctrl = createAutosaveController({
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    readSnapshot: () => ({ text, name: '' }),
    persist: async (p) => (persisted.push(p.text), { status: 'saved' }),
  });
  ctrl.reset({ kind: 'file', text: 'a\n' });
  text = 'b\n';
  ctrl.markChanged();
  const flush = ctrl.prepareFlush({ seal: true });
  assert.equal(flush.text, 'b\n');
  assert.equal(ctrl.state.kind, 'sealed');
  text = 'c\n';
  ctrl.markChanged();
  await clock.advance(5000);
  assert.equal(clock.pending, 0);
  assert.deepEqual(persisted, []);
  assert.equal((await ctrl.runNow()).status, 'sealed');
});

test('controller: prepareFlush() without seal keeps autosave going afterwards', async () => {
  const clock = makeClock();
  let text = 'a\n';
  const persisted = [];
  const ctrl = createAutosaveController({
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    readSnapshot: () => ({ text, name: '' }),
    persist: async (p) => (persisted.push(p.text), { status: 'saved' }),
  });
  ctrl.reset({ kind: 'file', text: 'a\n' });
  text = 'b\n';
  ctrl.markChanged();
  ctrl.prepareFlush();
  text = 'c\n';
  ctrl.markChanged();
  await clock.advance(1000);
  assert.deepEqual(persisted, ['c\n']);
  assert.equal(ctrl.dirty, false);
});

test('controller: a persist that throws synchronously counts as failed', async () => {
  const clock = makeClock();
  const ctrl = createAutosaveController({
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    readSnapshot: () => ({ text: 'b\n', name: '' }),
    persist: () => {
      throw new Error('bridge gone');
    },
  });
  ctrl.reset({ kind: 'file', text: 'a\n' });
  ctrl.markChanged();
  const outcome = await ctrl.runNow();
  assert.equal(outcome.status, 'failed');
  assert.equal(ctrl.state.kind, 'problem');
});
