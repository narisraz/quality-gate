#!/usr/bin/env node
/**
 * quality-gate: one command a project runs before every commit and before every deploy.
 *
 *   quality-gate check [--fast]          run the configured checks (all of them, or the fast set); exit 1 on failure
 *   quality-gate <check> [--shrink|--init]   one check: rules, lint, deps, architecture, dup, reuse, knowledge, catalog, tests, constants, readable, map
 *   quality-gate new [folder] [--web --api --lang fr|en --live <url> --yes]   a new project with everything (npm create @narisraz)
 *   quality-gate init                    adopt on an existing project: record today's debt once (lint, dup, reuse,
 *                                        knowledge) and write the catalog; refused where a baseline exists
 *   quality-gate catalog --write         regenerate catalog.md
 *   quality-gate validate <file…> --by <name>   record a human validation of rule files (commit the lock alone)
 *   quality-gate context "<request>"     what already exists on a subject: rules, knowledge, code
 *   quality-gate task start|classify|ask|answer|red|green|status|done   the senior's routine, TDD, enforced (README)
 *   quality-gate map [--write]           the map of the code (docs/architecture.md) and AGENTS.md; fails when stale
  quality-gate decision "<title>"      a numbered decision record (docs/decisions/) to fill in
 *   quality-gate review [--since <date>] [--json] [--write]   what the work delivered (today by default): tasks, rules, decisions, debt
 *   quality-gate skills                  writes the project's Claude Code skills (.claude/skills: the review for the client)
  quality-gate hook session-start|before-edit|after-edit|stop   Claude Code hooks (see README)
 *   quality-gate export [out.json]       rules and knowledge, with their status, for a review screen
 *
 * Configuration: quality.config.json in the project root (see README).
 */
import { loadConfig } from './config.mjs';
import { validate } from './checks/rules.mjs';

const CHECKS = {
  rules: () => import('./checks/rules.mjs'),
  lint: () => import('./checks/lint.mjs'),
  deps: () => import('./checks/deps.mjs'),
  architecture: () => import('./checks/architecture.mjs'),
  dup: () => import('./checks/dup.mjs'),
  reuse: () => import('./checks/reuse.mjs'),
  knowledge: () => import('./checks/knowledge.mjs'),
  catalog: () => import('./checks/catalog.mjs'),
  tests: () => import('./checks/tests.mjs'),
  constants: () => import('./checks/constants.mjs'),
  readable: () => import('./checks/readable.mjs'),
  map: () => import('./map.mjs'),
};

const [command = 'help', ...rest] = process.argv.slice(2);
const flags = { args: rest, shrink: rest.includes('--shrink'), write: rest.includes('--write'), quiet: rest.includes('--quiet') };

async function runChecks(cfg, names, opts) {
  let ok = true;
  for (const name of names) {
    if (!CHECKS[name]) throw new Error(`Unknown check "${name}" in quality.config.json. Known: ${Object.keys(CHECKS).join(', ')}.`);
    const passed = await (await CHECKS[name]()).default(cfg, opts);
    ok &&= passed;
  }
  return ok;
}

async function main() {
  const cfg = loadConfig();
  if (command === 'check') {
    const fast = rest.includes('--fast');
    return runChecks(cfg, fast ? cfg.fast : cfg.checks, { ...flags, quiet: true, fast });
  }
  if (command === 'init') {
    const steps = ['lint', 'architecture', 'dup', 'reuse', 'knowledge', 'constants', 'readable'].filter((c) => cfg.checks.includes(c));
    const ok = await runChecks(cfg, steps, { ...flags, args: [...rest, '--init'] });
    if (cfg.checks.includes('catalog')) await runChecks(cfg, ['catalog'], { ...flags, write: true });
    return ok;
  }
  if (command === 'validate') {
    const i = rest.indexOf('--by');
    validate(cfg, rest.filter((a, k) => a !== '--by' && k !== i + 1), i >= 0 ? rest[i + 1] : undefined);
    return true;
  }
  if (command === 'new') return (await import('./new.mjs')).default(rest);
  if (command === 'decision') return (await import('./docs.mjs')).newDecision(cfg, rest.join(' ').trim());
  if (command === 'skills') return (await import('./skills.mjs')).default(cfg);
  if (command === 'review') return (await import('./review.mjs')).default(cfg, rest);
  if (command === 'task') return (await import('./task.mjs')).default(cfg, rest);
  if (command === 'hook') return (await import('./hooks.mjs')).default(cfg, rest[0]);
  if (command === 'context') return (await import('./context.mjs')).default(cfg, rest.filter((a) => !a.startsWith('--')).join(' '));
  if (command === 'export') return (await import('./checks/export.mjs')).default(cfg, rest[0] ? { out: rest[0] } : {});
  if (CHECKS[command]) return runChecks(cfg, [command], flags);
  console.log((await import('node:fs')).readFileSync(new URL(import.meta.url), 'utf8').split('\n').slice(2, 21).map((l) => l.replace(/^ \* ?/, '')).join('\n'));
  return command === 'help';
}

main().then((ok) => process.exit(ok ? 0 : 1), (e) => { console.error(`✗ ${e.message}`); process.exit(2); });
