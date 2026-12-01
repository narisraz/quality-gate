/**
 * Registry of what a human validates: business rules (`<source>/<package>/rules/*.rule.test.ts`) and the
 * knowledge registry. A file is validated when its exact content (sha256) is recorded in rules.lock.json.
 * Changing a validated file without a new validation fails, and a commit that records a validation may not
 * touch anything else: the person validates the rule, not the code.
 */
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { architectureOf } from '../architecture.mjs';

export function ruleFiles(cfg) {
  const { root } = cfg;
  const kdir = join(root, cfg.knowledge);
  const knowledge = existsSync(kdir) ? readdirSync(kdir).filter((f) => f.endsWith('.knowledge.mjs')).map((f) => join(cfg.knowledge, f)) : [];
  const rules = cfg.sources.flatMap((top) => {
    const dir = join(root, top);
    if (!existsSync(dir)) return [];
    const candidates = [join(dir, 'rules'), ...readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => join(dir, e.name, 'rules'))];
    return candidates.flatMap((r) => (existsSync(r) ? readdirSync(r).filter((f) => f.endsWith('.rule.test.ts')).map((f) => relative(root, join(r, f))) : []));
  });
  const arch = architectureOf(cfg);
  const glossaries = arch ? arch.contexts.map((c) => join(arch.domain, c, 'glossary.md')).filter((f) => existsSync(join(root, f))) : [];
  return [...knowledge, ...rules, ...glossaries].sort();
}

const sha = (cfg, file) => createHash('sha256').update(readFileSync(join(cfg.root, file))).digest('hex');
export const ruleTitles = (cfg, file) => (file.endsWith('.md')
  ? [readFileSync(join(cfg.root, file), 'utf8').match(/^#\s+(.+)$/m)?.[1] ?? file]
  : [...readFileSync(join(cfg.root, file), 'utf8').matchAll(/(?:rule|knowledge)\(\s*'((?:[^'\\]|\\.)*)'/g)].map((m) => m[1]));
export const readLock = (cfg) => (existsSync(cfg.statePath('rules.lock.json')) ? JSON.parse(readFileSync(cfg.statePath('rules.lock.json'), 'utf8')) : {});
export const fileSha = sha;

export function validate(cfg, files, by) {
  if (!by) throw new Error('--by <name> is required: who validated the rule?');
  const lock = readLock(cfg);
  const on = new Date().toISOString().slice(0, 10);
  const known = ruleFiles(cfg);
  for (const f of files) {
    const file = relative(cfg.root, join(process.cwd(), f));
    if (!known.includes(file)) throw new Error(`Not a rule file: ${file}`);
    lock[file] = { validatedBy: by, on, sha256: sha(cfg, file) };
    console.log(`validated: ${file} (${by}, ${on})`);
  }
  writeFileSync(cfg.statePath('rules.lock.json'), JSON.stringify(Object.fromEntries(Object.entries(lock).sort()), null, 2) + '\n');
  console.log(`\nCommit ${cfg.stateRel('rules.lock.json')} on its own: git commit -m "Rules validated by ${by}" ${cfg.stateRel('rules.lock.json')}`);
}

/** Commits not yet on the main branch that record a validation must touch nothing but the lock file. */
function validationCommitsAreAlone(cfg) {
  const lockRel = cfg.stateRel('rules.lock.json');
  const git = (...args) => execFileSync('git', args, { cwd: cfg.root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  let commits;
  try { git('rev-parse', '--verify', '--quiet', cfg.mainBranch); commits = git('rev-list', `${cfg.mainBranch}..HEAD`); } catch { return []; }
  const problems = [];
  for (const c of commits.split('\n').filter(Boolean)) {
    const files = git('diff-tree', '--no-commit-id', '--name-only', '-r', c).split('\n').filter(Boolean);
    if (files.includes(lockRel) && files.length > 1) problems.push(`commit ${c.slice(0, 7)} records a validation and also changes: ${files.filter((f) => f !== lockRel).join(', ')}`);
  }
  return problems;
}

export default function rules(cfg, { quiet } = {}) {
  const lock = readLock(cfg);
  const files = ruleFiles(cfg);
  const changed = [], pending = [], validated = [];
  for (const f of files) {
    const entry = lock[f];
    const row = { file: f, titles: ruleTitles(cfg, f), entry };
    if (!entry) pending.push(row);
    else if (entry.sha256 !== sha(cfg, f)) changed.push(row);
    else validated.push(row);
  }
  const gone = Object.keys(lock).filter((f) => !files.includes(f));
  const print = (label, rows) => {
    if (!rows.length) return;
    console.log(`\n${label} (${rows.length})`);
    for (const r of rows) for (const t of r.titles) console.log(`  - ${t}  [${r.file}${r.entry ? `, ${r.entry.validatedBy} ${r.entry.on}` : ''}]`);
  };
  if (!quiet) print('Validated', validated);
  print('Waiting for validation', pending);
  print('CHANGED AFTER VALIDATION', changed);
  const problems = [
    ...changed.map((r) => `${r.file} changed after it was validated: revert it, or have it validated again.`),
    ...gone.map((f) => `${f} was validated but no longer exists: removing a rule needs a validation too (remove it from ${cfg.stateRel('rules.lock.json')} in its own commit).`),
    ...validationCommitsAreAlone(cfg),
  ];
  console.log(`Rules: ${validated.length} validated, ${pending.length} waiting, ${changed.length} changed.`);
  if (problems.length) console.error(problems.map((p) => `✗ ${p}`).join('\n'));
  return problems.length === 0;
}
