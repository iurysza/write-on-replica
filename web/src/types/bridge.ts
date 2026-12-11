// Typed Swift shell <-> WKWebView bridge contract.
// Keep message names in sync with web/src/bridge-contract.ts (enforced by scripts/lint.mjs).

import type {
  CliDocRead,
  CliReviewList,
  CliReviewPanel,
  ReviewAdded,
  ReviewBatchResult,
  ReviewCleared,
  ReviewDeleted,
  ReviewFailure,
  ReviewStatusChange,
} from '../features/review.ts';
import type { JsonObject, JsonValue, Incoming } from './json.ts';
import type { CatalogItem } from './keys.ts';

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
  catalog: CatalogItem[];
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
  schema?: JsonObject;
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

/** What the shell sends with `flush` (DocumentWindowController.swift): JSON, read field by field. */
export interface FlushParams {
  closing?: Incoming;
  seal?: Incoming;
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
 * `review batch`. It comes from outside, so every field is raw JSON until review.ts parses it.
 */
export interface CliReviewParams {
  kind?: Incoming;
  general?: Incoming;
  block?: Incoming;
  quote?: Incoming;
  occurrence?: Incoming;
  body?: Incoming;
  author?: Incoming;
  replace?: Incoming;
}

/**
 * Questions the shell asks (`Bridge.ask`). Their params are JSON from Swift, so every field
 * is `Incoming` until the answer reads it.
 */
export interface BridgeShellRequests {
  'cli.doc.read': { params: JsonObject; reply: CliDocRead };
  'cli.review.batch': { params: { items?: Incoming }; reply: ReviewBatchResult };
  'cli.review.clear': { params: { resolvedOnly?: Incoming }; reply: ReviewCleared };
  'cli.review.close': { params: JsonObject; reply: CliReviewPanel };
  'cli.review.comment': { params: CliReviewParams; reply: ReviewAdded | ReviewFailure };
  'cli.review.delete': { params: { id?: Incoming }; reply: ReviewDeleted | ReviewFailure };
  'cli.review.focus': { params: { id?: Incoming }; reply: ReviewAdded | ReviewFailure };
  'cli.review.list': { params: { status?: Incoming }; reply: CliReviewList };
  'cli.review.open': { params: JsonObject; reply: CliReviewPanel };
  'cli.review.resolve': { params: { id?: Incoming }; reply: ReviewStatusChange | ReviewFailure };
  'cli.review.suggest': { params: CliReviewParams; reply: ReviewAdded | ReviewFailure };
  'cli.windowInfo': { params: JsonObject; reply: { words: number; chars: number; reviewCount: number } };
  flush: { params: FlushParams; reply: FlushReply };
  save: { params: JsonObject; reply: boolean };
}

export type PageToShellMethod = keyof BridgePageToShell;

export type ShellEventName = keyof BridgeShellEvents;

export type ShellRequestName = keyof BridgeShellRequests;

/** What any page method may be sent with. */
export type PageParams = BridgePageToShell[PageToShellMethod]['params'];

/** Any answer the page gives the shell. */
export type ShellReply = BridgeShellRequests[ShellRequestName]['reply'];

/** What the page sends the shell's message handler (Bridge.swift). */
export interface BridgeMessage {
  method: PageToShellMethod;
  params: PageParams | Record<string, never>;
}

/** The handler WKWebView exposes for the `writeon` message name. */
export interface WriteOnMessageHandler {
  postMessage(body: BridgeMessage): Promise<JsonValue>;
}

/** What WKWebView puts on `window.webkit`. */
export interface WebkitBridge {
  messageHandlers?: { writeon?: WriteOnMessageHandler };
}

/**
 * The shell's way into the page (`window.__writeon`). Swift evaluates calls to it, so its
 * arguments are whatever JSON the shell sends: native.ts decodes them.
 */
export interface ShellDoor {
  emit(event: string, payload: JsonValue): void;
  answer(question: string, params?: JsonObject): Promise<ShellReply | null>;
}

declare global {
  // deno-lint-ignore no-var
  var webkit: WebkitBridge | undefined;
  // deno-lint-ignore no-var
  var __writeon: ShellDoor;

  interface Window {
    webkit?: WebkitBridge;
  }
}
