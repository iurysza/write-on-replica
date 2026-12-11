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
      editor.replace(selection, '\t', null);
      alternatives.typed();
    },
    { enabled: () => writing() && Boolean(editor.selection()), yields: true },
  );
  commands.register('text.tabBack', () => {}, { enabled: writing, yields: true });
}
