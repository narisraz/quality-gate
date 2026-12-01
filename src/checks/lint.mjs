/**
 * ESLint with a ratchet. Existing debt is listed in baseline.json (file, rule, function → current value):
 * it may stay or shrink, never grow, and no new violation is accepted. Limits live in the project's ESLint config.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, relative } from 'node:path';
import { run } from '../tools.mjs';
import { stagedChanges } from '../ratchet.mjs';

/**
 * Baseline keys ("file::rule::name") moved along the staged changes: a renamed file keeps its entries,
 * and an entry gone from a split file follows the same rule and name found in a file the commit adds.
 */
export function followMoves(baseline, found, { renames, left, added }) {
  const next = {};
  for (const [key, allowed] of Object.entries(baseline)) {
    const [file, ...rest] = key.split('::');
    next[[renames.get(file) ?? file, ...rest].join('::')] = allowed;
  }
  for (const key of Object.keys(next)) {
    const [file, ...rest] = key.split('::');
    if (found.has(key) || !left.has(file)) continue;
    const what = rest.join('::');
    const heir = [...found.keys()].find((k) => !(k in next) && added.has(k.split('::')[0]) && k.split('::').slice(1).join('::') === what);
    if (heir) { next[heir] = next[key]; delete next[key]; }
  }
  return next;
}

export default function lint(cfg, { shrink, args = [] } = {}) {
  const BASELINE = cfg.statePath('baseline.json');
  const init = args.includes('--init');
  if (init && existsSync(BASELINE)) throw new Error(`${cfg.stateRel('baseline.json')} exists: a baseline is created once, then it can only shrink (--shrink).`);
  const out = run('eslint', ['.', '-f', 'json'], { root: cfg.root });
  /** "Function 'Chiffres' has a complexity of 38." → key "...::complexity::Chiffres", value 38 */
  const found = new Map();
  const hard = [];
  for (const f of JSON.parse(out)) {
    for (const m of f.messages.filter((x) => x.severity === 2)) {
      const file = relative(cfg.root, f.filePath);
      const name = /'([^']+)'/.exec(m.message)?.[1] ?? '';
      const value = Number(/(\d+)\)?\. Maximum/.exec(m.message)?.[1]);
      const where = `${file}:${m.line}`;
      if (!Number.isFinite(value)) hard.push(`${where} ${m.ruleId}: ${m.message}`);
      else found.set(`${file}::${m.ruleId}::${name}`, { value, where, message: m.message });
    }
  }
  if (init) {
    if (hard.length) {
      console.error(`✗ These rules have no measurable value, so they cannot be baselined: fix them or turn them off first.\n${hard.map((p) => `  ${p}`).join('\n')}`);
      return false;
    }
    mkdirSync(dirname(BASELINE), { recursive: true });
    writeFileSync(BASELINE, JSON.stringify(Object.fromEntries([...found].map(([k, v]) => [k, v.value]).sort()), null, 2) + '\n');
    console.log(`Baseline created: ${found.size} known items in ${cfg.stateRel('baseline.json')}.`);
  }
  const recorded = existsSync(BASELINE) ? JSON.parse(readFileSync(BASELINE, 'utf8')) : {};
  const baseline = Object.keys(recorded).length ? followMoves(recorded, found, stagedChanges(cfg.root)) : recorded;
  if (Object.keys(baseline).some((k) => !(k in recorded))) {
    writeFileSync(BASELINE, JSON.stringify(Object.fromEntries(Object.entries(baseline).sort()), null, 2) + '\n');
    console.log(`Baseline: entries follow the moved or split files in ${cfg.stateRel('baseline.json')} (stage the file).`);
  }
  const problems = [...hard];
  for (const [key, { value, where, message }] of found) {
    const allowed = baseline[key];
    if (allowed === undefined) problems.push(`${where} new: ${message}`);
    else if (value > allowed) problems.push(`${where} grew from ${allowed} to ${value}: ${message}`);
  }
  if (shrink) {
    const next = {};
    for (const [key, allowed] of Object.entries(baseline)) {
      const now = found.get(key)?.value;
      if (now !== undefined) next[key] = Math.min(now, allowed);
    }
    writeFileSync(BASELINE, JSON.stringify(next, null, 2) + '\n');
    console.log(`Baseline: ${Object.keys(baseline).length} → ${Object.keys(next).length} entries.`);
  }
  const paid = Object.keys(baseline).filter((k) => (found.get(k)?.value ?? 0) < baseline[k]);
  if (paid.length) console.log(`${paid.length} baseline entries improved: run with --shrink to lock the gain in.`);
  if (problems.length) {
    console.error(`✗ Code health limits (ESLint config):\n${problems.map((p) => `  ${p}`).join('\n')}`);
    return false;
  }
  console.log(`Code health: no new debt (${Object.keys(baseline).length} known items in baseline).`);
  return true;
}
