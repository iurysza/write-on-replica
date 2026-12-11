// Files (design spec 6.11). The shell does the reading and writing; the page knows what the
// document is, so it says what to write, debounces auto-saves so typing stays fast, and
// hands over its latest text whenever the shell flushes (on close, quit, focus loss or sleep).

import { serialize, parse, suggestedName } from '../doc/format.ts';
import { createAutosaveController } from '../doc/autosave.ts';
import { initialFileView, transitionFileView, docStatePayload, recoveredNote } from '../doc/file-view.ts';
import { sampleState, blankState } from '../sample.ts';

// After the last change, before working out whether there is anything pending to save and
// letting the Save icon say so. In the clips the icon follows the document, both ways,
// 0.42 s after each change.
const SETTLE_MS = 420;
const heldNote = (name) =>
  `Not auto-saving “${name}”: its saved versions could not be read. Keeping a copy here. Save by hand to update the file.`;

/**
 * `onSeal` is called once, when the shell takes the last text of a closing window, before
 * that text is read: whatever could still change the document (AI answers on their way)
 * must stop there.
 */
export function createFiles({ editor, ui, commands, native, tooltips, onSeal = () => {} }) {
  const saveButton = document.getElementById('save');
  const openButton = document.getElementById('open');
  const scroller = document.getElementById('scroll');
  let view = initialFileView(); // see doc/file-view.js
  let settling = 0;

  const asIs = () => serialize(editor.getState());

  /** What `doc.state` says now: name, menu flags and the revision it is true of. */
  const payload = () =>
    docStatePayload({
      dirty: view.dirty,
      revision: autosave.revision,
      name: suggestedName(editor.blocks),
      // For the menu bar: its ticks, and whether Undo and Redo have anything to do.
      flags: { read: ui.get('read'), alternates: ui.get('alternates'), overflow: ui.get('overflow'), review: ui.get('review') },
      can: { undo: editor.canUndo, redo: editor.canRedo },
    });

  /** Runs the view machine and its effects. The Save icon lights while edits are pending. */
  function step(event) {
    const next = transitionFileView(view, event);
    view = next.state;
    for (const effect of next.effects) {
      if (effect.type === 'markChanged') autosave.markChanged();
      else if (effect.type === 'tell') native.call('doc.state', effect.payload).catch(() => {});
      else if (effect.type === 'arm-settle') {
        clearTimeout(settling);
        settling = setTimeout(settle, SETTLE_MS);
      } else if (effect.type === 'disarm-settle') clearTimeout(settling);
      else if (effect.type === 'seal') onSeal();
    }
    // The icon follows the document after it settles, not on each keystroke (see SETTLE_MS).
    if (event.type !== 'change' && event.type !== 'ui') saveButton.classList.toggle('is-on', view.dirty);
  }

  const autosave = createAutosaveController({
    readSnapshot: () => ({ text: asIs(), name: suggestedName(editor.blocks) }),
    persist: (data) => native.call('doc.autosave', data),
    // If a newer keystroke arrived mid-write, re-assert dirty=true to the shell.
    onState: ({ dirty, status, note }) => {
      step({ type: 'autosaved', dirty, force: status === 'saved' && dirty, payload: payload() });
      if (note) tooltips.say(saveButton, note, 8000);
    },
  });

  // Whether the document still differs from what is persisted: undoing a change back to
  // what was saved leaves nothing pending to save.
  function settle() {
    step({ type: 'settled', dirty: autosave.isDirtyText(asIs()), payload: payload() });
  }

  // The panel looking at a word is not the writer's change, and waits to be compared like
  // everything else. Review notes persist via auto-save without entering the undo stack.
  editor.on('change', ({ label, record }) => {
    step({ type: 'change', counts: record !== false || label === 'review', payload: payload() });
  });
  ui.on(() => step({ type: 'ui', payload: payload() }));

  /** Shows what the shell handed over: `{ kind, text?, name?, unexpected? }` (see `doc.start`). */
  function show(start) {
    const hasText = start.kind === 'file' || start.kind === 'draft' || start.kind === 'held' || start.kind === 'recovered';
    const from = hasText ? parse(start.text) : null;
    step({ type: 'load' });
    if (view.kind !== 'loading') return; // a closing window takes no new document
    editor.setState(from?.state ?? (start.kind === 'welcome' ? sampleState() : blankState()));
    scroller.scrollTop = 0;
    // The keyboard is in the text from the start: a window just opened can be typed in.
    editor.focus();
    editor.select({ block: 0, offset: 0 });
    const initialDirty = start.kind === 'recovered' || start.kind === 'held';
    const holdFile = start.kind === 'held' || (start.kind === 'file' && Boolean(from?.note));
    const initialProblem = start.kind === 'held' ? { status: 'held', note: heldNote(start.name) } : null;
    autosave.reset({ kind: start.kind === 'held' ? 'file' : start.kind, text: asIs(), dirty: initialDirty, holdFile, problem: initialProblem });
    step({ type: 'shown', dirty: initialDirty, payload: payload() });
    if (start.kind === 'held') tooltips.say(saveButton, heldNote(start.name), 8000);
    else if (start.kind === 'recovered') tooltips.say(saveButton, recoveredNote(start), 8000);
    else if (from?.note) tooltips.say(openButton, holdFile ? `${from.note} Auto-save is off until you save by hand.` : from.note, 8000);
  }

  async function save({ as = false } = {}) {
    const rev = autosave.revision;
    const text = asIs();
    const outcome = await native.call('file.save', { text, as });
    if (!outcome?.saved) return { saved: false };
    autosave.applyManualSave(text, rev);
    settle();
    return { saved: true };
  }

  commands.register('save', () => void save().catch(() => {}));
  commands.register('save-as', () => void save({ as: true }).catch(() => {}));
  commands.register('open', () => void native.call('file.open').catch(() => {}));
  saveButton.addEventListener('click', () => commands.run('save'));
  openButton.addEventListener('click', () => commands.run('open'));

  native.answer('save', () => save());
  // A closing window's flush seals the page first: AI stops, then the last text is read.
  native.answer('flush', (params) => {
    const seal = params?.seal === true;
    if (seal) step({ type: 'seal' });
    return autosave.prepareFlush({ seal });
  });
  native.on('doc.autosaved', (outcome) => autosave.applyFlushed(outcome));
  native.on('file.opened', (file) => show({ kind: 'file', ...file }));
  native.on('draft.opened', (draft) => show(draft));

  return { show };
}
