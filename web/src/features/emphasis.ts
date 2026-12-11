// Bold and italic: Ctrl+B and Ctrl+I, and Format ▸ Bold and Italic. Each acts on the
// selection, or on the word at the caret, and takes the mark off when all of it has it.
// Typing "**words**" or "*words*" is in editor.ts.

import { markPlan, setMark } from '../doc/blocks.ts';
import type { EmphasisMark } from '../doc/blocks.ts';
import type { Commands } from '../commands.ts';
import type { Editor } from '../editor/editor.ts';

const MARKS: readonly EmphasisMark[] = ['bold', 'italic'];

export function initEmphasis({ editor, commands }: { editor: Editor; commands: Commands }): void {
  for (const mark of MARKS) {
    commands.register(
      mark,
      () => {
        const selection = editor.selection();
        const plan = markPlan(editor.blocks, selection, mark);

        // Only enabled while there is a plan, and so a selection.
        if (!selection || !plan) return;
        editor.change(mark, (draft) => {
          draft.blocks = setMark(draft.blocks, plan.start, plan.end, mark, plan.on);
          draft.selection = { start: selection.start, end: selection.end };
        });
      },
      { enabled: () => Boolean(markPlan(editor.blocks, editor.selection(), mark)) },
    );
  }
}
