/**
 * Writes every business rule and every knowledge entry, with examples and validation status, to one JSON
 * file for a review screen. Rule tests run with vitest in each `rulePackages` folder (RULES_EXPORT).
 * The labels of knowledge rows are in French: the review screen speaks the validator's language.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { tmpdir } from 'node:os';
import { fileSha, readLock } from './rules.mjs';
import { loadKnowledge } from './knowledge.mjs';
import { binOf } from '../tools.mjs';

async function knowledgeRows(cfg) {
  const knownFile = cfg.statePath('known-knowledge.json');
  const known = existsSync(knownFile) ? JSON.parse(readFileSync(knownFile, 'utf8')) : [];
  return (await loadKnowledge(cfg)).map((k) => {
    const debt = known.filter((id) => id.startsWith(`${k.file} :: `)).map((id) => id.split(' @ ')[1]);
    return {
      file: join(cfg.root, k.file), title: k.title, why: k.why,
      examples: [
        { case: 'Seul endroit autorisé', given: k.home.join(', '), expected: 'autorisé' },
        ...k.forbidden.map((p) => ({ case: `Ailleurs, refusé : ${p.meaning}`, given: p.pattern, expected: 'commit refusé' })),
        { case: 'Code existant à ramener dans sa maison', given: debt.length ? [...new Set(debt)].join(', ') : 'aucun', expected: debt.length ? 'à corriger, ne peut que diminuer' : '—' },
      ],
      properties: [],
    };
  });
}

export default async function exportRules(cfg, { out = join(cfg.root, 'reports/rules.json') } = {}) {
  const jsonl = join(tmpdir(), `rules-${process.pid}.jsonl`);
  rmSync(jsonl, { force: true });
  for (const pkg of cfg.rulePackages) {
    const dir = join(cfg.root, pkg);
    execFileSync(process.execPath, [binOf('vitest', 'vitest', dir), 'run', 'rules', '--reporter=dot'], { cwd: dir, env: { ...process.env, RULES_EXPORT: jsonl }, stdio: 'ignore' });
  }
  const lock = readLock(cfg);
  const fromTests = existsSync(jsonl) ? readFileSync(jsonl, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
  const rules = [...fromTests, ...(await knowledgeRows(cfg))].map((r) => {
    const file = relative(cfg.root, r.file);
    const hash = fileSha(cfg, file);
    const entry = lock[file];
    const status = !entry ? 'waiting' : entry.sha256 === hash ? 'validated' : 'changed';
    return { ...r, file, sha256: hash, status, validatedBy: entry?.validatedBy ?? null, validatedOn: entry?.on ?? null };
  }).sort((a, b) => a.file.localeCompare(b.file));
  let commit = null;
  try { commit = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: cfg.root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { /* no git checkout */ }
  writeFileSync(out, JSON.stringify({ repo: cfg.repo, commit, exportedAt: new Date().toISOString(), rules }, null, 2) + '\n');
  rmSync(jsonl, { force: true });
  console.log(`${rules.length} rules written to ${relative(process.cwd(), out)}`);
  return true;
}
