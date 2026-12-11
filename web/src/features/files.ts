// Files (design spec 6.11). The shell does the reading and writing; the page knows what the
// document is, so it says what to write, debounces auto-saves so typing stays fast, and
// hands over its latest text whenever the shell flushes (on close, quit, focus loss or sleep).

import { serialize, parse, suggestedName } from '../doc/format.ts';
import { createAutosaveController } from '../doc/autosave.ts';
import { initialFileView, transitionFileView, docStatePayload, recoveredNote } from '../doc/file-view.ts';
import { sampleState, blankState } from '../sample.ts';
import { assertNever } from '../types/assert.ts';
import { byId } from './dom.ts';
import type { Commands } from '../commands.ts';
import type { Editor } from '../editor/editor.ts';
import type { Native } from '../native.ts';
import type { UI } from '../state.ts';
import type { DocStartPayload } from '../types/bridge.ts';
import type { AutosaveProblem, FileViewEvent, FileViewPayload, FileViewState } from '../types/machines.ts';
import type { Tooltips } from './tooltips.ts';

const SETTLE_MS = 420;

const heldNote = (name: string): string =>
  `Not auto-saving “${name}”: its saved versions could not be read. Keeping a copy here. Save by hand to update the file.`;

export interface FilesOptions {
  editor: Editor;
  ui: UI;
  commands: Commands;
  native: Native;
  tooltips: Tooltips;
  onSeal?: () => void;
}

export interface Files {
  show(start: DocStartPayload): void;
}

export function createFiles({ editor, ui, commands, native, tooltips, onSeal = () => {} }: FilesOptions): Files {
  const saveButton = byId('save', HTMLElement);
  const openButton = byId('open', HTMLElement);
  const scroller = byId('scroll', HTMLElement);
  let view: FileViewState = initialFileView();
  let settling: ReturnType<typeof setTimeout> | undefined;

  const asIs = (): string => serialize(editor.getState());

  const payload = (): FileViewPayload =>
    docStatePayload({
      dirty: view.dirty,
      revision: autosave.revision,
      name: suggestedName(editor.blocks),
      flags: { read: ui.get('read'), alternates: ui.get('alternates'), overflow: ui.get('overflow'), review: ui.get('review') },
      can: { undo: editor.canUndo, redo: editor.canRedo },
    });

  function step(event: FileViewEvent): void {
    const next = transitionFileView(view, event);

    view = next.state;

    for (const effect of next.effects) {
      switch (effect.type) {
        case 'markChanged':
          autosave.markChanged();
          break;
        case 'tell':
          native.call('doc.state', effect.payload).catch(() => {});
          break;
        case 'arm-settle':
          clearTimeout(settling);
          settling = setTimeout(settle, SETTLE_MS);
          break;
        case 'disarm-settle':
          clearTimeout(settling);
          break;
        case 'seal':
          onSeal();
          break;
        default:
          assertNever(effect, 'file-view effect');
      }
    }

    if (event.type !== 'change' && event.type !== 'ui') saveButton.classList.toggle('is-on', view.dirty);
  }

  const autosave = createAutosaveController({
    readSnapshot: () => ({ text: asIs(), name: suggestedName(editor.blocks) }),
    persist: (data) => native.call('doc.autosave', data),
    onState: ({ dirty, status, note }) => {
      step({ type: 'autosaved', dirty, force: status === 'saved' && dirty, payload: payload() });

      if (note) tooltips.say(saveButton, note, 8000);
    },
  });

  function settle(): void {
    step({ type: 'settled', dirty: autosave.isDirtyText(asIs()), payload: payload() });
  }

  // The panel looking at a word is not the writer's change, and waits to be compared like
  // everything else. Review notes persist via auto-save without entering the undo stack.
  editor.on('change', ({ label, record }) => {
    step({ type: 'change', counts: record !== false || label === 'review', payload: payload() });
  });
  ui.on(() => step({ type: 'ui', payload: payload() }));

  function show(start: DocStartPayload): void {
    const from = 'text' in start ? parse(start.text) : null;

    step({ type: 'load' });

    if (view.kind !== 'loading') return;
    editor.setState(from?.state ?? (start.kind === 'welcome' ? sampleState() : blankState()));
    scroller.scrollTop = 0;
    editor.focus();
    editor.select({ block: 0, offset: 0 });
    const initialDirty = start.kind === 'recovered' || start.kind === 'held';
    const holdFile = start.kind === 'held' || (start.kind === 'file' && Boolean(from?.note));
    const initialProblem: AutosaveProblem | null = start.kind === 'held' ? { status: 'held', note: heldNote(start.name) } : null;

    autosave.reset({ kind: start.kind === 'held' ? 'file' : start.kind, text: asIs(), dirty: initialDirty, holdFile, problem: initialProblem });
    step({ type: 'shown', dirty: initialDirty, payload: payload() });

    if (start.kind === 'held') tooltips.say(saveButton, heldNote(start.name), 8000);
    else if (start.kind === 'recovered') tooltips.say(saveButton, recoveredNote(start), 8000);
    else if (from?.note) tooltips.say(openButton, holdFile ? `${from.note} Auto-save is off until you save by hand.` : from.note, 8000);
  }

  async function save({ as = false }: { as?: boolean } = {}): Promise<boolean> {
    const rev = autosave.revision;
    const text = asIs();
    const outcome = await native.call('file.save', { text, as });

    if (!outcome?.saved) return false;
    autosave.applyManualSave(text, rev);
    settle();

    return true;
  }

  commands.register('save', () => void save().catch(() => {}));
  commands.register('save-as', () => void save({ as: true }).catch(() => {}));
  commands.register('open', () => void native.call('file.open').catch(() => {}));
  saveButton.addEventListener('click', () => commands.run('save'));
  openButton.addEventListener('click', () => commands.run('open'));

  native.answer('save', () => save());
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
