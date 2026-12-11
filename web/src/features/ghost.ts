// Ghost text (design spec 6.7): dim a passage where it stands, so the piece can be read
// without it, and bring it back later. What the command acts on is worked out in
// doc/ghost.ts; the dimming itself is a rule in styles/editor.css.

import { ghostPlan, applyGhost } from '../doc/ghost.ts';
import type { Commands } from '../commands.ts';
import type { Editor } from '../editor/editor.ts';

export function initGhost({ editor, commands }: { editor: Editor; commands: Commands }): void {
  commands.register(
    'ghost',
    () => {
      const selection = editor.selection();
      const plan = ghostPlan(editor.blocks, selection);

      // Only enabled while there is a plan, and so a selection.
      if (!selection || !plan) return;
      editor.change(plan.revive ? 'revive' : 'ghost', (draft) => {
        draft.blocks = applyGhost(draft.blocks, plan);
        // The selection stays as it was. Over ghosted words it shows as dim as they are.
        draft.selection = { start: selection.start, end: selection.end };
      });
    },
    { enabled: () => Boolean(ghostPlan(editor.blocks, editor.selection())) },
  );
}
