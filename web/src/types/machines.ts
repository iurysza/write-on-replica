// Discriminated-union state, event, and effect types for Write On's pure state machines.
// Type-only: imported with `import type`. Checked by `npm run typecheck`.

import type { Pos } from './doc.ts';

export type { Pos };

// --- M2: File view (web/src/doc/file-view.ts) ------------------------------------------------

export interface FileViewState {
  kind: 'loading' | 'ready' | 'closing';
  dirty: boolean;
  settling: boolean;
  told: string | null;
}

export type FileViewEffect =
  | { type: 'markChanged' }
  | { type: 'tell'; payload: Record<string, unknown> }
  | { type: 'arm-settle' }
  | { type: 'disarm-settle' }
  | { type: 'seal' };

// --- M8: AI alternatives (web/src/doc/ai-alts-state.ts) --------------------------------------

export type AIAltsEnded = { kind: 'ok' } | { kind: 'error'; message: string };

export type AIAltsState =
  | { readonly kind: 'idle' }
  | {
      kind: 'streaming';
      id: number;
      vid: string;
      returning: boolean;
      context: string | null;
      waiting: string[];
      shown: string[];
      ended: AIAltsEnded | null;
    }
  | { readonly kind: 'sealed' };

export type AIAltsEffect =
  | { type: 'cancel' }
  | { type: 'show'; text: string }
  | { type: 'commit'; vid: string; texts: string[]; returning: boolean }
  | { type: 'fail'; message: string }
  | { type: 'callOff' };

// --- M9: Alternatives panel (web/src/doc/panel-state.ts) -------------------------------------

export type PanelState =
  | { readonly kind: 'closed' }
  | {
      kind: 'browsing';
      vid: string;
      heldId: string | null;
      spot: Pos | null;
      draft: boolean;
      before: string | null;
    }
  | {
      kind: 'asking';
      vid: string;
      heldId: string | null;
      spot: Pos | null;
      arrived: string[];
      before: string | null;
    };

export type PanelEffect =
  | { type: 'cancelAI' }
  | { type: 'ask'; vid: string }
  | { type: 'commit' }
  | { type: 'failed'; reason: string };

// --- M11: Lab trim cache (web/src/doc/trim-cache.ts) -----------------------------------------

export type TrimCacheState =
  | { readonly kind: 'empty' }
  | { kind: 'reading'; key: string; entry: unknown }
  | { kind: 'kept'; key: string; outcome: unknown };

export type TrimCacheEffect = { type: 'cancel'; entry: unknown };

// --- M15: Vim mode (web/src/doc/vim-mode.ts) -------------------------------------------------

export type VimOperator = 'd' | 'c' | 'y';

export type VimModeState =
  | { kind: 'off' }
  | { kind: 'insert' }
  | { kind: 'normal'; count: string; pendingOp: VimOperator | null; opCount: string }
  | { kind: 'visual'; linewise: boolean; anchor: Pos; cursor: Pos; count: string };

export type VimModeEffect =
  | { type: 'keysMode'; mode: 'insert' | 'normal' | 'visual' }
  | { type: 'breakUndoGroup' };

// --- M24: Native edit & IME session (web/src/doc/edit-session.ts) ----------------------------

export type EditSessionState =
  | { readonly kind: 'idle' }
  | { kind: 'native'; before: unknown; key: string | null }
  | { kind: 'composing'; before: unknown; key: string | null };

export type EditSessionEvent =
  | { type: 'beforeInput'; before: unknown; key: string | null; canType?: boolean; inserts?: boolean }
  | { type: 'input' }
  | { type: 'compositionStart'; before: unknown; canType?: boolean }
  | { type: 'compositionEnd'; canType?: boolean }
  | { type: 'reset' };

export type EditSessionEffect =
  | { type: 'sync'; before: unknown; key: string | null }
  | { type: 'revert' }
  | { type: 'cancel' };

// --- M25: Modal overlay coordinator (web/src/doc/overlays.ts) --------------------------------

export type ActiveOverlay =
  | { kind: 'palette' }
  | { kind: 'card'; name?: string }
  | { kind: 'source' }
  | { kind: 'labMenu' };

export type OverlayState = { readonly kind: 'none' } | ActiveOverlay;

export type OverlayEvent =
  | { type: 'open'; overlay: ActiveOverlay }
  | { type: 'closed'; kind: ActiveOverlay['kind'] };

export type OverlayEffect =
  | { type: 'closeMenu' }
  | { type: 'close'; overlay: ActiveOverlay };

// --- M17: Held printable keys (web/src/keys/held-keys.ts) ------------------------------------

type HeldRange = import('./doc.ts').Range;

export type HeldKeysState =
  | { readonly kind: 'idle' }
  | { kind: 'holding'; text: string; selection: HeldRange | null };

export type HeldKeysEvent =
  | { type: 'hold'; ch: string; selection?: HeldRange | null }
  | { type: 'extend'; ch: string; selection?: HeldRange | null }
  | { type: 'flush'; resetPending?: boolean }
  | { type: 'clear'; resetPending?: boolean }
  | { type: 'timeout' };

export type HeldKeysEffect =
  | { type: 'cancelTimer' }
  | { type: 'startTimer' }
  | { type: 'resetPending' }
  | { type: 'write'; text: string; selection: HeldRange | null };

// --- M15: Vim mode events (web/src/doc/vim-mode.ts) ------------------------------------------

export type VimModeEvent =
  | { type: 'enable' }
  | { type: 'disable' }
  | { type: 'enterNormal' }
  | { type: 'enterInsert' }
  | { type: 'toggleVisual'; linewise: boolean; pos: Pos }
  | { type: 'enterVisualRange'; anchor: Pos; cursor: Pos; linewise: boolean }
  | { type: 'exitVisual' }
  | { type: 'updateVisualCursor'; cursor: Pos }
  | { type: 'digit'; ch: string }
  | { type: 'operator'; op: string }
  | { type: 'consumeMotion' }
  | { type: 'clearPending' };

// --- M1: Auto-save (web/src/doc/autosave.ts) -------------------------------------------------

export type AutosaveKind = 'clean' | 'scheduled' | 'writing' | 'problem' | 'sealed';
export type AutosaveTimer = 'debounce' | 'maxWait';
/** What the window was showing when the document was reset (`held` arrives as `file`). */
export type AutosaveStartKind = 'welcome' | 'blank' | 'file' | 'draft' | 'recovered';
/** Every status a write can end in, from the shell (`doc.autosave`) or the machine itself. */
export type AutosaveStatus = 'saved' | 'kept' | 'clean' | 'held' | 'missing' | 'conflict' | 'failed' | 'superseded';

/** A write's answer as it comes from the shell: untrusted, so every field may be missing. */
export interface AutosaveOutcome {
  status?: AutosaveStatus;
  note?: string | null;
  revision?: number;
  name?: string;
}

export interface AutosaveProblem {
  status: AutosaveStatus;
  note: string | null;
}

export interface AutosaveSnapshot {
  text: string;
  name: string;
}

export interface AutosaveWrite {
  rev: number;
  epoch: number;
  text: string;
  flushId: number;
}

export interface AutosaveFlush {
  rev: number;
  text: string;
  id: number;
}

export interface AutosavePayload {
  text: string;
  name: string;
  empty: boolean;
  pristine: boolean;
  holdFile: boolean;
}

export interface AutosaveState {
  kind: AutosaveKind;
  sealed: boolean;
  revision: number;
  savedRevision: number;
  savedText: string | null;
  initialText: string | null;
  startKind: AutosaveStartKind;
  holdFile: boolean;
  problem: AutosaveProblem | null;
  lastNotedStatus: AutosaveStatus | null;
  epoch: number;
  timers: Record<AutosaveTimer, boolean>;
  write: AutosaveWrite | null;
  rerun: boolean;
  flush: AutosaveFlush | null;
  flushSerial: number;
}

export type AutosaveEvent =
  | { type: 'reset'; kind: AutosaveStartKind; text: string; dirty?: boolean; holdFile?: boolean; problem?: AutosaveProblem | null }
  | { type: 'edit' }
  | { type: 'timer'; timer: AutosaveTimer; snapshot?: AutosaveSnapshot | null }
  | { type: 'run'; snapshot?: AutosaveSnapshot | null }
  | { type: 'persisted'; write: AutosaveWrite; outcome: AutosaveOutcome | null | undefined }
  | { type: 'prepareFlush'; snapshot: AutosaveSnapshot; seal?: boolean }
  | { type: 'flushed'; outcome: AutosaveOutcome | null | undefined }
  | { type: 'manualSave'; text: string; rev: number };

export type AutosaveEffect =
  | { type: 'arm'; timer: AutosaveTimer }
  | { type: 'disarm'; timer: AutosaveTimer }
  | { type: 'persist'; payload: AutosavePayload & { revision: number }; write: AutosaveWrite }
  | { type: 'state'; dirty: boolean; status: AutosaveStatus; note: string | null };

// --- M2: File view events (web/src/doc/file-view.ts) -----------------------------------------

/** The `doc.state` payload the page tells the shell. A type alias, so it fits `tell`'s record. */
export type FileViewPayload = {
  dirty: boolean;
  revision: number;
  name?: string;
  flags?: Record<string, unknown>;
  can?: { undo: boolean; redo: boolean };
};

export type FileViewEvent =
  | { type: 'load' }
  | { type: 'shown'; dirty: boolean; payload: FileViewPayload }
  | { type: 'change'; counts: boolean; payload: FileViewPayload }
  | { type: 'settled'; dirty: boolean; payload: FileViewPayload }
  | { type: 'autosaved'; dirty: boolean; force?: boolean; payload: FileViewPayload }
  | { type: 'ui'; payload: FileViewPayload }
  | { type: 'seal' };

// --- M8: AI alternatives events (web/src/doc/ai-alts-state.ts) -------------------------------

export type AIAltsEvent =
  | { type: 'start'; id: number; vid: string; returning?: boolean; context: string | null }
  | { type: 'accept'; id: number; texts: string[]; count: number }
  | { type: 'done'; id: number }
  | { type: 'error'; id: number; message: string }
  | { type: 'step'; id: number }
  | { type: 'edited'; context: string | null }
  | { type: 'stop' }
  | { type: 'seal' };

// --- M9: Alternatives panel events (web/src/doc/panel-state.ts) ------------------------------

export type PanelEvent =
  | { type: 'take'; vid: string; heldId?: string | null; spot?: Pos | null; draft?: boolean }
  | { type: 'close' }
  | { type: 'spot'; spot: Pos | null }
  | { type: 'letGo' }
  | { type: 'before'; before: string | null }
  | { type: 'draft'; draft: boolean }
  | { type: 'ask' }
  | { type: 'arrive'; text: string }
  | { type: 'finish' }
  | { type: 'fail'; reason: string }
  | { type: 'cancel' }
  | { type: 'travel'; draft?: boolean };

// --- M11: Lab trim cache events (web/src/doc/trim-cache.ts) ----------------------------------

export type TrimCacheEvent =
  | { type: 'start'; key: string; entry: unknown }
  | { type: 'settled'; entry: unknown; outcome: unknown }
  | { type: 'dropped'; entry: unknown }
  | { type: 'stop' }
  | { type: 'retarget'; key: string }
  | { type: 'forget' };
