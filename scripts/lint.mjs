#!/usr/bin/env node
// Zero-dependency static checks for Write On.
// Enforces repository invariants caught in past reviews and sessions:
//   - zero npm / SwiftPM external dependencies
//   - valid JS syntax across web/src, tests/unit, tests/ui/support, scripts (.ts is checked by deno check + bun build)
//   - pure JS module boundaries (doc/, keys/, ai/ stay free of DOM/feature imports)
//   - no stray console.log in web/src
//   - CSS theme/motion invariants (no hardcoded colors outside base.css, no transition: all, prefers-reduced-motion coverage, no undefined vars)
//   - keyboard & overlay wiring (overlay/command registration before keys.listen/keys.load, isComposing guard on capture keydown)
//   - web/index.html asset links exist
//   - tests/ui/features.txt matches tests/ui/*.js with no leftover zz-*.js probes
//   - Swift safety, FileStore ioQueue diskKnownText discipline, CLI read/review allowlist, trust boundaries, APFS case-insensitivity
//   - repo hygiene (no stale com.thesimhons.writeon, no hardcoded /Users/ paths, valid doc links)
//   - TypeScript check (scripts/typecheck.mjs) and anti-slop at zero findings (scripts/anti-slop.mjs)

import { execFile, execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import {
  PAGE_TO_SHELL,
  SHELL_TO_PAGE_EVENTS,
  SHELL_TO_PAGE_REQUESTS,
  SHELL_ONLY_OR_INJECTED,
} from '../web/src/bridge-contract.ts';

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

// Page source: TypeScript only (web/src is 100% TypeScript; see check 1b).
const isSource = (f) => f.endsWith('.ts') && !f.endsWith('.d.ts');

// 1b. web/src is 100% TypeScript: no JavaScript file may come back.
for (const file of walk(join(ROOT, 'web/src'))) {
  if (/\.(js|mjs|cjs|jsx|tsx)$/.test(file)) fail('ts-only', `${rel(file)} must be TypeScript (.ts): web/src is 100% TypeScript`);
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
    for (const file of walk(join(ROOT, dir)).filter(isSource)) {
      const src = readFileSync(file, 'utf8');
      for (const m of src.matchAll(/from\s+['"]([^'"]+)['"]/g)) {
        const spec = m[1];
        if (spec.includes('/features/') || spec.includes('/editor/') || /native\.[jt]s$/.test(spec)) {
          fail('pure-boundary', `${rel(file)} imports UI/shell module '${spec}'`);
        }
      }
      const codeOnly = stripCommentsAndStrings(src);
      if (/\b(?:window|document)\.[A-Za-z_$]/.test(codeOnly)) {
        fail('pure-boundary', `${rel(file)} accesses browser global (window/document) in pure module`);
      }
    }
  }

  for (const file of walk(join(ROOT, 'web/src')).filter(isSource)) {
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
    const usesMotion = /\banimation\s*:/.test(clean) || /transition\s*:[^;]*\btransform\b/.test(clean);
    if (usesMotion && !/@media\s*\(\s*prefers-reduced-motion\s*:\s*reduce\s*\)/.test(clean)) {
      fail('css-motion', `${rel(file)} animates transform/keyframes without a @media (prefers-reduced-motion: reduce) rule`);
    }
  }

  for (const file of walk(join(ROOT, 'web/src')).filter(isSource)) {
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

// 5. web/index.html asset references exist (the bundle is built first: web/dist/app.js)
{
  try {
    await execFileAsync(process.execPath, [join(ROOT, 'scripts/build-web.mjs')]);
  } catch (err) {
    const out = [err.stdout, err.stderr].filter(Boolean).join('\n').trim();
    fail('build-web', out.split('\n').slice(0, 6).join('\n') || err.message);
  }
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

// 7. Swift hygiene (no force-try try!), CLI read/review boundary, FileStore ioQueue, trust boundaries, APFS case safety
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

  // 7a. CLI & ControlServer trust boundary: strictly read + review methods and 0600 permissions
  const controlSrc = readFileSync(join(ROOT, 'Sources/WriteOn/ControlServer.swift'), 'utf8');
  const allowMatch = /static\s+let\s+allowedMethods:\s*Set<String>\s*=\s*\[([\s\S]*?)\]/.exec(controlSrc);
  if (!allowMatch) {
    fail('cli-boundary', 'Sources/WriteOn/ControlServer.swift must declare static let allowedMethods');
  } else {
    const methods = [...allowMatch[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
    if (methods.length === 0) {
      fail('cli-boundary', 'ControlServer.allowedMethods must not be empty');
    }
    for (const method of methods) {
      if (method !== 'windows' && method !== 'doc.read' && !method.startsWith('review.')) {
        fail('cli-boundary', `ControlServer.allowedMethods exposes disallowed method '${method}' (only windows, doc.read, review.* allowed)`);
      }
    }
  }
  if (!/chmod\([^)]*0o600/.test(controlSrc)) {
    fail('cli-boundary', 'Sources/WriteOn/ControlServer.swift must restrict socket permissions with chmod(..., 0o600)');
  }

  // 7b. DocumentWindowController.diskKnownText must only be accessed inside init or on store.onIO / store.ioQueue
  const dwcSrc = readFileSync(join(ROOT, 'Sources/WriteOn/DocumentWindowController.swift'), 'utf8');
  const dwcLines = dwcSrc.split('\n');
  let braceDepth = 0;
  let initDepth = null;
  let ioDepth = null;
  dwcLines.forEach((rawLine, idx) => {
    const line = rawLine.replace(/\/\/.*$/, '');
    const prevDepth = braceDepth;
    if (initDepth === null && /\binit\s*\(/.test(line)) initDepth = prevDepth;
    if (ioDepth === null && /\bstore\.(?:onIO|ioQueue\.async|ioQueue\.sync)\b/.test(line)) ioDepth = prevDepth;
    if (/\bdiskKnownText\s*\[/.test(line) && initDepth === null && ioDepth === null) {
      fail('filestore-ioqueue', `Sources/WriteOn/DocumentWindowController.swift:${idx + 1} accesses diskKnownText outside init or store.onIO/ioQueue`);
    }
    for (const ch of line) {
      if (ch === '{') braceDepth += 1;
      else if (ch === '}') braceDepth -= 1;
    }
    if (initDepth !== null && braceDepth <= initDepth && line.includes('}')) initDepth = null;
    if (ioDepth !== null && braceDepth <= ioDepth && line.includes('}')) ioDepth = null;
  });

  // 7c. WebKit / browser / asset / update trust boundaries
  if (!/\.nonPersistent\(\)/.test(dwcSrc)) {
    fail('trust-boundaries', 'DocumentWindowController.swift must keep WKWebsiteDataStore.nonPersistent()');
  }
  if (!/url\.scheme\s*==\s*"https"[\s\S]{0,120}url\.host\s*==\s*"x\.com"[\s\S]{0,120}url\.path\s*==\s*"\/intent\/post"/.test(dwcSrc)) {
    fail('trust-boundaries', 'DocumentWindowController.swift browser.open must stay restricted to https://x.com/intent/post');
  }
  const assetSrc = readFileSync(join(ROOT, 'Sources/WriteOn/AssetSchemeHandler.swift'), 'utf8');
  if (!assetSrc.includes('resolvingSymlinksInPath') || !assetSrc.includes('hasPrefix(root.path + "/")')) {
    fail('trust-boundaries', 'AssetSchemeHandler.swift must keep symlink resolution and root-prefix containment');
  }
  const updatesSrc = readFileSync(join(ROOT, 'Sources/WriteOn/Updates.swift'), 'utf8');
  if (!/url\.scheme\?\.lowercased\(\)\s*==\s*"https"/.test(updatesSrc)) {
    fail('trust-boundaries', 'Updates.swift must enforce HTTPS for non-scripted update requests');
  }

  // 7d. APFS case-insensitivity: SwiftPM target names and bundle binary placement
  const pkgSwift = readFileSync(join(ROOT, 'Package.swift'), 'utf8');
  const targets = [...pkgSwift.matchAll(/\.executableTarget\([^)]*name:\s*"([^"]+)"/g)].map((m) => m[1]);
  const seenLower = new Map();
  for (const name of targets) {
    const low = name.toLowerCase();
    if (seenLower.has(low)) {
      fail('apfs-case', `Package.swift targets '${seenLower.get(low)}' and '${name}' collide on case-insensitive APFS`);
    }
    seenLower.set(low, name);
  }
  const buildAppSrc = readFileSync(join(ROOT, 'scripts/build-app.sh'), 'utf8');
  if (/Contents\/MacOS\/writeon\b/.test(buildAppSrc)) {
    fail('apfs-case', 'scripts/build-app.sh must not place writeon in Contents/MacOS/ (collides with WriteOn on APFS)');
  }
  if (!buildAppSrc.includes('Contents/SharedSupport/bin/writeon')) {
    fail('apfs-case', 'scripts/build-app.sh must install writeon into Contents/SharedSupport/bin/writeon');
  }
}

// 7e. Keyboard & overlay wiring invariants
{
  const mainPath = join(ROOT, 'web/src/main.ts');
  const mainSrc = stripCommentsAndStrings(readFileSync(mainPath, 'utf8'));
  const listenIdx = mainSrc.indexOf('keys.listen()');
  const loadIdx = mainSrc.indexOf('keys.load(');
  if (listenIdx < 0 || loadIdx < 0) {
    fail('keyboard-wiring', `${rel(mainPath)} must call keys.listen() and keys.load(...)`);
  } else {
    const mustPrecedeListen = [
      'createContextMenu(',
      'createCards(',
      'createSourceView(',
      'createLab(',
      'createPalette(',
      'createPanel(',
      'createReview(',
      'initVim(',
    ];
    for (const token of mustPrecedeListen) {
      const idx = mainSrc.indexOf(token);
      if (idx < 0) fail('keyboard-wiring', `${rel(mainPath)} missing expected feature setup '${token}'`);
      else if (idx > listenIdx) fail('keyboard-wiring', `${rel(mainPath)} registers '${token}' after keys.listen()`);
    }
    for (const m of mainSrc.matchAll(/\bcommands\.register\s*\(/g)) {
      if (m.index > loadIdx) {
        fail('keyboard-wiring', `${rel(mainPath)} calls commands.register(...) after keys.load(...)`);
      }
    }
  }

  // Every capture-phase keydown listener in web/src/ must guard event.isComposing.
  for (const file of walk(join(ROOT, 'web/src')).filter(isSource)) {
    const src = readFileSync(file, 'utf8');
    const re = /\.addEventListener\s*\(\s*['"]keydown['"]\s*,/g;
    for (const m of src.matchAll(re)) {
      let depth = 0;
      let start = src.indexOf('(', m.index);
      let end = start;
      for (let i = start; i < src.length; i += 1) {
        if (src[i] === '(') depth += 1;
        else if (src[i] === ')') {
          depth -= 1;
          if (depth === 0) {
            end = i;
            break;
          }
        }
      }
      const callText = src.slice(m.index, end + 1);
      const isCapture = /,\s*(?:true|\{\s*[^}]*\bcapture\s*:\s*true)\s*\)$/.test(callText);
      if (!isCapture) continue;
      // Either inline handler checks isComposing, or named callback (e.g. onKey) checks isComposing in the file.
      const isNamedFn = /\.addEventListener\s*\(\s*['"]keydown['"]\s*,\s*([A-Za-z_$][\w$]*)\s*,/.exec(callText);
      const hasGuard = isNamedFn ? /\bisComposing\b/.test(src) : /\bisComposing\b/.test(callText);
      if (!hasGuard) {
        fail('keyboard-wiring', `${rel(file)} registers a capture-phase keydown listener without guarding event.isComposing`);
      }
    }
  }
}

// 8. Repo hygiene: stale bundle ID, hardcoded home paths, broken Markdown links
{
  const textRoots = ['Sources', 'web', 'scripts', 'docs', '.agents'];
  const rootFiles = ['README.md', 'AGENTS.md', 'Package.swift', 'package.json'];
  const textFiles = [
    ...rootFiles.map((f) => join(ROOT, f)).filter((f) => existsSync(f)),
    ...textRoots.flatMap((d) => walk(join(ROOT, d))),
  ].filter((f) => !f.startsWith(join(ROOT, 'web/dist') + '/')).filter((f) => !/\.(png|jpg|jpeg|gif|icns|woff2?|ttf|otf|zip)$/i.test(f));

  for (const file of textFiles) {
    const r = rel(file);
    const content = readFileSync(file, 'utf8');

    if (
      content.includes('com.thesimhons.writeon') &&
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
    join(ROOT, 'CHANGELOG.md'),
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

// 10. Swift <-> WKWebView bridge contract parity
{
  const swiftFiles = walk(join(ROOT, 'Sources/WriteOn')).filter(
    (f) => f.endsWith('.swift') && !f.endsWith('UITestHarness.swift'),
  );
  const jsFiles = walk(join(ROOT, 'web/src')).filter(isSource);

  const swiftOn = new Set();
  const swiftEmit = new Set();
  const swiftAsk = new Set();
  for (const file of swiftFiles) {
    const src = readFileSync(file, 'utf8');
    for (const m of src.matchAll(/\bbridge\.on\(\s*"([^"]+)"/g)) swiftOn.add(m[1]);
    for (const m of src.matchAll(/\bbridge\.emit\(\s*"([^"]+)"/g)) swiftEmit.add(m[1]);
    for (const m of src.matchAll(/\bemit\(\s*"(ai\.[^"]+)"/g)) swiftEmit.add(m[1]);
    for (const m of src.matchAll(/\bbridge\.ask\(\s*"([^"\\]+)"/g)) swiftAsk.add(m[1]);
  }
  const controlSwift = readFileSync(join(ROOT, 'Sources/WriteOn/ControlServer.swift'), 'utf8');
  const allowMatch = controlSwift.match(/static let allowedMethods:\s*Set<String>\s*=\s*\[([\s\S]*?)\]/);
  if (allowMatch) {
    for (const m of allowMatch[1].matchAll(/"([^"]+)"/g)) {
      if (m[1] !== 'windows') swiftAsk.add(`cli.${m[1]}`);
    }
  }

  const jsCall = new Set();
  const jsOn = new Set();
  const jsAnswer = new Set();
  for (const file of jsFiles) {
    const src = readFileSync(file, 'utf8');
    for (const m of src.matchAll(/\bnative\s*\.\s*call\(\s*['"]([^'"]+)['"]/g)) jsCall.add(m[1]);
    for (const m of src.matchAll(/\bnative\s*\.\s*on\(\s*['"]([^'"]+)['"]/g)) jsOn.add(m[1]);
    for (const m of src.matchAll(/\bnative\s*\.\s*answer\(\s*['"]([^'"]+)['"]/g)) jsAnswer.add(m[1]);
  }

  const pageToShell = new Set(PAGE_TO_SHELL);
  const shellEvents = new Set(SHELL_TO_PAGE_EVENTS);
  const shellRequests = new Set(SHELL_TO_PAGE_REQUESTS);
  const injectedPageToShell = new Set(SHELL_ONLY_OR_INJECTED.pageToShell);
  const injectedRequests = new Set(SHELL_ONLY_OR_INJECTED.shellToPageRequests);

  for (const m of swiftOn) {
    if (!pageToShell.has(m)) fail('bridge-parity', `Swift bridge.on("${m}") is missing from web/src/bridge-contract.ts PAGE_TO_SHELL`);
  }
  for (const m of jsCall) {
    if (!pageToShell.has(m)) fail('bridge-parity', `JS native.call('${m}') is missing from web/src/bridge-contract.ts PAGE_TO_SHELL`);
  }
  for (const m of pageToShell) {
    if (!swiftOn.has(m)) fail('bridge-parity', `PAGE_TO_SHELL '${m}' has no Swift bridge.on handler`);
    if (!jsCall.has(m) && !injectedPageToShell.has(m)) fail('bridge-parity', `PAGE_TO_SHELL '${m}' has no JS native.call caller`);
  }

  for (const e of swiftEmit) {
    if (!shellEvents.has(e)) fail('bridge-parity', `Swift emit("${e}") is missing from web/src/bridge-contract.ts SHELL_TO_PAGE_EVENTS`);
  }
  for (const e of jsOn) {
    if (!shellEvents.has(e)) fail('bridge-parity', `JS native.on('${e}') is missing from web/src/bridge-contract.ts SHELL_TO_PAGE_EVENTS`);
  }
  for (const e of shellEvents) {
    if (!swiftEmit.has(e)) fail('bridge-parity', `SHELL_TO_PAGE_EVENTS '${e}' is never emitted by Swift`);
    if (!jsOn.has(e)) fail('bridge-parity', `SHELL_TO_PAGE_EVENTS '${e}' has no JS native.on listener`);
  }

  for (const q of swiftAsk) {
    if (!shellRequests.has(q)) fail('bridge-parity', `Swift bridge.ask("${q}") is missing from web/src/bridge-contract.ts SHELL_TO_PAGE_REQUESTS`);
  }
  for (const q of jsAnswer) {
    if (!shellRequests.has(q)) fail('bridge-parity', `JS native.answer('${q}') is missing from web/src/bridge-contract.ts SHELL_TO_PAGE_REQUESTS`);
  }
  for (const q of shellRequests) {
    if (!jsAnswer.has(q)) fail('bridge-parity', `SHELL_TO_PAGE_REQUESTS '${q}' has no JS native.answer handler`);
    if (!swiftAsk.has(q) && !injectedRequests.has(q)) fail('bridge-parity', `SHELL_TO_PAGE_REQUESTS '${q}' is never asked by Swift`);
  }

  const bridgeDts = readFileSync(join(ROOT, 'web/src/types/bridge.ts'), 'utf8');
  for (const name of [...pageToShell, ...shellEvents, ...shellRequests]) {
    const quoted = `'${name}':`;
    const bare = `${name}:`;
    if (!bridgeDts.includes(quoted) && !bridgeDts.includes(bare)) {
      fail('bridge-parity', `web/src/types/bridge.ts is missing type entry for '${name}'`);
    }
  }
}

// 11. TypeScript check on every web/src .ts module (via deno check, zero npm deps)
{
  try {
    await execFileAsync(process.execPath, [join(ROOT, 'scripts/typecheck.mjs')]);
  } catch (err) {
    const out = [err.stdout, err.stderr].filter(Boolean).join('\n').trim();
    const first = out.split('\n').slice(0, 6).join('\n');
    fail('typecheck', first || err.message);
  }
}

// 12. Anti-slop: Oxlint with the vendored plugin over web/src, held to zero findings by the
// shrink-only baseline in tools/oxlint/baseline.json (scripts/anti-slop.mjs).
{
  try {
    await execFileAsync(process.execPath, [join(ROOT, 'scripts/anti-slop.mjs')]);
  } catch (err) {
    const out = [err.stdout, err.stderr].filter(Boolean).join('\n').trim();
    const first = out.split('\n').slice(0, 12).join('\n');
    fail('anti-slop', first || err.message);
  }
}

if (failures.length > 0) {
  console.error(`lint: FAILED (${failures.length} issue${failures.length === 1 ? '' : 's'})`);
  for (const f of failures) console.error(`  ✖ ${f}`);
  process.exit(1);
}

console.log('lint: ok');
