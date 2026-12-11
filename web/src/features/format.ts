// Block-level formatting commands: Heading 1-3, Code Block, Blockquote, Bulleted List and
// Numbered List. Strictly command-driven (Format menu, Cmd+P Command Palette, shortcuts).

import { toggleBlockKind, toggleHeading } from '../doc/blocks.ts';
import type { Commands } from '../commands.ts';
import type { Editor } from '../editor/editor.ts';
import type { RichBlockKind } from '../types/doc.ts';

const HEADINGS: readonly [string, number][] = [
  ['heading.1', 1],
  ['heading.2', 2],
  ['heading.3', 3],
];

const BLOCK_KINDS: readonly [string, RichBlockKind][] = [
  ['codeblock', 'code'],
  ['quote', 'quote'],
  ['list.bullet', 'ul'],
  ['list.number', 'ol'],
];

export function initFormat({ editor, commands }: { editor: Editor; commands: Commands }): void {
  const hasSelection = (): boolean => Boolean(editor.selection());

  for (const [command, level] of HEADINGS) {
    commands.register(
      command,
      () => {
        const selection = editor.selection();

        if (!selection) return;
        editor.change(command, (draft) => {
          draft.blocks = toggleHeading(draft.blocks, selection, level);
          draft.selection = { start: selection.start, end: selection.end };
        });
      },
      { enabled: hasSelection },
    );
  }

  for (const [command, kind] of BLOCK_KINDS) {
    commands.register(
      command,
      () => {
        const selection = editor.selection();

        if (!selection) return;
        editor.change(command, (draft) => {
          draft.blocks = toggleBlockKind(draft.blocks, selection, kind);
          draft.selection = { start: selection.start, end: selection.end };
        });
      },
      { enabled: hasSelection },
    );
  }
}
