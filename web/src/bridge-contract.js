// Single source of truth for the Swift shell <-> WKWebView bridge message names.
// Type shapes live in web/src/types/bridge.d.ts; scripts/lint.mjs mechanically checks
// that Sources/WriteOn/*.swift and web/src/**/*.js stay in parity with this manifest.

/** @typedef {import('./types/bridge.d.ts').PageToShellMethod} PageToShellMethod */
/** @typedef {import('./types/bridge.d.ts').ShellEventName} ShellEventName */
/** @typedef {import('./types/bridge.d.ts').ShellRequestName} ShellRequestName */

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
]);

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
]);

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
]);

/**
 * Methods that are legitimately invoked from Swift/injected scripts or test harnesses rather
 * than directly from `web/src/**` `native.call(...)` or `bridge.ask(...)`.
 */
export const SHELL_ONLY_OR_INJECTED = Object.freeze({
  pageToShell: Object.freeze(['app.info', 'log']),
  shellToPageRequests: Object.freeze(['save']),
});
