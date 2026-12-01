/**
 * Structural rules of the project, written as ast-grep rules (sgconfig.yml and its rule folders): what a linter
 * cannot say simply, such as "only verify may cast to Checked". Each finding of severity error fails; a rule says
 * which files it allows with `ignores`. Skipped when the project has no sgconfig.yml.
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { run } from '../tools.mjs';

export default function patterns(cfg) {
  if (!existsSync(join(cfg.root, 'sgconfig.yml'))) { console.log('Patterns: skipped (no sgconfig.yml).'); return true; }
  const out = run('@ast-grep/cli', ['scan', '--json=stream', ...cfg.sources.filter((s) => existsSync(join(cfg.root, s)))], { root: cfg.root, bin: 'ast-grep' });
  const found = out.split('\n').filter(Boolean).map((l) => JSON.parse(l));
  const problems = found.filter((f) => f.severity === 'error').map((f) => `${f.file}:${f.range.start.line + 1} ${f.message} (${f.ruleId})`);
  if (problems.length) {
    console.error(`✗ Patterns: the code breaks a structural rule of the project (sgconfig.yml).\n${problems.map((p) => `  ${p}`).join('\n')}`);
    return false;
  }
  console.log(`Patterns: ${found.length} findings, none an error.`);
  return true;
}
