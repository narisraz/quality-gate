/**
 * Copy-paste detection (jscpd, with the project's .jscpd.json if any) and a ratchet: known clones
 * (known-clones.json, per pair of files) may stay or be removed, a new one fails.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { run } from '../tools.mjs';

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
    const key = [c.firstFile.name, c.secondFile.name].sort().join(' <> ');
    count.set(key, (count.get(key) ?? 0) + 1);
    sample.set(key, `${c.firstFile.name}:${c.firstFile.start} = ${c.secondFile.name}:${c.secondFile.start} (${c.lines} lines)`);
  }
  if (init) {
    mkdirSync(dirname(KNOWN), { recursive: true });
    writeFileSync(KNOWN, JSON.stringify(Object.fromEntries([...count].sort()), null, 2) + '\n');
    console.log(`Baseline created: ${count.size} known file pairs in ${cfg.stateRel('known-clones.json')}.`);
  }
  const known = existsSync(KNOWN) ? JSON.parse(readFileSync(KNOWN, 'utf8')) : {};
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
