// Pure catalog filtering, fuzzy/prefix search, ranking, and recency for the Cmd+P Command Palette.
// Nothing here touches the DOM: features/palette.js drives the modal from these functions.

import { GLOBAL } from './keymap.js';
import { formatKeyBadge } from './lab.js';

/** Global commands that are internal editing/launcher keys rather than palette actions. */
export const EXCLUDED_COMMANDS = new Set(['palette', 'text.tab', 'text.tabBack']);

/** Human-readable labels for contextual Lab walk-through actions when enabled. */
export const LAB_WALK_LABELS = {
  'lab.ghost': 'The Lab: Ghost Cut',
  'lab.revive': 'The Lab: Revive Cut',
  'lab.next': 'The Lab: Next Cut',
  'lab.cancel': 'The Lab: Cancel Walk-Through',
  'lab.fix': 'The Lab: Fix Typo',
  'lab.keep': 'The Lab: Keep Original',
};

const SEPARATOR = /[\s.\-:/+,()]/;

/** Whether `entry` from `buildCatalog` belongs in the Command Palette. */
export function isPaletteCommand(entry) {
  if (!entry || entry.mode !== GLOBAL) return false;
  if (EXCLUDED_COMMANDS.has(entry.command)) return false;
  if (entry.command.startsWith('vim.') && entry.command !== 'vim.toggle') return false;
  return true;
}

/**
 * Builds the snapshot of palette items from the live catalog and command availability.
 * Must be called before moving focus into the palette input so focus/selection predicates
 * (`commands.can`) evaluate against the active editor/Overflow state.
 * @param {{ catalog: any[], can?: (command: string) => boolean, keyLabel?: ((command: string) => string | null | undefined) | null, extra?: any[] }} options
 */
export function buildPaletteItems({ catalog, can = () => true, keyLabel = null, extra = [] }) {
  const items = [];
  const seen = new Set();

  for (const entry of catalog) {
    if (!isPaletteCommand(entry)) continue;
    if (seen.has(entry.command)) continue;
    const enabled = entry.native ? true : Boolean(can(entry.command));
    // Contextual Lab pass actions only appear while their pass is active.
    if (entry.command.startsWith('lab.') && !enabled) continue;
    seen.add(entry.command);
    const activeKey = keyLabel ? (keyLabel(entry.command) ?? '') : (entry.keys?.[0] ?? '');
    const allKeys = Array.isArray(entry.keys) && entry.keys.length ? [...entry.keys] : activeKey ? [activeKey] : [];
    items.push({
      command: entry.command,
      label: entry.label || entry.command,
      group: entry.group || 'Other',
      keys: activeKey,
      allKeys,
      native: Boolean(entry.native),
      enabled,
      order: items.length,
    });
  }

  for (const entry of extra) {
    if (!entry || seen.has(entry.command)) continue;
    const enabled = Boolean(can(entry.command));
    if (!enabled) continue;
    seen.add(entry.command);
    const allKeys = Array.isArray(entry.keys) ? [...entry.keys] : entry.keys ? [entry.keys] : [];
    items.push({
      command: entry.command,
      label: entry.label || LAB_WALK_LABELS[entry.command] || entry.command,
      group: entry.group || 'Overflow & Lab',
      keys: allKeys[0] ?? '',
      allKeys,
      native: false,
      enabled: true,
      order: items.length,
    });
  }

  return items;
}

function isBoundary(raw, pos) {
  if (pos <= 0) return true;
  const prev = raw[pos - 1];
  const curr = raw[pos];
  if (SEPARATOR.test(prev)) return true;
  return prev >= 'a' && prev <= 'z' && curr >= 'A' && curr <= 'Z';
}

function rangeIndices(start, length) {
  const out = [];
  for (let i = 0; i < length; i += 1) out.push(start + i);
  return out;
}

/**
 * Optimal subsequence match using DP so word-boundary and consecutive runs win over
 * scattered greedy matches (e.g. "md" picks M-d in "Markdown").
 */
function fuzzySubsequence(raw, lower, compact) {
  const m = compact.length;
  const n = lower.length;
  if (m === 0 || m > n) return null;

  // Quick existence check before allocating DP tables.
  let qi = 0;
  for (let j = 0; j < n && qi < m; j += 1) {
    if (lower[j] === compact[qi]) qi += 1;
  }
  if (qi < m) return null;

  const NEG = -1e9;
  const dp = Array.from({ length: m }, () => new Float64Array(n).fill(NEG));
  const prev = Array.from({ length: m }, () => new Int32Array(n).fill(-1));

  for (let j = 0; j < n; j += 1) {
    if (lower[j] !== compact[0]) continue;
    let s = 10 - j * 0.5;
    if (j === 0) s += 24;
    else if (isBoundary(raw, j)) s += 18;
    dp[0][j] = s;
  }

  for (let i = 1; i < m; i += 1) {
    const ch = compact[i];
    for (let j = i; j < n; j += 1) {
      if (lower[j] !== ch) continue;
      const bonus = 10 + (isBoundary(raw, j) ? 18 : 0);
      let best = NEG;
      let bestK = -1;
      for (let k = i - 1; k < j; k += 1) {
        const prior = dp[i - 1][k];
        if (prior <= NEG / 2) continue;
        const step = k === j - 1 ? 22 : -(j - k - 1) * 2;
        const candidate = prior + bonus + step;
        if (candidate > best) {
          best = candidate;
          bestK = k;
        }
      }
      dp[i][j] = best;
      prev[i][j] = bestK;
    }
  }

  let bestEnd = -1;
  let bestScore = NEG;
  for (let j = m - 1; j < n; j += 1) {
    if (dp[m - 1][j] > bestScore) {
      bestScore = dp[m - 1][j];
      bestEnd = j;
    }
  }
  if (bestEnd < 0 || bestScore <= NEG / 2) return null;

  const indices = new Array(m);
  let cur = bestEnd;
  for (let i = m - 1; i >= 0; i -= 1) {
    indices[i] = cur;
    cur = prev[i][cur];
  }
  return {
    tier: 1,
    score: 1000 + Math.round(bestScore) - Math.min(100, n - m),
    indices,
  };
}

/**
 * Matches `query` against `text` with clear tier separation:
 * 4: prefix > 3: word-boundary prefix > 2: contiguous substring > 1: fuzzy subsequence.
 */
export function matchText(text, query, { allowSubstring = true, allowFuzzy = true } = {}) {
  if (typeof text !== 'string' || !text) return null;
  const q = (query ?? '').trim().toLowerCase();
  if (!q) return { tier: 0, score: 0, indices: [] };

  const lower = text.toLowerCase();
  if (lower.startsWith(q)) {
    return {
      tier: 4,
      score: 4000 - Math.min(200, lower.length - q.length),
      indices: rangeIndices(0, q.length),
    };
  }

  // Word-boundary prefix (earliest boundary match wins).
  let searchFrom = 0;
  while (searchFrom <= lower.length - q.length) {
    const pos = lower.indexOf(q, searchFrom);
    if (pos < 0) break;
    if (isBoundary(text, pos)) {
      return {
        tier: 3,
        score: 3000 - Math.min(200, pos * 2) - Math.min(200, lower.length - q.length),
        indices: rangeIndices(pos, q.length),
      };
    }
    searchFrom = pos + 1;
  }

  if (allowSubstring) {
    const pos = lower.indexOf(q);
    if (pos >= 0) {
      return {
        tier: 2,
        score: 2000 - Math.min(200, pos * 2) - Math.min(200, lower.length - q.length),
        indices: rangeIndices(pos, q.length),
      };
    }
  }

  if (allowFuzzy) {
    const compact = q.replace(/\s+/g, '');
    return fuzzySubsequence(text, lower, compact);
  }

  return null;
}

function matchKeyList(allKeys, query) {
  let best = null;
  for (const key of allKeys ?? []) {
    for (const form of [key, formatKeyBadge(key)]) {
      if (!form) continue;
      // Only prefix / word-boundary matches on keys so "md" never falsely matches "Cmd+B".
      const hit = matchText(form, query, { allowSubstring: false, allowFuzzy: false });
      if (hit && (!best || hit.score > best.score)) best = hit;
    }
  }
  return best;
}

function scoreSingleQuery(item, q) {
  const labelHit = matchText(item.label, q);
  const commandHit = matchText(item.command, q);
  const groupHit = matchText(item.group, q, { allowFuzzy: false });
  const keyHit = matchKeyList(item.allKeys, q);

  const candidates = [];
  if (labelHit) candidates.push(labelHit.score);
  if (commandHit) candidates.push(commandHit.score - 120);
  if (keyHit) candidates.push(keyHit.score - 60);
  if (groupHit) candidates.push(groupHit.score - 260);

  if (!candidates.length) return null;
  return {
    score: Math.max(...candidates),
    indices: labelHit ? labelHit.indices : [],
  };
}

/** Scores one palette item against `query` (including multi-word token queries). */
export function scoreItem(item, query) {
  const q = (query ?? '').trim();
  if (!q) return { score: 0, indices: [] };

  const direct = scoreSingleQuery(item, q);
  const tokens = q.split(/\s+/);
  if (tokens.length === 1) return direct;

  let total = 0;
  const labelIndexSet = new Set();
  for (const token of tokens) {
    const hit = scoreSingleQuery(item, token);
    if (!hit) return direct;
    total += hit.score;
    for (const idx of hit.indices) labelIndexSet.add(idx);
  }
  const tokenScore = Math.round(total / tokens.length) - 180;
  if (direct && direct.score >= tokenScore) return direct;
  return {
    score: tokenScore,
    indices: [...labelIndexSet].sort((a, b) => a - b),
  };
}

/**
 * Filters and ranks palette items for `query`.
 * - Empty query: runnable items first (MRU recency first, then catalog order), disabled items at the bottom.
 * - Non-empty query: runnable items first, ranked by match score (with gentle MRU tiebreaker), then disabled items.
 */
export function filterPaletteItems(items, query, { recent = [] } = {}) {
  const q = (query ?? '').trim();
  const recentRank = new Map(recent.map((command, index) => [command, index]));

  if (!q) {
    return [...items]
      .sort((a, b) => {
        if (a.enabled !== b.enabled) return a.enabled ? -1 : 1;
        if (a.enabled) {
          const ra = recentRank.get(a.command) ?? Infinity;
          const rb = recentRank.get(b.command) ?? Infinity;
          if (ra !== rb) return ra - rb;
        }
        return (a.order ?? 0) - (b.order ?? 0);
      })
      .map((item) => ({ ...item, indices: [] }));
  }

  const matched = [];
  for (const item of items) {
    const hit = scoreItem(item, q);
    if (!hit) continue;
    const rank = recentRank.get(item.command);
    const recencyBonus = rank !== undefined ? (recent.length - rank) * 3 : 0;
    matched.push({
      ...item,
      indices: hit.indices,
      _score: hit.score + recencyBonus,
    });
  }

  matched.sort((a, b) => {
    if (a.enabled !== b.enabled) return a.enabled ? -1 : 1;
    if (b._score !== a._score) return b._score - a._score;
    return (a.order ?? 0) - (b.order ?? 0);
  });

  return matched.map(({ _score, ...rest }) => rest);
}

/** Records a command at the head of the session MRU list. */
export function recordRecent(recent, command, limit = 8) {
  if (!command) return [...recent];
  return [command, ...recent.filter((name) => name !== command)].slice(0, limit);
}
