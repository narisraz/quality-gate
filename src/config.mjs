/**
 * Project configuration: `quality.config.json` in the project root (the nearest one from the current directory).
 * Everything a project owns stays in the project: its rules, its knowledge entries, its baselines and lock.
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

export const DEFAULTS = {
  /** Shown in the rules export. */
  repo: null,
  /** Top-level source folders, scanned for code and for `<folder>/<package>/rules/*.rule.test.ts`. */
  sources: ['src'],
  /** Where the project keeps the gate's state: rules.lock.json, baselines, known-*.json, catalog.md. */
  state: 'quality',
  /** Knowledge registry folder (`*.knowledge.mjs`). */
  knowledge: 'knowledge',
  /** Packages whose rule tests run with vitest for the export (`quality-gate export`). */
  rulePackages: [],
  /** Branch a validation commit is compared with. */
  mainBranch: 'origin/main',
  /** `lint` check: eslint (the project's ESLint config) or oxlint (its .oxlintrc.json), same baseline either way. */
  lint: { engine: 'eslint' },
  reuse: { minShapeSize: 25, sameNameAllowed: [] },
  catalog: { home: 'a shared package' },
  /** dependency-cruiser: config file and the paths it cruises (check skipped when the file is missing). */
  deps: { config: '.dependency-cruiser.cjs', paths: null },
  /** `tests` check: core paths whose changes need a test change; what counts as a test. The task workflow
   *  also uses `command` (runs the tests, for task red/green/done) and `coverage: { command, lcov }` (lcov: one report path or several), and `ready`, a command that
   *  makes sure the tests can run (a local database…) so a red is a real red
   *  (writes an lcov report, so task done refuses added core lines that no test runs). */
  tests: { core: [], pattern: '(\\.test\\.[cm]?[jt]sx?$)|(/rules/)|(/test/)' },
  /** `constants` check: folders where product knowledge lives (default: every source folder). */
  constants: { paths: null },
  /** `readable` check: a test is at most `maxLines` lines long and named by `minWords` words or more. */
  readable: { maxLines: 15, minWords: 3 },
  /** `loops` check: the folders it reads (default: every source folder) and what a database call looks like,
   *  a regular expression on the called expression (`this.pool.query`). */
  loops: { paths: null, db: '(^|\\.)(query|execute|sql|raw)$|(^|\\.)(prisma|db|pool|knex|tx|trx|client|supabase|repo|repository|\\w+Repository|\\w+Repo)\\.' },
  size: { maxModules: 3, maxFiles: 15 },
  /** Documentation written as the work goes: the journal of each task, decisions, the map of the code. */
  docs: { dir: 'docs', lang: 'en', journal: true },
  /** `map` check: modules are folders cut to this many path segments. */
  map: { depth: 3 },
  /** Checks run by `quality-gate check`, in this order (`tests`, `constants`, `readable`, `loops` and `map` are opt-in). */
  checks: ['rules', 'lint', 'deps', 'dup', 'reuse', 'knowledge', 'catalog'],
  /** Checks run by `quality-gate check --fast` (pre-commit). */
  fast: ['rules', 'lint', 'reuse', 'knowledge', 'catalog'],
};

/** The nearest folder from `from` up that holds a quality.config.json, or null. */
export function projectRoot(from) {
  for (let dir = resolve(from); ; dir = dirname(dir)) {
    if (existsSync(join(dir, 'quality.config.json'))) return dir;
    if (dirname(dir) === dir) return null;
  }
}
const findRoot = (from) => projectRoot(from) ?? resolve(from);

export function loadConfig(cwd = process.cwd()) {
  const root = findRoot(cwd);
  const file = join(root, 'quality.config.json');
  const own = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
  const cfg = { ...DEFAULTS, ...own, lint: { ...DEFAULTS.lint, ...own.lint }, reuse: { ...DEFAULTS.reuse, ...own.reuse }, catalog: { ...DEFAULTS.catalog, ...own.catalog }, deps: { ...DEFAULTS.deps, ...own.deps }, tests: { ...DEFAULTS.tests, ...own.tests }, constants: { ...DEFAULTS.constants, ...own.constants }, readable: { ...DEFAULTS.readable, ...own.readable }, loops: { ...DEFAULTS.loops, ...own.loops }, size: { ...DEFAULTS.size, ...own.size }, docs: { ...DEFAULTS.docs, ...own.docs }, map: { ...DEFAULTS.map, ...own.map } };
  return { ...cfg, root, statePath: (name) => join(root, cfg.state, name), stateRel: (name) => join(cfg.state, name) };
}
