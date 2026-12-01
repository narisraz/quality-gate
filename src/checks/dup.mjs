/**
 * Copy-paste detection (jscpd, with the project's .jscpd.json if any) and a ratchet: known clones
 * (known-clones.json, per pair of files) may stay or be removed, a new one fails.
 * A file moved or split in the same commit keeps its known pairs (staged changes).
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { run } from '../tools.mjs';
import { stagedChanges } from '../ratchet.mjs';

const pair = (a, b) => [a, b].sort().join(' <> ');

/**
 * Known pairs moved along the staged changes: a renamed file keeps its pairs, and a pair whose file
 * was split follows the same pair found with a file the commit adds (same other file), with the same count.
 */
export function followMoves(known, found, { renames, left, added }) {
  const next = {};
  for (const [key, n] of Object.entries(known)) {
    const [a, b] = key.split(' <> ');
    const k = pair(renames.get(a) ?? a, renames.get(b) ?? b);
    next[k] = (next[k] ?? 0) + n;
  }
  for (const key of Object.keys(next)) {
    if (found.has(key)) continue;
    const sides = key.split(' <> ');
    const gone = sides.find((f) => left.has(f));
    if (!gone) continue;
    const other = sides.find((f) => f !== gone) ?? gone;
    const heir = [...found.keys()].find((k) => !(k in next) && k.split(' <> ').includes(other) && k.split(' <> ').some((f) => f !== other && added.has(f)));
    if (heir) { next[heir] = next[key]; delete next[key]; }
  }
  return next;
}

export default function dup(cfg, { shrink, args = [] } = {}) {
  const KNOWN = cfg.statePath('known-clones.json');
  const init = args.includes('--init');
  if (init && existsSync(KNOWN)) throw new Error(`${cfg.stateRel('known-clones.json')} exists: a baseline is created once, then it can only shrink (--shrink).`);
  const outDir = mkdtempSync(join(tmpdir(), 'jscpd-'));
  run('jscpd', [...cfg.sources.filter((s) => existsSync(join(cfg.root, s))), '--silent', '--reporters', 'json', '--output', outDir], { root: cfg.root, quiet: true });
  const report = JSON.parse(readFileSync(join(outDir, 'jscpd-report.json'), 'utf8'));
  rmSync(outDir, { recursive: true, force: true });
  const count = new Map();
  const sample = new Map();
  for (const c of report.duplicates) {
    const key = pair(c.firstFile.name, c.secondFile.name);
    count.set(key, (count.get(key) ?? 0) + 1);
    sample.set(key, `${c.firstFile.name}:${c.firstFile.start} = ${c.secondFile.name}:${c.secondFile.start} (${c.lines} lines)`);
  }
  if (init) {
    mkdirSync(dirname(KNOWN), { recursive: true });
    writeFileSync(KNOWN, JSON.stringify(Object.fromEntries([...count].sort()), null, 2) + '\n');
    console.log(`Baseline created: ${count.size} known file pairs in ${cfg.stateRel('known-clones.json')}.`);
  }
  const recorded = existsSync(KNOWN) ? JSON.parse(readFileSync(KNOWN, 'utf8')) : {};
  const known = Object.keys(recorded).length ? followMoves(recorded, count, stagedChanges(cfg.root)) : recorded;
  if (Object.keys(known).some((k) => !(k in recorded))) {
    writeFileSync(KNOWN, JSON.stringify(Object.fromEntries(Object.entries(known).sort()), null, 2) + '\n');
    console.log(`Baseline: known pairs follow the moved or split files in ${cfg.stateRel('known-clones.json')} (stage the file).`);
  }
  const problems = [...count].filter(([k, n]) => n > (known[k] ?? 0)).map(([k]) => `new copy: ${sample.get(k)}`);
  if (shrink) {
    const next = Object.fromEntries(Object.entries(known).flatMap(([k, n]) => (count.has(k) ? [[k, Math.min(n, count.get(k))]] : [])));
    writeFileSync(KNOWN, JSON.stringify(next, null, 2) + '\n');
  }
  if (problems.length) {
    console.error(`✗ Duplication: reuse the existing code instead of copying it.\n${problems.map((p) => `  ${p}`).join('\n')}`);
    return false;
  }
  const total = report.statistics.total;
  console.log(`Duplication: ${total.percentage}% (${total.clones} known clones, none new).`);
  return true;
}
