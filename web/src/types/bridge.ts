// Typed Swift shell <-> WKWebView bridge contract.
// Keep message names in sync with web/src/bridge-contract.ts (enforced by scripts/lint.mjs).

export interface AppInfo {
  inApp: boolean;
  version: string;
}

export interface InterfaceSettings {
  read?: boolean;
  alternates?: boolean;
  sound?: boolean;
  vim?: boolean;
  vimVisualLines?: boolean;
  textSize?: number;
  textWidth?: string;
  uiSize?: string;
  font?: string;
  /** The id of the theme the window is in (Themes.swift `told`), e.g. 'write-on'. */
  theme?: string;
  themeMode?: string;
  themeLight?: string;
  themeDark?: string;
  translucent?: boolean;
  translucency?: number;
  scanStrength?: string;
  scanSpeed?: string;
  scanStyle?: string;
}

export interface SettingsChangedPayload extends InterfaceSettings {
  _generation?: number;
}

export type DocStartPayload =
  | { kind: 'welcome' }
  | { kind: 'blank' }
  | { kind: 'file'; text: string; name: string }
  | { kind: 'draft'; text: string; name?: string }
  | { kind: 'held'; text: string; name: string }
  | { kind: 'recovered'; text: string; name?: string; unexpected?: boolean };

export interface DocStateParams {
  dirty: boolean;
  revision: number;
  /** The name a save would suggest. */
  name?: string;
  /** The view flags the menu bar ticks. */
  flags?: { read: boolean; alternates: boolean; overflow: boolean; review: boolean };
  /** Whether Undo and Redo have anything to do. */
  can?: { undo: boolean; redo: boolean };
}

export interface DocAutosaveParams {
  text: string;
  name?: string;
  empty?: boolean;
  pristine?: boolean;
  holdFile?: boolean;
  revision?: number;
}

export interface DocAutosaveOutcome {
  status: 'saved' | 'clean' | 'held' | 'missing' | 'conflict' | 'failed' | 'superseded';
  revision?: number;
  name?: string;
  detail?: string;
}

export interface FileSaveParams {
  text: string;
  as?: boolean;
}

export interface FileSaveReply {
  saved: boolean;
  name?: string;
}

export interface KeysResolvedParams {
  menu: Record<string, string>;
  problems: string[];
  /** The problems the shell's dialog reports (KeyBindings.swift); `problems` when absent. */
  dialogProblems?: string[];
  template: string;
  catalog: unknown[];
  invalidJson?: string | null;
}

/** One message of a conversation with the model. */
export interface AIStartMessage {
  role: string;
  content: string;
}

/** What `ai.start` sends; AIClient.swift reads these keys. */
export interface AIStartParams {
  id: string;
  messages: AIStartMessage[];
  maxTokens?: number;
  effort?: string;
  schema?: Record<string, unknown>;
}

export interface ScanCaptureParams {
  x?: number;
  y?: number;
  w?: number;
  h?: number;
  afterUpdates?: boolean;
}

export interface ScanCaptureReply {
  url: string;
  width: number;
  height: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface FlushParams {
  closing?: boolean;
  seal?: boolean;
}

/** The page's last text, as DocumentWindowController.swift reads it. */
export interface FlushReply {
  text: string;
  name: string;
  empty: boolean;
  pristine: boolean;
  holdFile: boolean;
  /** Whether it differs from what was saved (or a file problem stands). */
  changed: boolean;
  revision: number;
}

export interface BridgePageToShell {
  'ai.cancel': { params: { id: string }; reply: null };
  'ai.model': { params?: Record<string, never>; reply: { model: string | null } | null };
  'ai.start': { params: AIStartParams; reply: null };
  'app.command': { params: { name: string }; reply: null };
  'app.info': { params?: Record<string, never>; reply: AppInfo };
  'app.ready': { params?: Record<string, never>; reply: null };
  'browser.open': { params: { url: string }; reply: null };
  'clipboard.write': { params: { text: string }; reply: null };
  'doc.autosave': { params: DocAutosaveParams; reply: DocAutosaveOutcome };
  'doc.start': { params?: Record<string, never>; reply: DocStartPayload };
  'doc.state': { params: DocStateParams; reply: null };
  'file.open': { params?: Record<string, never>; reply: null };
  'file.save': { params: FileSaveParams; reply: FileSaveReply };
  'keys.get': { params?: Record<string, never>; reply: { text: string | null } };
  'keys.resolved': { params: KeysResolvedParams; reply: null };
  log: { params: { level: string; message: string }; reply: null };
  'scan.capture': { params: ScanCaptureParams; reply: ScanCaptureReply | null };
  'scan.clear': { params?: Record<string, never>; reply: null };
  'settings.get': { params?: Record<string, never>; reply: InterfaceSettings };
  'settings.set': { params: Partial<InterfaceSettings>; reply: null };
}

export interface BridgeShellEvents {
  'ai.delta': { id: string; text: string };
  'ai.done': { id: string };
  'ai.error': { id: string; message: string; cutShort?: boolean };
  'doc.autosaved': DocAutosaveOutcome;
  'draft.opened': Extract<DocStartPayload, { kind: 'draft' | 'held' | 'recovered' }>;
  'file.opened': { text: string; name: string };
  'keys.changed': { text: string | null };
  'menu.command': { name: string };
  'settings.changed': SettingsChangedPayload;
}

/**
 * What `writeon review comment|suggest` sends (WriteOnCLI/main.swift), and each item of
 * `review batch`. It comes from outside, so every field is unknown until review.ts parses it.
 */
export interface CliReviewParams {
  kind?: unknown;
  general?: unknown;
  block?: unknown;
  quote?: unknown;
  occurrence?: unknown;
  body?: unknown;
  author?: unknown;
  replace?: unknown;
}

export interface BridgeShellRequests {
  'cli.doc.read': { params: Record<string, unknown>; reply: Record<string, unknown> };
  'cli.review.batch': { params: { items?: unknown }; reply: Record<string, unknown> };
  'cli.review.clear': { params: { resolvedOnly?: unknown }; reply: Record<string, unknown> };
  'cli.review.close': { params: Record<string, unknown>; reply: Record<string, unknown> };
  'cli.review.comment': { params: CliReviewParams; reply: Record<string, unknown> };
  'cli.review.delete': { params: { id?: unknown }; reply: Record<string, unknown> };
  'cli.review.focus': { params: { id?: unknown }; reply: Record<string, unknown> };
  'cli.review.list': { params: { status?: unknown }; reply: Record<string, unknown> };
  'cli.review.open': { params: Record<string, unknown>; reply: Record<string, unknown> };
  'cli.review.resolve': { params: { id?: unknown }; reply: Record<string, unknown> };
  'cli.review.suggest': { params: CliReviewParams; reply: Record<string, unknown> };
  'cli.windowInfo': { params: Record<string, unknown>; reply: { words: number; chars: number; reviewCount: number } };
  flush: { params: FlushParams; reply: FlushReply };
  save: { params: Record<string, unknown>; reply: boolean };
}

export type PageToShellMethod = keyof BridgePageToShell;
export type ShellEventName = keyof BridgeShellEvents;
export type ShellRequestName = keyof BridgeShellRequests;

declare global {
  interface Window {
    webkit?: {
      messageHandlers?: {
        writeon?: {
          postMessage(body: { method: string; params: Record<string, unknown> }): Promise<unknown>;
        };
      };
    };
  }
  // deno-lint-ignore no-var
  var webkit: Window['webkit'];
  // deno-lint-ignore no-var
  var __writeon: {
    emit(event: string, payload: unknown): void;
    answer(question: string, params?: Record<string, unknown>): Promise<unknown>;
  };
}
