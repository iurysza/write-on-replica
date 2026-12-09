// Puts the runs that scripts/bench-all.sh made side by side: for every number a measurement
// reported, the median, the least and the most across the runs.
//   node tests/perf/summary.mjs <dir with raw/run-N/<name>.json> [about.json]
// Writes summary.json and summary.md into that folder.
import { readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

/**
 * Every number in what one measurement logged, under a name that says where it was:
 * `typing.5000.frame.median`, `launch.readyMs`. A row that names a size of piece (`words`)
 * has it in the name; the size itself, and how many samples a spread had, are left out.
 * @param {string} name the measurement
 * @param {string[]} logs the lines it logged, the rows being JSON
 * @returns {Record<string, number>}
 */
export function flatten(name, logs) {
  const out = {};
  const walk = (value, path) => {
    if (typeof value === 'number') out[path] = value;
    else if (value && typeof value === 'object') {
      for (const [key, inner] of Object.entries(value)) {
        if (key !== 'n') walk(inner, `${path}.${key}`);
      }
    }
  };
  for (const line of logs) {
    let row;
    try {
      row = JSON.parse(line);
    } catch {
      continue; // a remark, not a row
    }
    if (!row || typeof row !== 'object') continue;
    const { words, ...rest } = row;
    walk(rest, words === undefined ? name : `${name}.${words}`);
  }
  return out;
}

const round = (value) => Math.round(value * 100) / 100;

/** The median of a list of numbers: the middle one, or the mean of the middle two. */
export function median(values) {
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/**
 * @param {Record<string, number>[]} runs what `flatten` made of each run
 * @returns {Record<string, { median, min, max, runs: number[] }>} by name, in the order first seen
 */
export function summarize(runs) {
  const out = {};
  for (const name of new Set(runs.flatMap((run) => Object.keys(run)))) {
    const values = runs.map((run) => run[name]).filter((value) => typeof value === 'number');
    out[name] = { median: round(median(values)), min: round(Math.min(...values)), max: round(Math.max(...values)), runs: values };
  }
  return out;
}

// The numbers a reader looks for first. The rest are in summary.json.
const HEADLINES = [
  [/^typing\.[^.]+\.frame\.(median|p95)$/, 'ms'],
  [/^typing\.[^.]+\.(handlers|drawing)$/, 'ms'],
  [/^launch\.readyMs$/, 'ms'],
  [/^launch\.memoryMB\.total$/, 'MB'],
  [/^launch\.idleCpuMsOver5s\.(app|web|gpu)$/, 'ms'],
  [/^scroll\.[^.]+\.render\.median$/, 'ms'],
  [/^scroll\.[^.]+\.wheel\.(median|p95)$/, 'ms'],
  [/^scroll\.[^.]+\.frames\.(median|max)$/, 'ms'],
  [/^scroll\.[^.]+\.frames\.over25ms$/, ''],
  [/^scroll\.[^.]+\.jump\.(median|p95)$/, 'ms'],
];

/** The summary as a page of Markdown. `about` is what bench-all.sh noted of the run. */
export function markdown(summary, about = {}) {
  const lines = ['# Write On: speed', ''];
  for (const [key, value] of Object.entries(about)) lines.push(`- ${key}: ${value}`);
  if (Object.keys(about).length) lines.push('');
  lines.push('Each figure is one number from one run of a measurement; here are its median, least and', 'most across the runs. `typing` and `scroll` are named with the words in the piece.', '');
  const table = (title, rows) => {
    if (!rows.length) return;
    lines.push(`## ${title}`, '', '| Measure | Median | Min | Max | |', '| --- | ---: | ---: | ---: | --- |');
    for (const [name, s, unit] of rows) lines.push(`| \`${name}\` | ${s.median} | ${s.min} | ${s.max} | ${unit} |`);
    lines.push('');
  };
  const unitOf = (name) => HEADLINES.find(([pattern]) => pattern.test(name))?.[1];
  for (const [title, prefix] of [['Typing: a key to the frame that shows the letter', 'typing.'], ['Launch', 'launch.'], ['A long piece: showing it and scrolling it', 'scroll.']]) {
    table(title, Object.entries(summary).filter(([name]) => name.startsWith(prefix) && unitOf(name) !== undefined).map(([name, s]) => [name, s, unitOf(name)]));
  }
  lines.push('Every other number is in `summary.json`, and what each run logged in `raw/`.', '');
  return lines.join('\n');
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const dir = process.argv[2];
  if (!dir || !existsSync(join(dir, 'raw'))) {
    console.error('usage: node tests/perf/summary.mjs <dir with raw/run-N/<name>.json> [about.json]');
    process.exit(2);
  }
  const about = process.argv[3] ? JSON.parse(readFileSync(process.argv[3], 'utf8')) : {};
  const folders = readdirSync(join(dir, 'raw')).filter((name) => /^run-\d+$/.test(name)).sort((a, b) => a.slice(4) - b.slice(4));
  const runs = folders.map((folder) => {
    const flat = {};
    for (const file of readdirSync(join(dir, 'raw', folder)).filter((name) => name.endsWith('.json')).sort()) {
      const result = JSON.parse(readFileSync(join(dir, 'raw', folder, file), 'utf8'));
      Object.assign(flat, flatten(result.scenario ?? file.slice(0, -5), result.logs ?? []));
    }
    return flat;
  });
  const summary = summarize(runs);
  writeFileSync(join(dir, 'summary.json'), `${JSON.stringify({ about, runs: runs.length, measures: summary }, null, 2)}\n`);
  writeFileSync(join(dir, 'summary.md'), markdown(summary, about));
  console.log(markdown(summary, about));
}
