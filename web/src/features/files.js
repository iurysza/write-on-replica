// Files (design spec 6.11). The shell does the reading and writing; the page knows what the
// document is, so it says what to write, debounces auto-saves so typing stays fast, and
// hands over its latest text whenever the shell flushes (on close, quit, focus loss or sleep).

import { serialize, parse, suggestedName } from '../doc/format.js';
import { createAutosaveController } from '../doc/autosave.js';
import { sampleState, blankState } from '../sample.js';

// After the last change, before working out whether there is anything pending to save and
// letting the Save icon say so. In the clips the icon follows the document, both ways,
// 0.42 s after each change.
const SETTLE_MS = 420;
const RECOVERED = 'Recovered after Write On quit unexpectedly. Kept here until you save it to a file.';
const heldNote = (name) =>
  `Not auto-saving “${name}”: its saved versions could not be read. Keeping a copy here. Save by hand to update the file.`;

export function createFiles({ editor, ui, commands, native, tooltips }) {
  const saveButton = document.getElementById('save');
  const openButton = document.getElementById('open');
  const scroller = document.getElementById('scroll');
  let dirty = false;
  let told = null; // what the shell was last told
  let loading = false;
  let settling = 0;

  const asIs = () => serialize(editor.getState());

  /** The Save icon lights while edits have not yet been persisted (or a file write failed). */
  function light() {
    saveButton.classList.toggle('is-on', dirty);
  }

  /** Keeps the shell up to date on the document's name, state and menu flags. */
  function tell({ force = false } = {}) {
    const state = {
      dirty,
      name: suggestedName(editor.blocks),
      // For the menu bar: its ticks, and whether Undo and Redo have anything to do.
      flags: { read: ui.get('read'), alternates: ui.get('alternates'), overflow: ui.get('overflow'), review: ui.get('review') },
      can: { undo: editor.canUndo, redo: editor.canRedo },
    };
    const key = JSON.stringify(state);
    if (!force && key === told) return;
    told = key;
    native.call('doc.state', state).catch(() => {});
  }

  const autosave = createAutosaveController({
    readSnapshot: () => ({ text: asIs(), name: suggestedName(editor.blocks) }),
    persist: (payload) => native.call('doc.autosave', payload),
    onState: ({ dirty: nextDirty, status, note }) => {
      dirty = nextDirty;
      light();
      // If a newer keystroke arrived mid-write, re-assert dirty=true to the shell.
      tell({ force: status === 'saved' && nextDirty });
      if (note) tooltips.say(saveButton, note, 8000);
    },
  });

  // Whether the document still differs from what is persisted: undoing a change back to
  // what was saved leaves nothing pending to save.
  function settle() {
    dirty = autosave.isDirtyText(asIs());
    light();
    tell();
  }

  editor.on('change', ({ label, record }) => {
    if (loading) return;
    // The panel looking at a word is not the writer's change, and waits to be compared like
    // everything else. Review notes persist via auto-save without entering the undo stack.
    if (record !== false || label === 'review') {
      dirty = true;
      autosave.markChanged();
    }
    tell();
    clearTimeout(settling);
    settling = setTimeout(settle, SETTLE_MS);
  });
  ui.on(tell);

  /** Shows what the shell handed over: `{ kind, text?, name? }` (see `doc.start`). */
  function show(start) {
    const hasText = start.kind === 'file' || start.kind === 'draft' || start.kind === 'held' || start.kind === 'recovered';
    const from = hasText ? parse(start.text) : null;
    loading = true;
    editor.setState(from?.state ?? (start.kind === 'welcome' ? sampleState() : blankState()));
    loading = false;
    scroller.scrollTop = 0;
    // The keyboard is in the text from the start: a window just opened can be typed in.
    editor.focus();
    editor.select({ block: 0, offset: 0 });
    clearTimeout(settling);
    const initialDirty = start.kind === 'recovered' || start.kind === 'held';
    const holdFile = start.kind === 'held' || (start.kind === 'file' && Boolean(from?.note));
    const initialProblem = start.kind === 'held' ? { status: 'held', note: heldNote(start.name) } : null;
    autosave.reset({ kind: start.kind === 'held' ? 'file' : start.kind, text: asIs(), dirty: initialDirty, holdFile, problem: initialProblem });
    dirty = initialDirty;
    light();
    tell();
    if (start.kind === 'held') tooltips.say(saveButton, heldNote(start.name), 8000);
    else if (start.kind === 'recovered') tooltips.say(saveButton, RECOVERED, 8000);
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
  native.answer('flush', () => autosave.prepareFlush());
  native.on('doc.autosaved', (outcome) => autosave.applyFlushed(outcome));
  native.on('file.opened', (file) => show({ kind: 'file', ...file }));
  native.on('draft.opened', (draft) => show(draft));

  return { show };
}
