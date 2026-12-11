# Anti-slop provenance

Source: [dmmulroy/anti-slop](https://github.com/dmmulroy/anti-slop), commit `63dbb09`
(2026-11-20), path `skills/install-anti-slop/assets/anti-slop`. Copied on 2026-12-11 with the
skill's `scripts/install.mjs`; `diff -r` against that commit shows the copy is identical.

Installed paths:

- `tools/oxlint/anti-slop/index.ts`: generic plugin, registered in `.oxlintrc.json`.
- `tools/oxlint/anti-slop/effect/`: copied but not registered (the app does not use Effect).
- `tools/oxlint/anti-slop/vendor/eslint-stylistic/`: see its own `UPSTREAM.md` and `LICENSE`.

Deviations from the skill's default install:

- `oxlint` and `@oxlint/plugins` (both 1.97.0, pinned) live in `tools/oxlint/package.json`,
  not the root `package.json`, which must declare no dependencies (`scripts/lint.mjs`).
- `scripts/anti-slop.mjs` holds findings to a per-file, per-rule baseline
  (`tools/oxlint/baseline.json`) instead of failing on every finding, because `web/src` had
  3,073 findings when the check was added.
