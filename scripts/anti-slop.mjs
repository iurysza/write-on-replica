#!/usr/bin/env node
// Anti-slop check: Oxlint with the vendored anti-slop plugin (tools/oxlint/anti-slop/,
// rules in .oxlintrc.json) over web/src, held to a ratchet. The code had findings before
// the check existed, so tools/oxlint/baseline.json records how many each file has per rule.
// A count above its baseline fails; a count below it passes and asks for `--update` so the
// baseline only ever shrinks. Oxlint lives in tools/oxlint/package.json, not the root one,
// so the app keeps zero dependencies: install it with `npm ci --prefix tools/oxlint`.
//
//   node scripts/anti-slop.mjs            check against the baseline
//   node scripts/anti-slop.mjs --update   write the current counts as the new baseline
//   node scripts/anti-slop.mjs --list     print every finding, not only the new ones

import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OXLINT = join(ROOT, 'tools/oxlint/node_modules/.bin/oxlint');
const BASELINE = join(ROOT, 'tools/oxlint/baseline.json');
const TARGETS = ['web/src'];
const update = process.argv.includes('--update');
const list = process.argv.includes('--list');

if (!existsSync(OXLINT)) {
  console.error('anti-slop: oxlint is not installed. Run: npm ci --prefix tools/oxlint');
  process.exit(1);
}

const run = spawnSync(OXLINT, ['-c', '.oxlintrc.json', '--format', 'json', ...TARGETS], {
  cwd: ROOT,
  encoding: 'utf8',
  maxBuffer: 64 * 1024 * 1024,
});
if (run.error) {
  console.error(`anti-slop: could not run oxlint: ${run.error.message}`);
  process.exit(1);
}

let report;
try {
  report = JSON.parse(run.stdout);
} catch {
  console.error('anti-slop: oxlint did not print a JSON report');
  console.error(run.stdout.slice(0, 2000), run.stderr.slice(0, 2000));
  process.exit(1);
}

/** One finding, reduced to what the ratchet and the report need. */
const findings = report.diagnostics.map((d) => ({
  file: d.filename,
  rule: d.code,
  line: d.labels?.[0]?.span?.line ?? 0,
  column: d.labels?.[0]?.span?.column ?? 0,
  message: d.message,
}));

const keyOf = (f) => `${f.file} :: ${f.rule}`;
const counts = {};
for (const f of findings) counts[keyOf(f)] = (counts[keyOf(f)] ?? 0) + 1;

if (update) {
  const sorted = Object.fromEntries(Object.entries(counts).sort(([a], [b]) => a.localeCompare(b)));
  writeFileSync(BASELINE, `${JSON.stringify(sorted, null, 2)}\n`);
  console.log(`anti-slop: baseline written (${findings.length} findings in ${Object.keys(sorted).length} file/rule pairs)`);
  process.exit(0);
}

const baseline = existsSync(BASELINE) ? JSON.parse(readFileSync(BASELINE, 'utf8')) : {};
const worse = Object.keys(counts).filter((key) => counts[key] > (baseline[key] ?? 0));
const better = Object.keys(baseline).filter((key) => (counts[key] ?? 0) < baseline[key]);

if (list) {
  for (const f of findings) console.log(`${f.file}:${f.line}:${f.column} ${f.rule} ${f.message}`);
}

if (worse.length) {
  console.error('anti-slop: new findings (fix them; the baseline only shrinks):');
  for (const key of worse) {
    const [file, rule] = key.split(' :: ');
    console.error(`  ${key}: ${counts[key]} (baseline ${baseline[key] ?? 0})`);
    for (const f of findings) {
      if (f.file === file && f.rule === rule) console.error(`    ${f.file}:${f.line}:${f.column} ${f.message}`);
    }
  }
  process.exit(1);
}

const total = Object.values(baseline).reduce((sum, n) => sum + n, 0);
if (better.length) {
  console.log(`anti-slop: ok, ${findings.length} findings, ${total - findings.length} fewer than the baseline. Run \`node scripts/anti-slop.mjs --update\` to lock that in.`);
} else {
  console.log(`anti-slop: ok (${findings.length} findings, none new)`);
}
