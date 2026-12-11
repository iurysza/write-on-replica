// Discriminated-union state, event, and effect types for Write On's pure JS state machines.
// Checked by TypeScript 5.9 via `npm run typecheck` (`deno check --config deno.json`).

export interface Pos {
  block: number;
  offset: number;
}

// --- M2: File view (web/src/doc/file-view.js) ------------------------------------------------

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

// --- M8: AI alternatives (web/src/doc/ai-alts-state.js) --------------------------------------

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

// --- M9: Alternatives panel (web/src/doc/panel-state.js) -------------------------------------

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

// --- M11: Lab trim cache (web/src/doc/trim-cache.js) -----------------------------------------

export type TrimCacheState =
  | { readonly kind: 'empty' }
  | { kind: 'reading'; key: string; entry: unknown }
  | { kind: 'kept'; key: string; outcome: unknown };

export type TrimCacheEffect = { type: 'cancel'; entry: unknown };

// --- M15: Vim mode (web/src/doc/vim-mode.js) -------------------------------------------------

export type VimOperator = 'd' | 'c' | 'y';

export type VimModeState =
  | { kind: 'off' }
  | { kind: 'insert' }
  | { kind: 'normal'; count: string; pendingOp: VimOperator | null; opCount: string }
  | { kind: 'visual'; linewise: boolean; anchor: Pos; cursor: Pos; count: string };

export type VimModeEffect =
  | { type: 'keysMode'; mode: 'insert' | 'normal' | 'visual' }
  | { type: 'breakUndoGroup' };

// --- M24: Native edit & IME session (web/src/doc/edit-session.js) ----------------------------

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

// --- M25: Modal overlay coordinator (web/src/doc/overlays.js) --------------------------------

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
