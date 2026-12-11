#!/usr/bin/env node
// Zero-npm-dependency TypeScript type-checking for Write On's pure JS modules and bridge.
// Uses Deno's built-in TypeScript compiler (`deno check`) with `deno.json` (`checkJs: true`).
// Exits 0 on clean pass, 1 on type errors. If `deno` is not installed, prints a notice and
// exits 0 unless `--strict-tool` is passed.

import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const strictTool = process.argv.includes('--strict-tool');

function walkJS(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walkJS(full, out);
    else if (entry.name.endsWith('.js')) out.push(full);
  }
  return out;
}

const targets = [
  ...walkJS(join(ROOT, 'web/src/doc')),
  ...walkJS(join(ROOT, 'web/src/keys')),
  ...walkJS(join(ROOT, 'web/src/ai')),
  join(ROOT, 'web/src/bridge-contract.js'),
  join(ROOT, 'web/src/native.js'),
  join(ROOT, 'web/src/state.js'),
].sort();

const probe = spawnSync('deno', ['--version'], { encoding: 'utf8' });
if (probe.error || probe.status !== 0) {
  const msg = 'typecheck: deno not found on PATH (skipping TypeScript check; install deno for `deno check`)';
  if (strictTool) {
    console.error(msg);
    process.exit(1);
  }
  console.log(msg);
  process.exit(0);
}

const res = spawnSync(
  'deno',
  ['check', '--quiet', '--config', join(ROOT, 'deno.json'), ...targets],
  { cwd: ROOT, encoding: 'utf8' },
);

if (res.status !== 0) {
  if (res.stdout) process.stderr.write(res.stdout);
  if (res.stderr) process.stderr.write(res.stderr);
  process.exit(res.status ?? 1);
}

console.log(`typecheck: ok (${targets.length} JS files checked via deno / TypeScript)`);
