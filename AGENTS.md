# AGENTS.md

Native macOS writing app: Swift shell (`Sources/WriteOn/`), zero-dependency `WKWebView` app (`web/`), CLI (`Sources/WriteOnCLI/`).

## Commands

- `npm run lint` — static checks
- `npm test` — Node unit tests
- `scripts/build-app.sh` — build `build/Write_On.app` (`web/` edits need no rebuild)
- `scripts/ui-test.sh <name> --ai mock` — headless UI scenario (`tests/ui/<name>.js`, list in `tests/ui/features.txt`)
- `scripts/test-cli-review.sh` — CLI integration tests

## Safety

- `origin` (`joeysim`) is read-only; never push or open PRs there (fork is `fork` / `iurysza`).
- Never touch `/Applications/Write_On.app`, never run `pkill WriteOn`, never request Accessibility or Screen Recording permissions.
- No `Co-authored-by` or agent commit trailers.
