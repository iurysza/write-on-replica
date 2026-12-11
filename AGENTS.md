# AGENTS.md

This is our repo (`fork` / `iurysza`), forked from `origin` (`joeysim`). We own its architecture, engineering standards, and direction.

Native macOS writing app: Swift shell (`Sources/WriteOn/`), zero-dependency `WKWebView` app (`web/`), CLI (`Sources/WriteOnCLI/`).

## Commands

- `npm run lint` — static checks, Swift/JS bridge parity, and TypeScript checking
- `npm run typecheck` — TypeScript check (`deno check`) on pure JS modules (`web/src/doc/`, `web/src/keys/`, `web/src/ai/`), `web/src/native.js`, `web/src/state.js`, and `web/src/bridge-contract.js`
- `npm run anti-slop` — Oxlint with the vendored anti-slop plugin (`tools/oxlint/`, `.oxlintrc.json`) over `web/src`, held to a shrink-only baseline (`tools/oxlint/baseline.json`). New findings fail; never raise the baseline to pass. First run: `npm ci --prefix tools/oxlint`
- `npm test` — Node unit tests and cached pure Swift state-machine tests
- `scripts/build-app.sh` — build `build/Write_On.app` (`web/` edits need no rebuild)
- `scripts/ui-test.sh <name> --ai mock` — headless UI scenario (`tests/ui/<name>.js`, list in `tests/ui/features.txt`)
- `scripts/test-cli-review.sh` — CLI integration tests

## Architecture rules

- Keep zero runtime dependencies (`package.json`, `Package.swift`) and zero build step for `web/` edits.
- Keep `web/src/doc/`, `web/src/keys/`, and `web/src/ai/` pure and TypeScript-checked (`deno.json`, `web/src/types/`). Use discriminated unions and exhaustive checks for state machines instead of ad-hoc boolean flags.
- Every Swift/JS bridge message (excluding `test.*` harness methods) must be declared in `web/src/bridge-contract.js` and typed in `web/src/types/bridge.d.ts`; `scripts/lint.mjs` enforces parity with `Sources/WriteOn/` and `web/src/`.

## Safety

- `origin` (`joeysim`) is upstream read-only; never push or open PRs there (our remote is `fork` / `iurysza`).
- Never touch `/Applications/Write_On.app`, never run `pkill WriteOn`, never request Accessibility or Screen Recording permissions.
- No `Co-authored-by` or agent commit trailers.
