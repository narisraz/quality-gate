/**
 * Copy-paste detection (jscpd 5, written in Rust, with the project's .jscpd.json if any) and a ratchet: known clones
 * (known-clones.json, per pair of files) may stay or be removed, a new one fails. Two kinds count: exact copies
 * (the same tokens), and similar copies (`--similarity`: two functions whose syntax trees are mostly the same once
 * local names and literals are blanked out, i.e. a copy changed a little). Constructors are left out of the similar
 * ones: dependency injection makes them all look alike.
 * A file moved or split in the same commit keeps its known pairs (staged changes). jscpd attributes a block found in
 * several files to the pair it meets first, in path order: moving a file can hand a known clone to another pair that
 * shares one of its files, so a pair that lost clones gives them to such a pair, when the commit touches it.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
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

/**
 * Known clones handed to another pair by jscpd once files moved: a pair found more often than known takes the clones
 * a known pair lost (found less often), when both share a file and the commit touches a file of the pair that grows.
 */
export function followReattributions(known, found, { left, added }) {
  const next = { ...known };
  const touched = (f) => left.has(f) || added.has(f);
  const lost = (k) => next[k] - (found.get(k) ?? 0);
  for (const [k, n] of found) {
    const sides = k.split(' <> ');
    if (!sides.some(touched)) continue;
    for (const d of Object.keys(next)) {
      const excess = n - (next[k] ?? 0);
      if (excess <= 0) break;
      if (d === k || lost(d) <= 0 || !d.split(' <> ').some((f) => sides.includes(f))) continue;
      const moved = Math.min(excess, lost(d));
      next[k] = (next[k] ?? 0) + moved;
      next[d] -= moved;
      if (!next[d]) delete next[d];
    }
  }
  return next;
}

export default function dup(cfg, { shrink, args = [] } = {}) {
  const KNOWN = cfg.statePath('known-clones.json');
  const init = args.includes('--init');
  if (init && existsSync(KNOWN)) throw new Error(`${cfg.stateRel('known-clones.json')} exists: a baseline is created once, then it can only shrink (--shrink).`);
  const outDir = mkdtempSync(join(tmpdir(), 'jscpd-'));
  run('jscpd', [...cfg.sources.filter((x) => existsSync(join(cfg.root, x))), '--similarity', '--absolute', '--silent', '--reporters', 'json', '--output', outDir], { root: cfg.root, quiet: true });
  const report = JSON.parse(readFileSync(join(outDir, 'jscpd-report.json'), 'utf8'));
  rmSync(outDir, { recursive: true, force: true });
  const clones = report.duplicates.filter((c) => c.kind !== 'similar' || !/^\s*constructor\s*\(/.test(c.fragment ?? ''));
  const count = new Map();
  const sample = new Map();
  for (const c of clones) {
    const [a, b] = [relative(cfg.root, c.firstFile.name), relative(cfg.root, c.secondFile.name)];
    const key = pair(a, b);
    count.set(key, (count.get(key) ?? 0) + 1);
    sample.set(key, [...(sample.get(key) ?? []), c.kind === 'similar' ? `similar copy: ${a}:${c.firstFile.start} ~ ${b}:${c.secondFile.start} (${c.lines} lines)` : `copy: ${a}:${c.firstFile.start} = ${b}:${c.secondFile.start} (${c.lines} lines)`]);
  }
  if (init) {
    mkdirSync(dirname(KNOWN), { recursive: true });
    writeFileSync(KNOWN, JSON.stringify(Object.fromEntries([...count].sort()), null, 2) + '\n');
    console.log(`Baseline created: ${count.size} known file pairs in ${cfg.stateRel('known-clones.json')}.`);
  }
  const recorded = existsSync(KNOWN) ? JSON.parse(readFileSync(KNOWN, 'utf8')) : {};
  const changes = stagedChanges(cfg.root);
  const known = Object.keys(recorded).length ? followReattributions(followMoves(recorded, count, changes), count, changes) : recorded;
  if (Object.keys(known).some((k) => known[k] !== recorded[k]) || Object.keys(recorded).some((k) => !(k in known))) {
    writeFileSync(KNOWN, JSON.stringify(Object.fromEntries(Object.entries(known).sort()), null, 2) + '\n');
    console.log(`Baseline: known pairs follow the moved or split files in ${cfg.stateRel('known-clones.json')} (stage the file).`);
  }
  const problems = [...count].filter(([k, n]) => n > (known[k] ?? 0)).flatMap(([k]) => sample.get(k).map((x) => `new ${x}`));
  if (shrink) {
    const next = Object.fromEntries(Object.entries(known).flatMap(([k, n]) => (count.has(k) ? [[k, Math.min(n, count.get(k))]] : [])));
    writeFileSync(KNOWN, JSON.stringify(next, null, 2) + '\n');
  }
  if (problems.length) {
    console.error(`✗ Duplication: reuse the existing code instead of copying it.\n${problems.map((p) => `  ${p}`).join('\n')}`);
    return false;
  }
  const total = report.statistics.total;
  console.log(`Duplication: ${total.percentage.toFixed(2)}% (${clones.length} known clones, none new).`);
  return true;
}
