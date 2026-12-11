// Tab in the text. With the keyboard in the text and in a mode where typing is writing (Vim
// mode off, or its insert mode), Tab writes a tab character: in place of a selection if
// there is one, and as a step of its own to undo. Shift+Tab writes nothing and the keyboard
// stays in the text. Anywhere else (a row of the panel, Overflow, the Markdown view, a
// button), and while the Lab's menu, the Markdown view or a card is open, both keys are left to the browser, which moves to the next control or the one
// before. In Vim's normal mode Tab does nothing, and in its visual mode it is a key for
// versions (features/vim.js).

import type { Commands } from '../commands.ts';
import type { Editor } from '../editor/editor.ts';
import type { UI } from '../state.ts';
import type { Alternatives, Keys } from '../types/features.ts';

export interface TabOptions {
  editor: Editor;
  ui: UI;
  keys: Pick<Keys, 'typing'>;
  commands: Commands;
  alternatives: Pick<Alternatives, 'typed'>;
}

export function initTab({ editor, ui, keys, commands, alternatives }: TabOptions): void {
  // The Lab's menu, the Markdown view and the cards open over the text without taking the
  // keyboard out of it. With one of them open the two commands are not enabled, so Tab
  // writes nothing behind it and is left to whatever is open.
  const covered = (): boolean => Boolean(ui.get('lab') || ui.get('source') || ui.get('palette')) || document.body.classList.contains('is-card');
  const writing = (): boolean => document.activeElement === editor.root && keys.typing && !covered();

  commands.register(
    'text.tab',
    () => {
      const selection = editor.selection();

      if (!selection) return;
      // No key to coalesce on: each tab is one step, apart from the typing around it.
      editor.replace(selection, '\t', null);
      alternatives.typed();
    },
    { enabled: () => writing() && Boolean(editor.selection()), yields: true },
  );
  commands.register('text.tabBack', () => {}, { enabled: writing, yields: true });
}
