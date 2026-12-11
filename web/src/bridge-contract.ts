// Single source of truth for the Swift shell <-> WKWebView bridge message names.
// Type shapes live in web/src/types/bridge.ts; scripts/lint.mjs mechanically checks
// that Sources/WriteOn/*.swift and web/src/**/*.{ts,js} stay in parity with this manifest.
// `satisfies` makes each list name only real methods; the `Exhaustive` checks at the end
// make each list name all of them.

import type { PageToShellMethod, ShellEventName, ShellRequestName } from './types/bridge.ts';

/** Page -> Shell methods handled via `bridge.on(...)` in Swift and called via `native.call(...)` in JS. */
export const PAGE_TO_SHELL = Object.freeze([
  'ai.cancel',
  'ai.model',
  'ai.start',
  'app.command',
  'app.info',
  'app.ready',
  'browser.open',
  'clipboard.write',
  'doc.autosave',
  'doc.start',
  'doc.state',
  'file.open',
  'file.save',
  'keys.get',
  'keys.resolved',
  'log',
  'scan.capture',
  'scan.clear',
  'settings.get',
  'settings.set',
] as const satisfies readonly PageToShellMethod[]);

/** Shell -> Page push events emitted via `bridge.emit(...)` / AIClient in Swift and subscribed via `native.on(...)` in JS. */
export const SHELL_TO_PAGE_EVENTS = Object.freeze([
  'ai.delta',
  'ai.done',
  'ai.error',
  'doc.autosaved',
  'draft.opened',
  'file.opened',
  'keys.changed',
  'menu.command',
  'settings.changed',
] as const satisfies readonly ShellEventName[]);

/** Shell -> Page request/reply questions asked via `bridge.ask(...)` in Swift and answered via `native.answer(...)` in JS. */
export const SHELL_TO_PAGE_REQUESTS = Object.freeze([
  'cli.doc.read',
  'cli.review.batch',
  'cli.review.clear',
  'cli.review.close',
  'cli.review.comment',
  'cli.review.delete',
  'cli.review.focus',
  'cli.review.list',
  'cli.review.open',
  'cli.review.resolve',
  'cli.review.suggest',
  'cli.windowInfo',
  'flush',
  'save',
] as const satisfies readonly ShellRequestName[]);

/**
 * Methods that are legitimately invoked from Swift/injected scripts or test harnesses rather
 * than directly from `web/src/**` `native.call(...)` or `bridge.ask(...)`.
 */
export const SHELL_ONLY_OR_INJECTED = Object.freeze({
  pageToShell: Object.freeze(['app.info', 'log'] as const satisfies readonly PageToShellMethod[]),
  shellToPageRequests: Object.freeze(['save'] as const satisfies readonly ShellRequestName[]),
});

// Compile-time completeness: each list names every message its type declares. A gap shows
// as `{ missing: 'name' }` not satisfying `true`. Type-only: nothing of it runs.
type Exhaustive<Missing> = [Missing] extends [never] ? true : { missing: Missing };

type Assert<T extends true> = T;

export type BridgeContractComplete = [
  Assert<Exhaustive<Exclude<PageToShellMethod, (typeof PAGE_TO_SHELL)[number]>>>,
  Assert<Exhaustive<Exclude<ShellEventName, (typeof SHELL_TO_PAGE_EVENTS)[number]>>>,
  Assert<Exhaustive<Exclude<ShellRequestName, (typeof SHELL_TO_PAGE_REQUESTS)[number]>>>,
];
