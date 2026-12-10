// Tab in the text. With the keyboard in the text and in a mode where typing is writing (Vim
// mode off, or its insert mode), Tab writes a tab character: in place of a selection if
// there is one, and as a step of its own to undo. Shift+Tab writes nothing and the keyboard
// stays in the text. Anywhere else (a row of the panel, Overflow, the Markdown view, a
// button) both keys are left to the browser, which moves to the next control or the one
// before. In Vim's normal mode Tab does nothing, and in its visual mode it is a key for
// versions (features/vim.js).

export function initTab({ editor, keys, commands, alternatives }) {
  const writing = () => document.activeElement === editor.root && keys.typing && !document.body.classList.contains('is-card');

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
