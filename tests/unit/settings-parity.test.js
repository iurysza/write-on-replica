import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import * as textsize from '../../web/src/textsize.js';
import * as textwidth from '../../web/src/textwidth.js';
import * as uisize from '../../web/src/uisize.js';
import * as font from '../../web/src/font.js';
import * as theme from '../../web/src/theme.js';
import { MUST_KEEP_KEY, RESERVED_OWNER } from '../../web/src/keys/keymap.js';
import {
  SCAN_SPEEDS,
  SCAN_STRENGTHS,
  SCAN_STYLES,
  scanSpeedFrom,
  scanStrengthFrom,
  scanStyleFrom,
} from '../../web/src/fx/scan-shader.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const appSettingsSwift = readFileSync(join(ROOT, 'Sources/WriteOn/AppSettings.swift'), 'utf8');
const themesSwift = readFileSync(join(ROOT, 'Sources/WriteOn/Themes.swift'), 'utf8');
const keyBindingsEditorSwift = readFileSync(join(ROOT, 'Sources/WriteOn/KeyBindingsEditor.swift'), 'utf8');

function extractSwiftEnumCases(src, enumName) {
  const re = new RegExp(`enum\\s+${enumName}\\s*:\\s*String[^{]*\\{([\\s\\S]*?)\\n\\s*\\}`, 'm');
  const match = re.exec(src);
  assert.ok(match, `expected enum ${enumName} in Swift`);
  const body = match[1];
  const cases = [];
  for (const line of body.split('\n')) {
    const m = /^\s*case\s+([^:]+)$/.exec(line.trim());
    if (!m) continue;
    for (const part of m[1].split(',')) {
      const name = part.trim().replace(/=.*$/, '').trim();
      if (name) cases.push(name);
    }
  }
  return cases;
}

function extractSwiftStringArray(src, constName) {
  const re = new RegExp(`static\\s+let\\s+${constName}\\s*=\\s*\\[([\\s\\S]*?)\\]`);
  const match = re.exec(src);
  assert.ok(match, `expected static let ${constName} in Swift`);
  return [...match[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
}

test('Swift AppSettings and web/src/textsize.js agree on defaults, bounds, and step', () => {
  const usual = /static\s+let\s+usualTextSize\s*=\s*(\d+)/.exec(appSettingsSwift);
  const stride = /static\s+let\s+textSizes\s*=\s*Array\(stride\(from:\s*(\d+),\s*through:\s*(\d+),\s*by:\s*(\d+)\)\)/.exec(
    appSettingsSwift,
  );
  assert.ok(usual, 'AppSettings.usualTextSize must be declared');
  assert.ok(stride, 'AppSettings.textSizes stride must be declared');
  assert.equal(Number(usual[1]), textsize.USUAL);
  assert.equal(Number(stride[1]), textsize.SMALLEST);
  assert.equal(Number(stride[2]), textsize.LARGEST);
  assert.equal(Number(stride[3]), textsize.STEP);
});

test('Swift AppSettings.TextWidth and web/src/textwidth.js agree on cases, titles, and default', () => {
  const swiftCases = extractSwiftEnumCases(appSettingsSwift, 'TextWidth');
  assert.deepEqual(
    swiftCases,
    textwidth.WIDTHS.map((w) => w.id),
  );
  for (const entry of textwidth.WIDTHS) {
    const titleRe = new RegExp(`case\\s+\\.${entry.id}:\\s*return\\s+"([^"]+)"`);
    const m = titleRe.exec(appSettingsSwift);
    assert.ok(m, `AppSettings.TextWidth.${entry.id} title must exist`);
    assert.equal(m[1], entry.label);
  }
  const fallback = /static\s+func\s+textWidth\([\s\S]*?else\s*\{\s*return\s+\.([a-z]+)\s*\}/.exec(appSettingsSwift);
  assert.ok(fallback, 'AppSettings.textWidth(from:) fallback must exist');
  assert.equal(fallback[1], textwidth.USUAL);
});

test('Swift AppSettings.UISize and web/src/uisize.js agree on cases, titles, and default', () => {
  const swiftCases = extractSwiftEnumCases(appSettingsSwift, 'UISize');
  assert.deepEqual(
    swiftCases,
    uisize.SIZES.map((s) => s.id),
  );
  const uiSizeBlock = /enum\s+UISize:\s*String[\s\S]*?\n    \}/.exec(appSettingsSwift);
  assert.ok(uiSizeBlock, 'AppSettings.UISize enum must exist');
  for (const entry of uisize.SIZES) {
    const titleRe = new RegExp(`case\\s+\\.${entry.id}:\\s*return\\s+"([^"]+)"`);
    const m = titleRe.exec(uiSizeBlock[0]);
    assert.ok(m, `AppSettings.UISize.${entry.id} title must exist`);
    assert.equal(m[1], entry.label);
  }
  const fallback = /static\s+func\s+uiSize\([\s\S]*?else\s*\{\s*return\s+\.([a-z]+)\s*\}/.exec(appSettingsSwift);
  assert.ok(fallback, 'AppSettings.uiSize(from:) fallback must exist');
  assert.equal(fallback[1], uisize.USUAL);
});

test('Swift AppSettings scan presets and web/src/fx/scan-shader.js agree on cases and defaults', () => {
  assert.deepEqual(extractSwiftEnumCases(appSettingsSwift, 'ScanStrength'), SCAN_STRENGTHS);
  assert.deepEqual(extractSwiftEnumCases(appSettingsSwift, 'ScanSpeed'), SCAN_SPEEDS);
  assert.deepEqual(extractSwiftEnumCases(appSettingsSwift, 'ScanStyle'), SCAN_STYLES);

  const strengthFallback = /static\s+func\s+scanStrength\([\s\S]*?else\s*\{\s*return\s+\.([a-z]+)\s*\}/.exec(
    appSettingsSwift,
  );
  const speedFallback = /static\s+func\s+scanSpeed\([\s\S]*?else\s*\{\s*return\s+\.([a-z]+)\s*\}/.exec(
    appSettingsSwift,
  );
  const styleFallback = /static\s+func\s+scanStyle\([\s\S]*?else\s*\{\s*return\s+\.([a-z]+)\s*\}/.exec(
    appSettingsSwift,
  );
  assert.equal(strengthFallback?.[1], scanStrengthFrom(null));
  assert.equal(speedFallback?.[1], scanSpeedFrom(null));
  assert.equal(styleFallback?.[1], scanStyleFrom(null));
});

test('Swift AppSettings fonts and web/src/font.js agree on default and curated list', () => {
  const usual = /static\s+let\s+usualFont\s*=\s*"([^"]+)"/.exec(appSettingsSwift);
  assert.equal(usual?.[1], font.USUAL);

  const block = /static\s+let\s+fonts:\s*\[WritingFont\]\s*=\s*\[([\s\S]*?)\]/.exec(appSettingsSwift);
  assert.ok(block, 'AppSettings.fonts list must exist');
  const swiftFonts = [...block[1].matchAll(/WritingFont\(name:\s*(usualFont|"([^"]+)"),\s*kind:\s*\.([a-z]+)/g)].map(
    (m) => ({
      name: m[1] === 'usualFont' ? font.USUAL : m[2],
      kind: m[3],
    }),
  );
  assert.deepEqual(
    swiftFonts,
    font.FONTS.map(({ name, kind }) => ({ name, kind })),
  );
});

test('Swift Theme/AppSettings and web/src/theme.js agree on theme defaults, color keys, and translucency', () => {
  const usualID = /static\s+let\s+usualID\s*=\s*"([^"]+)"/.exec(themesSwift);
  const usualLightID = /static\s+let\s+usualLightID\s*=\s*"([^"]+)"/.exec(themesSwift);
  assert.equal(usualID?.[1], theme.USUAL);
  assert.equal(usualLightID?.[1], theme.USUAL_LIGHT);

  assert.deepEqual(extractSwiftStringArray(themesSwift, 'required'), theme.REQUIRED);
  assert.deepEqual(extractSwiftStringArray(themesSwift, 'optional'), Object.keys(theme.DERIVED));

  const usualTranslucency = /static\s+let\s+usualTranslucency\s*=\s*(\d+)/.exec(appSettingsSwift);
  assert.equal(Number(usualTranslucency?.[1]), theme.strengthFrom(null));

  const themeModeDefault = /var\s+themeMode:\s*ThemeMode\s*\{[\s\S]*?\?\?\s*\.([a-z]+)/.exec(appSettingsSwift);
  assert.equal(themeModeDefault?.[1], theme.modeFrom(null));
});

test('Swift KeyBindingsRules and web/src/keys/keymap.js agree on reserved shortcuts and must-keep commands', () => {
  const mustKeepBlock = /static\s+let\s+mustKeepKey:\s*Set<String>\s*=\s*\[([^\]]+)\]/.exec(keyBindingsEditorSwift);
  assert.ok(mustKeepBlock, 'KeyBindingsRules.mustKeepKey must exist');
  const swiftMustKeep = [...mustKeepBlock[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]).sort();
  assert.deepEqual(swiftMustKeep, Object.keys(MUST_KEEP_KEY).sort());

  const reservedBlock = /private\s+static\s+let\s+commandOwnedReserved:[\s\S]*?=\s*\[([\s\S]*?)\]/.exec(
    keyBindingsEditorSwift,
  );
  assert.ok(reservedBlock, 'KeyBindingsRules.commandOwnedReserved must exist');
  const swiftReserved = Object.fromEntries(
    [...reservedBlock[1].matchAll(/"([^"]+)":\s*\("([^"]+)",\s*"[^"]+",\s*"([^"]+)"\)/g)].map((m) => [
      m[1],
      { command: m[2], label: m[3] },
    ]),
  );
  assert.deepEqual(swiftReserved, RESERVED_OWNER);
});
