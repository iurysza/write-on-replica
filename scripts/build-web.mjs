#!/usr/bin/env node
// Bundles the page into one file: web/src/main.{ts,js} -> web/dist/app.js (+ app.js.map).
// One module instead of ~80 means one fetch through the app's custom scheme, and Bun strips
// the TypeScript on the way. Zero npm dependencies: Bun is the only tool it needs.
//
//   node scripts/build-web.mjs            build if anything under web/src is newer than the bundle
//   node scripts/build-web.mjs --force    always build
//   node scripts/build-web.mjs --minify   minified, with no source map (for the shipped .app)
//   node scripts/build-web.mjs --watch    rebuild on every change, until stopped
//
// A development build also writes web/dist/modules/: every module of web/src as browser
// JavaScript, at its own path (doc/format.ts -> modules/doc/format.js). UI scenarios import
// helpers from there inside the page; the page itself only ever loads app.js.

import { spawn } from 'node:child_process';
import { existsSync, readdirSync, rmSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = join(ROOT, 'web/src');
const DIST = join(ROOT, 'web/dist');
const OUT = join(DIST, 'app.js');
const MAP = `${OUT}.map`;
const MODULES = join(DIST, 'modules');
const SELF = fileURLToPath(import.meta.url);

const args = new Set(process.argv.slice(2));
const known = new Set(['--force', '--minify', '--watch']);
for (const arg of args) {
  if (!known.has(arg)) {
    console.error(`build-web: unknown option ${arg} (expected ${[...known].join(', ')})`);
    process.exit(2);
  }
}
const force = args.has('--force');
const minify = args.has('--minify');
const watch = args.has('--watch');

const entry = ['main.ts', 'main.js'].map((name) => join(SRC, name)).find((path) => existsSync(path));
if (!entry) {
  console.error('build-web: no web/src/main.ts or web/src/main.js');
  process.exit(1);
}

/** The newest modification time among the files under `dir`. */
function newest(dir) {
  let latest = 0;
  for (const item of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, item.name);
    const time = item.isDirectory() ? newest(path) : statSync(path).mtimeMs;
    if (time > latest) latest = time;
  }
  return latest;
}

// A minified bundle has no map or modules; a development one always has both. Either kind
// left by the other mode is stale.
function isFresh() {
  if (!existsSync(OUT)) return false;
  if (existsSync(MAP) === minify || existsSync(MODULES) === minify) return false;
  const built = statSync(OUT).mtimeMs;
  return built > newest(SRC) && built > statSync(SELF).mtimeMs;
}

if (!force && !watch && isFresh()) process.exit(0);

const bun = process.env.BUN ?? 'bun';
// --outdir with a fixed entry name: Bun puts an --outfile build with a source map beside the entry.
const bunArgs = ['build', entry, '--outdir', DIST, '--entry-naming', 'app.js', '--target', 'browser', '--format', 'esm'];
if (minify) bunArgs.push('--minify');
else bunArgs.push('--sourcemap=linked');

if (watch) {
  bunArgs.push('--watch');
  const child = spawn(bun, bunArgs, { cwd: ROOT, stdio: 'inherit' });
  child.on('error', (error) => {
    console.error(`build-web: could not run ${bun}: ${error.message}`);
    process.exit(1);
  });
  child.on('exit', (code) => process.exit(code ?? 0));
} else {
  rmSync(MAP, { force: true });
  rmSync(MODULES, { recursive: true, force: true });
  const started = performance.now();
  const builds = [run(bunArgs)];
  if (!minify) builds.push(run(['build', ...sources(SRC), '--root', SRC, '--outdir', MODULES, '--splitting', '--chunk-naming', 'chunks/[name]-[hash].[ext]', '--target', 'browser', '--format', 'esm']));
  const results = await Promise.all(builds);
  const failed = results.find((result) => result.status !== 0);
  if (failed) {
    process.stderr.write(failed.output);
    console.error('build-web: bun build failed');
    process.exit(failed.status || 1);
  }
  const ms = performance.now() - started;
  const kb = (statSync(OUT).size / 1024).toFixed(1);
  console.log(`build-web: ${relative(ROOT, OUT)} ${kb} KB${minify ? ' (minified)' : ''} in ${ms.toFixed(0)} ms`);
}

/** Every module under `dir` that the page runs: .ts and .js, without type-only folders. */
function sources(dir) {
  const found = [];
  for (const item of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, item.name);
    if (item.isDirectory()) {
      if (item.name !== 'types') found.push(...sources(path));
    } else if (/\.(ts|js)$/.test(item.name) && !item.name.endsWith('.d.ts')) found.push(path);
  }
  return found;
}

/** Runs Bun with `args`; resolves to its exit status and everything it printed. */
function run(bunArgs) {
  return new Promise((done) => {
    const child = spawn(bun, bunArgs, { cwd: ROOT });
    let output = '';
    child.stdout.on('data', (chunk) => (output += chunk));
    child.stderr.on('data', (chunk) => (output += chunk));
    child.on('error', (error) => done({ status: 1, output: `build-web: could not run ${bun}: ${error.message} (install Bun: https://bun.sh)\n` }));
    child.on('close', (status) => done({ status: status ?? 1, output }));
  });
}
