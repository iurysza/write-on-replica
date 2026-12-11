import { test } from 'node:test';
import assert from 'node:assert/strict';
import { initialFileView, transitionFileView, docStatePayload, recoveredNote, RECOVERED_UNEXPECTED, RECOVERED_KEPT } from '../../web/src/doc/file-view.ts';
import { createAIClient } from '../../web/src/ai/client.ts';

const payload = (over = {}) => docStatePayload({ dirty: false, revision: 1, name: 'Doc', flags: { read: false }, can: { undo: false, redo: false }, ...over });
const go = (state, ...events) => {
  let s = state;
  const effects = [];
  for (const e of events) {
    const r = transitionFileView(s, e);
    s = r.state;
    effects.push(...r.effects);
  }
  return { state: s, effects };
};
const ready = () => go(initialFileView(), { type: 'load' }, { type: 'shown', dirty: false, payload: payload() }).state;

// --- The pure view machine -----------------------------------------------------------------------

test('view: loading -> ready tells the shell once, with the revision', () => {
  const { state, effects } = go(initialFileView(), { type: 'load' }, { type: 'shown', dirty: false, payload: payload({ revision: 7 }) });
  assert.equal(state.kind, 'ready');
  assert.deepEqual(effects, [{ type: 'tell', payload: payload({ revision: 7 }) }]);
});

test('view: changes while loading are not the writer’s and are not told', () => {
  const s = go(initialFileView(), { type: 'load' }).state;
  const { state, effects } = go(s, { type: 'change', counts: true, payload: payload() }, { type: 'ui', payload: payload() });
  assert.equal(state.kind, 'loading');
  assert.deepEqual(effects, []);
});

test('view: a writer’s change marks dirty, counts the edit and tells the bumped revision', () => {
  const { state, effects } = go(ready(), { type: 'change', counts: true, payload: payload({ revision: 1 }) });
  assert.equal(state.dirty, true);
  assert.equal(state.settling, true);
  assert.deepEqual(effects.map((e) => e.type), ['markChanged', 'tell', 'arm-settle']);
  assert.equal(effects[1].payload.revision, 2);
  assert.equal(effects[1].payload.dirty, true);
});

test('view (Finding 6): every edit is a new doc.state because the revision moves', () => {
  let s = ready();
  const told = [];
  for (let rev = 1; rev <= 3; rev++) {
    const r = go(s, { type: 'change', counts: true, payload: payload({ revision: rev }) });
    s = r.state;
    told.push(...r.effects.filter((e) => e.type === 'tell').map((e) => e.payload.revision));
  }
  assert.deepEqual(told, [2, 3, 4]);
});

test('view: identical doc.state is not repeated unless forced', () => {
  const s = ready();
  assert.deepEqual(go(s, { type: 'ui', payload: payload() }).effects, []);
  assert.deepEqual(go(s, { type: 'autosaved', dirty: false, force: false, payload: payload() }).effects, []);
  assert.deepEqual(go(s, { type: 'autosaved', dirty: false, force: true, payload: payload() }).effects.map((e) => e.type), ['tell']);
  assert.deepEqual(go(s, { type: 'ui', payload: payload({ flags: { read: true } }) }).effects.map((e) => e.type), ['tell']);
});

test('view: a non-writer change (panel peek) re-arms settle without counting', () => {
  const { state, effects } = go(ready(), { type: 'change', counts: false, payload: payload() });
  assert.equal(state.dirty, false);
  assert.deepEqual(effects.map((e) => e.type), ['arm-settle']);
});

test('view: settled takes the compared dirty flag (undo back to saved clears it)', () => {
  let s = go(ready(), { type: 'change', counts: true, payload: payload() }).state;
  const r = go(s, { type: 'settled', dirty: false, payload: payload({ revision: 3 }) });
  assert.equal(r.state.dirty, false);
  assert.equal(r.state.settling, false);
  assert.equal(r.effects[0].payload.dirty, false);
  assert.equal(r.effects[0].payload.revision, 3);
});

test('view: load while settling disarms the settle timer', () => {
  const s = go(ready(), { type: 'change', counts: true, payload: payload() }).state;
  const r = go(s, { type: 'load' });
  assert.equal(r.state.kind, 'loading');
  assert.deepEqual(r.effects, [{ type: 'disarm-settle' }]);
});

test('view (Finding 7): seal is absorbing and nothing after it is counted or told', () => {
  const settlingState = go(ready(), { type: 'change', counts: true, payload: payload() }).state;
  const sealed = go(settlingState, { type: 'seal' });
  assert.equal(sealed.state.kind, 'closing');
  assert.deepEqual(sealed.effects, [{ type: 'disarm-settle' }, { type: 'seal' }]);
  const after = go(
    sealed.state,
    { type: 'change', counts: true, payload: payload() },
    { type: 'ui', payload: payload({ flags: { read: true } }) },
    { type: 'autosaved', dirty: false, force: true, payload: payload() },
    { type: 'settled', dirty: false, payload: payload() },
    { type: 'load' },
    { type: 'seal' },
  );
  assert.equal(after.state.kind, 'closing');
  assert.deepEqual(after.effects, []);
});

test('view: unknown events throw', () => {
  assert.throws(() => transitionFileView(ready(), { type: 'nope' }), /unknown file view event/);
});

// --- Finding 13 (page side) ----------------------------------------------------------------------

test('recovered note: crash unless the shell says the quit was expected', () => {
  assert.equal(RECOVERED_UNEXPECTED, 'Recovered after Write On quit unexpectedly. Kept here until you save it to a file.');
  assert.equal(recoveredNote({ kind: 'recovered' }), RECOVERED_UNEXPECTED);
  assert.equal(recoveredNote({ kind: 'recovered', unexpected: true }), RECOVERED_UNEXPECTED);
  assert.equal(recoveredNote({ kind: 'recovered', unexpected: false }), RECOVERED_KEPT);
  assert.equal(RECOVERED_KEPT, 'Unsaved changes could not be written to the original file. Kept here until you save it to a file.');
  assert.equal(RECOVERED_KEPT.includes('unexpectedly'), false);
});

// --- AI client cancelAll -------------------------------------------------------------------------

function fakeNative() {
  const calls = [];
  const listeners = new Map();
  return {
    calls,
    emit: (event, payload) => listeners.get(event)?.(payload),
    on: (event, fn) => listeners.set(event, fn),
    call: (method, params) => (calls.push([method, params]), Promise.resolve(null)),
  };
}

test('ai client: cancelAll rejects every live request as canceled and tells the shell once each', async () => {
  const native = fakeNative();
  const ai = createAIClient(native);
  const texts = [];
  const a = ai.start({ messages: [] }, (t) => texts.push(t));
  const b = ai.start({ messages: [] }, (t) => texts.push(t));
  ai.cancelAll();
  for (const r of [a, b]) await assert.rejects(r.done, (e) => e.canceled === true);
  native.emit('ai.delta', { id: 'ai1', text: 'late' });
  assert.deepEqual(texts, [], 'nothing arrives after cancel');
  assert.deepEqual(native.calls.filter(([m]) => m === 'ai.cancel').map(([, p]) => p.id), ['ai1', 'ai2']);
  a.cancel();
  ai.cancelAll();
  assert.equal(native.calls.filter(([m]) => m === 'ai.cancel').length, 2, 'no second cancel for a settled request');
});

// --- files.js wired to the machines, with a stub page --------------------------------------------

import { parse } from '../../web/src/doc/format.ts';

function stubPage() {
  // Just enough of an element for features/dom.ts's typed lookups (`instanceof HTMLElement`).
  class FakeElement {
    classList = { on: false, toggle(_c, v) { this.on = v; } };
    scrollTop = 0;
    addEventListener() {}
  }
  globalThis.Element ??= FakeElement;
  globalThis.HTMLElement ??= FakeElement;
  const el = () => new globalThis.HTMLElement();
  const nodes = { save: el(), open: el(), scroll: el() };
  globalThis.document = { getElementById: (id) => nodes[id] };
  let state = parse('# Doc\n\nBody\n').state;
  const changeListeners = [];
  const editor = {
    get blocks() {
      return [];
    },
    getState: () => state,
    setState(next) {
      state = next;
      for (const fn of changeListeners) fn({ label: 'load', record: true });
    },
    type(html) {
      state = { ...state, html };
      for (const fn of changeListeners) fn({ label: 'typing', record: true });
    },
    on: (event, fn) => event === 'change' && changeListeners.push(fn),
    focus() {},
    select() {},
    canUndo: false,
    canRedo: false,
  };
  const ui = { get: () => false, on() {} };
  const commands = { register() {}, run() {} };
  const said = [];
  const tooltips = { say: (_el, text) => said.push(text) };
  const answers = new Map();
  const calls = [];
  const native = {
    calls,
    answers,
    call: (method, params) => (calls.push([method, params]), Promise.resolve(method === 'doc.autosave' ? { status: 'saved' } : null)),
    answer: (q, fn) => answers.set(q, fn),
    on() {},
  };
  return { nodes, editor, ui, commands, tooltips, said, native };
}

test('files: doc.state carries the revision, and a sealing flush stops AI before reading the text', async () => {
  const { createFiles } = await import('../../web/src/features/files.ts');
  const page = stubPage();
  const order = [];
  const files = createFiles({ ...page, onSeal: () => order.push('seal') });
  files.show({ kind: 'file', text: '# Doc\n\nBody\n', name: 'doc.md' });
  const states = () => page.native.calls.filter(([m]) => m === 'doc.state').map(([, p]) => p);
  assert.equal(typeof states().at(-1).revision, 'number');
  const before = states().at(-1).revision;
  page.editor.type('<p># Doc</p><p>Body more</p>');
  assert.equal(states().at(-1).revision, before + 1);
  assert.equal(states().at(-1).dirty, true);

  // A focus-loss flush does not seal: typing afterwards still counts.
  const plain = await page.native.answers.get('flush')({});
  assert.equal(plain.revision, before + 1);
  assert.deepEqual(order, []);
  page.editor.type('<p># Doc</p><p>Body more again</p>');
  assert.equal(states().at(-1).revision, before + 2);

  // The closing flush: seal first, then the snapshot.
  const getState = page.editor.getState;
  page.editor.getState = () => (order.push('read'), getState());
  const closing = await page.native.answers.get('flush')({ seal: true });
  assert.deepEqual(order.slice(0, 2), ['seal', 'read']);
  assert.equal(closing.revision, before + 2);
  const told = states().length;
  page.editor.type('<p># Doc</p><p>AI landed late</p>');
  assert.equal(states().length, told, 'nothing is told after the seal');
  await page.native.answers.get('flush')({ seal: true });
  assert.equal(order.filter((x) => x === 'seal').length, 1, 'sealed once');
});

test('files (Finding 13): recovered says "quit unexpectedly" only when the shell does not say otherwise', async () => {
  const { createFiles } = await import('../../web/src/features/files.ts');
  for (const [unexpected, note] of [[undefined, RECOVERED_UNEXPECTED], [true, RECOVERED_UNEXPECTED], [false, RECOVERED_KEPT]]) {
    const page = stubPage();
    const files = createFiles(page);
    files.show({ kind: 'recovered', text: '# Doc\n\nBody\n', name: 'Doc', ...(unexpected === undefined ? {} : { unexpected }) });
    assert.deepEqual(page.said, [note], `unexpected=${unexpected}`);
    assert.equal(page.nodes.save.classList.on, true, 'recovered starts dirty');
  }
});
