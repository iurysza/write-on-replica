// The keys the app comes with (design spec 6.13). As in the original the page's own use
// Control, on the Mac too, and the usual Command keys are there as well.
//
// `feature`: using it turns the tools on, out of read mode.
// `card: false`: not in the card that lists the shortcuts (the Mac's usual keys).
// `native`: the shell does it (a menu item of its own), not the page.

export const DEFAULTS = [
  { command: 'read', keys: ['Ctrl+Shift+R'], label: 'Read mode: just the text' },
  { command: 'alternatives', keys: ['Ctrl+Shift+A'], label: 'Alternatives for the selection or word', feature: true },
  { command: 'ai-alternatives', keys: ['Ctrl+Shift+G'], label: 'AI alternatives for the selection or word', feature: true },
  // In Vim's visual mode Tab and Shift+Tab are theirs too (features/vim.js).
  { command: 'alternatives.next', keys: ['Ctrl+N'], label: 'Caret on underlined text: its next version' },
  { command: 'alternatives.previous', keys: ['Ctrl+P'], label: 'Caret on underlined text: the one before' },
  // Only with the keyboard in the text, where typing is writing (features/tab.js).
  { command: 'text.tab', keys: ['Tab'], label: 'In the text: a tab', card: false },
  { command: 'text.tabBack', keys: ['Shift+Tab'], label: 'In the text: nothing, and the keyboard stays there', card: false },
  { command: 'ghost', keys: ['Ctrl+/'], label: 'Ghost it, or revive it', feature: true },
  { command: 'bold', keys: ['Ctrl+B', 'Cmd+B'], label: 'Bold, or not', feature: true },
  { command: 'italic', keys: ['Ctrl+I', 'Cmd+I'], label: 'Italic, or not', feature: true },
  { command: 'stash', keys: ['Ctrl+Shift+X'], label: 'Stash in Overflow', feature: true },
  { command: 'overflow', keys: ['Ctrl+Shift+D'], label: 'Overflow panel', feature: true },
  { command: 'review', keys: ['Ctrl+Shift+C'], label: 'Review sidebar', feature: true },
  { command: 'review.next', keys: ['Ctrl+Shift+]'], label: 'Review: Next note', card: false },
  { command: 'review.previous', keys: ['Ctrl+Shift+['], label: 'Review: Previous note', card: false },
  { command: 'review.apply', keys: ['Ctrl+Shift+Return'], label: 'Review: Apply active suggestion', card: false },
  { command: 'review.resolve', keys: ['Ctrl+Shift+E'], label: 'Review: Resolve active note', card: false },
  { command: 'source', keys: ['Ctrl+U'], label: 'The piece as Markdown, and its file', feature: true },
  { command: 'save', keys: ['Ctrl+S', 'Cmd+S'], label: 'Save' },
  { command: 'open', keys: ['Ctrl+O', 'Cmd+O'], label: 'Open' },
  { command: 'post', keys: ['Ctrl+Shift+P'], label: 'Post to X' },
  { command: 'use', keys: ['Ctrl+Return'], label: 'In Overflow: use it in the page' },
  { command: 'alternates', keys: [], label: 'Show or hide the marks of alternatives' },
  { command: 'lab', keys: ['Cmd+K'], label: 'The Lab', feature: true },
  { command: 'lab.apply', keys: ['Cmd+Return'], label: 'The Lab: Ghost all or Fix all', card: false },
  { command: 'lab.walk', keys: ['Cmd+Shift+Return'], label: 'The Lab: Walk through', card: false },
  { command: 'palette', keys: ['Cmd+P'], label: 'Command palette' },
  { command: 'shortcuts', keys: [], label: 'The card that lists the shortcuts' },
  { command: 'view.fontLarger', keys: ['Cmd+=', 'Cmd+Shift+='], label: 'Larger text' },
  { command: 'view.fontSmaller', keys: ['Cmd+-'], label: 'Smaller text' },
  { command: 'view.fontReset', keys: ['Cmd+0'], label: 'Text at its usual size' },
  { command: 'save-as', keys: ['Cmd+Shift+S'], label: 'Save As', card: false },
  { command: 'undo', keys: ['Cmd+Z', 'Ctrl+Z'], label: 'Undo', card: false },
  { command: 'redo', keys: ['Cmd+Shift+Z', 'Ctrl+Shift+Z'], label: 'Redo', card: false },
  { command: 'new', keys: ['Cmd+N'], label: 'New window', card: false, native: true },
  { command: 'close', keys: ['Cmd+W'], label: 'Close the window', card: false, native: true },
  { command: 'settings', keys: ['Cmd+,'], label: 'Settings', card: false, native: true },
  { command: 'minimize', keys: ['Cmd+M'], label: 'Minimize the window', card: false, native: true },
  { command: 'quit', keys: ['Cmd+Q'], label: 'Quit', card: false, native: true },
];
