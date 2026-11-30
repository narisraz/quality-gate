#!/usr/bin/env node
/**
 * quality-gate: one command a project runs before every commit and before every deploy.
 *
 *   quality-gate check [--fast]          run the configured checks (all of them, or the fast set); exit 1 on failure
 *   quality-gate <check> [--shrink|--init]   one check: rules, lint, deps, dup, reuse, knowledge, catalog
 *   quality-gate catalog --write         regenerate catalog.md
 *   quality-gate validate <file…> --by <name>   record a human validation of rule files (commit the lock alone)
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
  dup: () => import('./checks/dup.mjs'),
  reuse: () => import('./checks/reuse.mjs'),
  knowledge: () => import('./checks/knowledge.mjs'),
  catalog: () => import('./checks/catalog.mjs'),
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
    return runChecks(cfg, fast ? cfg.fast : cfg.checks, { ...flags, quiet: true });
  }
  if (command === 'validate') {
    const i = rest.indexOf('--by');
    validate(cfg, rest.filter((a, k) => a !== '--by' && k !== i + 1), i >= 0 ? rest[i + 1] : undefined);
    return true;
  }
  if (command === 'export') return (await import('./checks/export.mjs')).default(cfg, rest[0] ? { out: rest[0] } : {});
  if (CHECKS[command]) return runChecks(cfg, [command], flags);
  console.log((await import('node:fs')).readFileSync(new URL(import.meta.url), 'utf8').split('\n').slice(2, 13).map((l) => l.replace(/^ \* ?/, '')).join('\n'));
  return command === 'help';
}

main().then((ok) => process.exit(ok ? 0 : 1), (e) => { console.error(`✗ ${e.message}`); process.exit(2); });
