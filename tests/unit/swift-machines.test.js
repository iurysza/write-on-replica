// Builds and runs the pure Swift lifecycle machine tests (tests/swift/lifecycle_machines_test.swift)
// against the app's own Foundation-only sources. The binary is cached under .build/swift-tests/
// by the SHA-256 of its inputs, so a repeat run only executes it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SOURCES = [
  'Sources/WriteOn/DocumentRecords.swift',
  'Sources/WriteOn/DocumentLifecycle.swift',
  'Sources/WriteOn/AppLifecycle.swift',
  'tests/swift/lifecycle_machines_test.swift',
].map((file) => join(ROOT, file));
const OUT = join(ROOT, '.build', 'swift-tests');

const hasSwiftc = spawnSync('swiftc', ['--version'], { stdio: 'ignore' }).status === 0;

test('pure Swift lifecycle machines (M3, M4, M5)', { skip: !hasSwiftc && 'swiftc not installed' }, () => {
  const hash = createHash('sha256');
  for (const file of SOURCES) hash.update(file.slice(ROOT.length)).update(readFileSync(file));
  const binary = join(OUT, `lifecycle_machines_test-${hash.digest('hex').slice(0, 16)}`);
  if (!existsSync(binary)) {
    mkdirSync(OUT, { recursive: true });
    for (const old of readdirSync(OUT)) if (old.startsWith('lifecycle_machines_test')) rmSync(join(OUT, old), { force: true });
    execFileSync(
      'swiftc',
      ['-swift-version', '5', '-target', `${process.arch === 'arm64' ? 'arm64' : 'x86_64'}-apple-macosx13.0`, '-parse-as-library', ...SOURCES, '-o', binary],
      { stdio: ['ignore', 'pipe', 'pipe'] },
    );
  }
  const run = spawnSync(binary, [], { encoding: 'utf8' });
  assert.equal(run.status, 0, `${run.stdout}${run.stderr}`);
  assert.match(run.stdout, /^PASS \d+ checks/m);
});
