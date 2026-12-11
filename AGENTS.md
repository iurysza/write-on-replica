# AGENTS.md

This is our repo (`fork` / `iurysza`), forked from `origin` (`joeysim`). We own its architecture, engineering standards, and direction.

Native macOS writing app: Swift shell (`Sources/WriteOn/`), zero-dependency `WKWebView` app (`web/`, 100% TypeScript in `web/src/**/*.ts`), CLI (`Sources/WriteOnCLI/`).

## Commands

- `npm run lint` — static checks, Swift/JS bridge parity, TypeScript checking and anti-slop (needs `npm ci --prefix tools/oxlint` once)
- `npm run typecheck` — strict TypeScript check (`deno check`, `deno.json`) of every `.ts` file in `web/src/`
- `npm run build:web` — bundle `web/src/main.ts` into `web/dist/app.js` with `bun build`; `scripts/ui-test.sh` and `scripts/build-app.sh` run it for you
- `npm run anti-slop` — Oxlint with the vendored anti-slop plugin (`tools/oxlint/`, `.oxlintrc.json`) over `web/src`, held at zero findings by a shrink-only baseline (`tools/oxlint/baseline.json`, now empty). Any finding fails, and `npm run lint` runs it too. Never suppress a rule or raise the baseline to pass. First run: `npm ci --prefix tools/oxlint`
- `npm test` — Node unit tests (Node 26 strips types natively, so tests import the `.ts` modules directly) and cached pure Swift state-machine tests
- `scripts/build-app.sh` — build `build/Write_On.app`; the bundle ships `web/dist/app.js`, not `web/src/`
- `scripts/ui-test.sh <name> --ai mock` — headless UI scenario (`tests/ui/<name>.js`, list in `tests/ui/features.txt`)
- `scripts/test-cli-review.sh` — CLI integration tests

## Architecture rules

- Keep zero runtime dependencies (`package.json`, `Package.swift`). Bun (bundling) and Deno (type checks) are the only web tools.
- `web/src/` is 100% TypeScript: strict, erasable syntax only (no enums, namespaces or parameter properties), `import type` for types, explicit `.ts` import extensions, no `any` and no `as unknown as`. `scripts/lint.mjs` fails on any `.js` file in `web/src/`.
- Outside data (Swift bridge payloads, CLI params, stored settings, parsed JSON) is typed `JsonValue`/`Incoming` from `web/src/types/json.ts` and read with its guards (`isString`, `isNumber`, `isJsonObject`, ...), never `unknown`, `typeof` checks or casts. A type assertion that cannot be designed away carries a `// SAFETY:` comment stating the invariant.
- Keep `web/src/doc/`, `web/src/keys/`, and `web/src/ai/` pure (no DOM or shell access). Use discriminated unions and exhaustive checks (`assertNever` from `web/src/types/assert.ts`) for state machines and effect switches instead of ad-hoc boolean flags.
- Every Swift/JS bridge message (excluding `test.*` harness methods) must be declared in `web/src/bridge-contract.ts` and typed in `web/src/types/bridge.ts`; `scripts/lint.mjs` enforces parity with `Sources/WriteOn/` and `web/src/`.

## Safety

- `origin` (`joeysim`) is upstream read-only; never push or open PRs there (our remote is `fork` / `iurysza`).
- Never touch `/Applications/Write_On.app`, never run `pkill WriteOn`, never request Accessibility or Screen Recording permissions.
- No `Co-authored-by` or agent commit trailers.
