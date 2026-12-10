#!/usr/bin/env node
// Zero-dependency static checks for Write On.
// Enforces repository invariants caught in past reviews and sessions:
//   - zero npm / SwiftPM external dependencies
//   - valid JS syntax across web/src, tests/unit, tests/ui/support, scripts
//   - pure JS module boundaries (doc/, keys/, ai/ stay free of DOM/feature imports)
//   - no stray console.log in web/src
//   - CSS theme/motion invariants (no hardcoded colors outside base.css, no transition: all, no undefined vars)
//   - web/index.html asset links exist
//   - tests/ui/features.txt matches tests/ui/*.js with no leftover zz-*.js probes
//   - repo hygiene (no stale com.thesimhons.writeon, no hardcoded /Users/ paths, no Swift try!, valid doc links)

import { execFile, execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const failures = [];

function fail(check, message) {
  failures.push(`[${check}] ${message}`);
}

function walk(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

function rel(path) {
  return relative(ROOT, path);
}

// Strip comments and string literals before scanning JS for executable globals.
function stripCommentsAndStrings(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/\/\/[^\n]*/g, ' ')
    .replace(/`(?:\\.|[^`\\])*`/g, '""')
    .replace(/'(?:\\.|[^'\\])*'/g, '""')
    .replace(/"(?:\\.|[^"\\])*"/g, '""');
}

// 1. Zero-dependency invariant
{
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
  for (const field of ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']) {
    if (pkg[field] && Object.keys(pkg[field]).length > 0) {
      fail('zero-deps', `package.json must not declare ${field}`);
    }
  }
  const pkgSwift = readFileSync(join(ROOT, 'Package.swift'), 'utf8');
  if (/\.package\s*\(/.test(pkgSwift)) {
    fail('zero-deps', 'Package.swift must not add external SwiftPM package dependencies');
  }
}

// 2. JS syntax check via node --check (parallelized for sub-second pre-commit speed)
{
  const jsFiles = [
    ...walk(join(ROOT, 'web/src')).filter((f) => f.endsWith('.js')),
    ...walk(join(ROOT, 'tests/unit')).filter((f) => f.endsWith('.js')),
    ...walk(join(ROOT, 'tests/ui/support')).filter((f) => f.endsWith('.mjs') || f.endsWith('.js')),
    ...readdirSync(join(ROOT, 'scripts'))
      .filter((f) => f.endsWith('.js') || f.endsWith('.mjs'))
      .map((f) => join(ROOT, 'scripts', f)),
  ];
  const CONCURRENCY = 12;
  let index = 0;
  const worker = async () => {
    while (index < jsFiles.length) {
      const file = jsFiles[index++];
      try {
        await execFileAsync(process.execPath, ['--check', file]);
      } catch (err) {
        const stderr = err.stderr ? err.stderr.toString('utf8').trim().split('\n')[0] : err.message;
        fail('js-syntax', `${rel(file)}: ${stderr}`);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, jsFiles.length) }, worker));
}

// 3. Pure module boundaries & no console.log in web/src
{
  const pureDirs = ['web/src/doc', 'web/src/keys', 'web/src/ai'];
  for (const dir of pureDirs) {
    for (const file of walk(join(ROOT, dir)).filter((f) => f.endsWith('.js'))) {
      const src = readFileSync(file, 'utf8');
      for (const m of src.matchAll(/from\s+['"]([^'"]+)['"]/g)) {
        const spec = m[1];
        if (spec.includes('/features/') || spec.includes('/editor/') || spec.endsWith('native.js')) {
          fail('pure-boundary', `${rel(file)} imports UI/shell module '${spec}'`);
        }
      }
      const codeOnly = stripCommentsAndStrings(src);
      if (/\b(?:window|document)\.[A-Za-z_$]/.test(codeOnly)) {
        fail('pure-boundary', `${rel(file)} accesses browser global (window/document) in pure module`);
      }
    }
  }

  for (const file of walk(join(ROOT, 'web/src')).filter((f) => f.endsWith('.js'))) {
    const codeOnly = stripCommentsAndStrings(readFileSync(file, 'utf8'));
    if (/\bconsole\.log\s*\(/.test(codeOnly)) {
      fail('no-console-log', `${rel(file)} contains console.log()`);
    }
  }
}

// 4. CSS theme and animation invariants
{
  const cssFiles = walk(join(ROOT, 'web/styles')).filter((f) => f.endsWith('.css'));
  const definedVars = new Set();

  for (const file of cssFiles) {
    const clean = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    for (const m of clean.matchAll(/(--[a-zA-Z0-9_-]+)\s*:/g)) definedVars.add(m[1]);

    if (rel(file) !== 'web/styles/base.css') {
      const colors = clean.match(/#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(/g);
      if (colors) {
        fail('css-theme', `${rel(file)} hardcodes color(s): ${[...new Set(colors)].join(', ')} (use CSS custom properties from base.css)`);
      }
    }
    if (/transition\s*:[^;]*\ball\b/.test(clean)) {
      fail('css-motion', `${rel(file)} uses 'transition: all' (animate explicit properties instead)`);
    }
  }

  for (const file of walk(join(ROOT, 'web/src')).filter((f) => f.endsWith('.js'))) {
    const src = readFileSync(file, 'utf8');
    for (const m of src.matchAll(/['"](--[a-zA-Z0-9_-]+)['"]/g)) definedVars.add(m[1]);
  }

  for (const file of cssFiles) {
    const clean = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const missing = new Set();
    for (const m of clean.matchAll(/var\(\s*(--[a-zA-Z0-9_-]+)\s*(?:,|\))/g)) {
      if (!definedVars.has(m[1])) missing.add(m[1]);
    }
    if (missing.size > 0) {
      fail('css-vars', `${rel(file)} references undefined CSS variable(s): ${[...missing].join(', ')}`);
    }
  }
}

// 5. web/index.html asset references exist
{
  const html = readFileSync(join(ROOT, 'web/index.html'), 'utf8');
  for (const m of html.matchAll(/\b(?:href|src)=["']([^"']+)["']/g)) {
    const asset = m[1];
    if (/^(https?:|data:|#)/.test(asset)) continue;
    const target = join(ROOT, 'web', asset);
    if (!existsSync(target)) fail('html-assets', `web/index.html references missing asset '${asset}'`);
  }
}

// 6. tests/ui/features.txt <-> tests/ui/*.js consistency
{
  const uiDir = join(ROOT, 'tests/ui');
  const scenarioFiles = readdirSync(uiDir)
    .filter((f) => f.endsWith('.js') && !f.startsWith('_'))
    .map((f) => f.replace(/\.js$/, ''))
    .sort();

  for (const name of scenarioFiles) {
    if (name.startsWith('zz-')) {
      fail('ui-features', `temporary probe scenario tests/ui/${name}.js should not stay in the repo`);
    }
  }

  const mapText = readFileSync(join(uiDir, 'features.txt'), 'utf8');
  const mapped = new Set();
  for (const line of mapText.split('\n')) {
    if (!/^[a-z][a-z0-9-]*:/.test(line)) continue;
    const rest = line.slice(line.indexOf(':') + 1).trim();
    if (!rest) continue;
    for (const s of rest.split(/\s+/)) {
      if (mapped.has(s)) fail('ui-features', `tests/ui/features.txt lists '${s}' more than once`);
      mapped.add(s);
      if (!existsSync(join(uiDir, `${s}.js`))) {
        fail('ui-features', `tests/ui/features.txt lists missing scenario '${s}'`);
      }
    }
  }
  for (const name of scenarioFiles) {
    if (!mapped.has(name)) {
      fail('ui-features', `tests/ui/${name}.js is not mapped in tests/ui/features.txt`);
    }
  }
}

// 7. Swift hygiene (no force-try try!)
{
  for (const file of walk(join(ROOT, 'Sources')).filter((f) => f.endsWith('.swift'))) {
    const lines = readFileSync(file, 'utf8').split('\n');
    lines.forEach((line, idx) => {
      const noComment = line.replace(/\/\/.*$/, '');
      if (/\btry!/.test(noComment)) {
        fail('swift-safety', `${rel(file)}:${idx + 1} uses force 'try!'`);
      }
    });
  }
}

// 8. Repo hygiene: stale bundle ID, hardcoded home paths, broken Markdown links
{
  const textRoots = ['Sources', 'web', 'scripts', 'docs', '.agents'];
  const rootFiles = ['README.md', 'AGENTS.md', 'Package.swift', 'package.json'];
  const textFiles = [
    ...rootFiles.map((f) => join(ROOT, f)).filter((f) => existsSync(f)),
    ...textRoots.flatMap((d) => walk(join(ROOT, d))),
  ].filter((f) => !/\.(png|jpg|jpeg|gif|icns|woff2?|ttf|otf|zip)$/i.test(f));

  for (const file of textFiles) {
    const r = rel(file);
    const content = readFileSync(file, 'utf8');

    if (
      content.includes('com.thesimhons.writeon') &&
      !r.startsWith('docs/superpowers/') &&
      r !== 'scripts/lint.mjs'
    ) {
      fail('bundle-id', `${r} still references old bundle ID 'com.thesimhons.writeon' (use 'dev.iurysouza.writeon')`);
    }

    if (content.includes('/Users/') && r !== 'scripts/lint.mjs') {
      fail('hardcoded-path', `${r} contains a hardcoded '/Users/' path`);
    }
  }

  const mdFiles = [
    join(ROOT, 'README.md'),
    join(ROOT, 'AGENTS.md'),
    ...walk(join(ROOT, 'docs')).filter((f) => f.endsWith('.md')),
    ...walk(join(ROOT, '.agents')).filter((f) => f.endsWith('.md')),
  ].filter((f) => existsSync(f));

  for (const file of mdFiles) {
    const stripped = readFileSync(file, 'utf8').replace(/```[\s\S]*?```/g, '');
    const base = dirname(file);
    for (const m of stripped.matchAll(/!?\[[^\]]*\]\(([^)#\s]+)(?:#[^)]*)?\)/g)) {
      const target = m[1];
      if (/^(https?:|mailto:|#)/.test(target)) continue;
      const resolved = resolve(base, target);
      if (!existsSync(resolved)) {
        fail('md-links', `${rel(file)} links to missing path '${target}'`);
      }
    }
  }
}

// 9. Git hygiene: ensure third-party agent scaffolding is never tracked
{
  try {
    const tracked = execFileSync('git', ['-C', ROOT, 'ls-files', '--', 'skills-lock.json', '.claude', '.pi'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    if (tracked) {
      fail('git-hygiene', `third-party agent files must not be tracked: ${tracked.split('\n').join(', ')}`);
    }
  } catch {
    // Non-git archive copy; skip.
  }
}

if (failures.length > 0) {
  console.error(`lint: FAILED (${failures.length} issue${failures.length === 1 ? '' : 's'})`);
  for (const f of failures) console.error(`  ✖ ${f}`);
  process.exit(1);
}

console.log('lint: ok');
