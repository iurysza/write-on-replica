// The keys the app comes with (design spec 6.13). As in the original the page's own use
// Control, on the Mac too, and the usual Command keys are there as well.
//
// `feature`: using it turns the tools on, out of read mode.
// `card: false`: not in the card that lists the shortcuts (the Mac's usual keys).
// `native`: the shell does it (a menu item of its own), not the page.

import type { KeymapEntry } from '../types/keys.ts';

export const DEFAULTS = [
  { command: 'read', keys: ['Ctrl+Shift+R'], label: 'Read Mode' },
  { command: 'alternatives', keys: ['Ctrl+Shift+A'], label: 'Alternatives', feature: true },
  { command: 'ai-alternatives', keys: ['Ctrl+Shift+G'], label: 'AI Alternatives', feature: true },
  // In Vim's visual mode Tab and Shift+Tab are theirs too (features/vim.js).
  { command: 'alternatives.next', keys: ['Ctrl+N'], label: 'Next Alternative' },
  { command: 'alternatives.previous', keys: ['Ctrl+P'], label: 'Previous Alternative' },
  // Only with the keyboard in the text, where typing is writing (features/tab.js).
  { command: 'text.tab', keys: ['Tab'], label: 'Insert Tab', card: false },
  { command: 'text.tabBack', keys: ['Shift+Tab'], label: 'Keep Focus on Shift+Tab', card: false },
  { command: 'ghost', keys: ['Ctrl+/'], label: 'Ghost or Revive', feature: true },
  { command: 'bold', keys: ['Ctrl+B', 'Cmd+B'], label: 'Bold', feature: true },
  { command: 'italic', keys: ['Ctrl+I', 'Cmd+I'], label: 'Italic', feature: true },
  { command: 'code', keys: ['Cmd+E'], label: 'Inline Code', feature: true },
  { command: 'heading.1', keys: ['Cmd+Alt+1'], label: 'Heading 1', feature: true },
  { command: 'heading.2', keys: ['Cmd+Alt+2'], label: 'Heading 2', feature: true },
  { command: 'heading.3', keys: ['Cmd+Alt+3'], label: 'Heading 3', feature: true },
  { command: 'codeblock', keys: ['Cmd+Alt+C'], label: 'Code Block', feature: true },
  { command: 'quote', keys: ['Cmd+Alt+B'], label: 'Blockquote', feature: true },
  { command: 'list.bullet', keys: ['Cmd+Alt+U'], label: 'Bulleted List', feature: true },
  { command: 'list.number', keys: ['Cmd+Alt+O'], label: 'Numbered List', feature: true },
  { command: 'stash', keys: ['Ctrl+Shift+X'], label: 'Stash in Overflow', feature: true },
  { command: 'overflow', keys: ['Ctrl+Shift+D'], label: 'Overflow', feature: true },
  { command: 'review', keys: ['Ctrl+Shift+C'], label: 'Review Sidebar', feature: true },
  { command: 'review.next', keys: ['Ctrl+Shift+]'], label: 'Review: Next Note', card: false },
  { command: 'review.previous', keys: ['Ctrl+Shift+['], label: 'Review: Previous Note', card: false },
  { command: 'review.apply', keys: ['Ctrl+Shift+Return'], label: 'Review: Apply Suggestion', card: false },
  { command: 'review.resolve', keys: ['Ctrl+Shift+E'], label: 'Review: Resolve Note', card: false },
  { command: 'source', keys: ['Ctrl+U'], label: 'Markdown Source', feature: true },
  { command: 'save', keys: ['Ctrl+S', 'Cmd+S'], label: 'Save' },
  { command: 'open', keys: ['Ctrl+O', 'Cmd+O'], label: 'Open' },
  { command: 'post', keys: ['Ctrl+Shift+P'], label: 'Post to X' },
  { command: 'use', keys: ['Ctrl+Return'], label: 'Use Overflow Selection' },
  { command: 'alternates', keys: [], label: 'Show Alternative Marks' },
  { command: 'lab', keys: ['Cmd+K'], label: 'The Lab', feature: true },
  { command: 'lab.apply', keys: ['Cmd+Return'], label: 'The Lab: Apply All', card: false },
  { command: 'lab.walk', keys: ['Cmd+Shift+Return'], label: 'The Lab: Walk Through', card: false },
  { command: 'palette', keys: ['Cmd+P'], label: 'Command Palette' },
  { command: 'shortcuts', keys: [], label: 'Keyboard Shortcuts' },
  { command: 'view.fontLarger', keys: ['Cmd+=', 'Cmd+Shift+='], label: 'Larger Text' },
  { command: 'view.fontSmaller', keys: ['Cmd+-'], label: 'Smaller Text' },
  { command: 'view.fontReset', keys: ['Cmd+0'], label: 'Default Text Size' },
  { command: 'save-as', keys: ['Cmd+Shift+S'], label: 'Save As', card: false },
  { command: 'undo', keys: ['Cmd+Z', 'Ctrl+Z'], label: 'Undo', card: false },
  { command: 'redo', keys: ['Cmd+Shift+Z', 'Ctrl+Shift+Z'], label: 'Redo', card: false },
  { command: 'new', keys: ['Cmd+N'], label: 'New Window', card: false, native: true },
  { command: 'close', keys: ['Cmd+W'], label: 'Close Window', card: false, native: true },
  { command: 'settings', keys: ['Cmd+,'], label: 'Settings', card: false, native: true },
  { command: 'minimize', keys: ['Cmd+M'], label: 'Minimize Window', card: false, native: true },
  { command: 'quit', keys: ['Cmd+Q'], label: 'Quit', card: false, native: true },
] as const satisfies readonly KeymapEntry[];
