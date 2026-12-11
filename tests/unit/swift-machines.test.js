// Builds and runs the pure Swift machine tests (tests/swift/*.swift) against the app's own
// Foundation-only sources. The binary is cached under .build/swift-tests/
// by the SHA-256 of its inputs, so a repeat run only executes it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SUITES = [
  {
    name: 'pure Swift lifecycle machines (M3, M4, M5)',
    binary: 'lifecycle_machines_test',
    sources: [
      'Sources/WriteOn/DocumentRecords.swift',
      'Sources/WriteOn/DocumentLifecycle.swift',
      'Sources/WriteOn/AppLifecycle.swift',
      'tests/swift/lifecycle_machines_test.swift',
    ],
  },
  {
    name: 'shell service machines (M14, M28-M33)',
    binary: 'shell_services_test',
    sources: [
      'Sources/WriteOn/ShellServiceMachines.swift',
      'Sources/WriteOn/AppSettings.swift',
      'Sources/WriteOn/Themes.swift',
      'Sources/WriteOn/KeyBindings.swift',
      'Sources/WriteOn/KeyBindingsEditor.swift',
      'Sources/WriteOn/ControlServer.swift',
      'Sources/WriteOn/Credentials.swift',
      'tests/swift/shell_services_test.swift',
    ],
  },
];
const OUT = join(ROOT, '.build', 'swift-tests');

const hasSwiftc = spawnSync('swiftc', ['--version'], { stdio: 'ignore' }).status === 0;

for (const suite of SUITES) {
  test(suite.name, { skip: !hasSwiftc && 'swiftc not installed' }, () => {
    const sources = suite.sources.map((file) => join(ROOT, file));
    const hash = createHash('sha256');
    for (const file of sources) hash.update(file.slice(ROOT.length)).update(readFileSync(file));
    const binary = join(OUT, `${suite.binary}-${hash.digest('hex').slice(0, 16)}`);
    if (!existsSync(binary)) {
      mkdirSync(OUT, { recursive: true });
      for (const old of readdirSync(OUT)) if (old.startsWith(`${suite.binary}-`)) rmSync(join(OUT, old), { force: true });
      execFileSync(
        'swiftc',
        ['-swift-version', '5', '-target', `${process.arch === 'arm64' ? 'arm64' : 'x86_64'}-apple-macosx13.0`, '-parse-as-library', ...sources, '-o', binary],
        { stdio: ['ignore', 'pipe', 'pipe'] },
      );
    }
    const run = spawnSync(binary, [], { encoding: 'utf8', timeout: 60000 });
    assert.equal(run.status, 0, `${run.stdout}${run.stderr}`);
    assert.match(run.stdout, /^PASS \d+ checks/m);
  });
}
