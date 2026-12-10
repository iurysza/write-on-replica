import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAutosaveController, isBlankText } from '../../web/src/doc/autosave.js';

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
