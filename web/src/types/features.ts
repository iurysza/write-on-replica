// The keyboard and alternatives handles, as the features that use them see them. The real
// types live with their factories (features/shortcuts.ts, features/alternatives.ts); this
// file re-exports them so older imports keep one name for each. Type-only.

export type { Keys, KeysListener, ListedShortcut } from '../features/shortcuts.ts';

export type { Alternatives } from '../features/alternatives.ts';
