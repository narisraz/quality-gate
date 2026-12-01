/**
 * Tests come with the change. A commit that changes core code (config `tests.core`) must also change a test
 * or a rule file (config `tests.pattern`) — the senior habit: write the test first. Pure refactors say so with a
 * commit trailer `No-test-change: <why>`; they pass but are listed, so a human sees every one.
 *
 * Before a commit (`--staged`, used by `check --fast`): the staged files. A pre-commit hook cannot read the message: with a
 * `.githooks/commit-msg` hook running `quality-gate tests --message-file "$1"`, the trailer is read there instead. Otherwise: every commit since the
 * main branch (or since QUALITY_GATE_SINCE, for CI). Without a git checkout (some build hosts) the check is skipped.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const TRAILER = /^No-test-change:\s*(.+)$/im;

export default function tests(cfg, { args = [], fast } = {}) {
  const { core = [], pattern = '(\\.test\\.[cm]?[jt]sx?$)|(/rules/)|(/test/)' } = cfg.tests ?? {};
  if (!core.length) {
    console.log('Tests with changes: skipped (no `tests.core` paths in quality.config.json).');
    return true;
  }
  const isTest = new RegExp(pattern);
  const isCore = (f) => core.some((p) => f === p || f.startsWith(p.endsWith('/') ? p : `${p}/`)) && !isTest.test(f);
  const git = (...a) => execFileSync('git', a, { cwd: cfg.root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  const lines = (s) => s.split('\n').filter(Boolean);

  let changes;
  try {
    const messageFile = args.includes('--message-file') ? args[args.indexOf('--message-file') + 1] : null;
    if (!messageFile && fast && existsSync(join(cfg.root, '.githooks/commit-msg'))) {
      console.log('Tests with changes: checked with the commit message (commit-msg hook).');
      return true;
    }
    if (messageFile || fast || args.includes('--staged')) {
      changes = [{ id: 'staged changes', files: lines(git('diff', '--cached', '--name-only', '--diff-filter=ACMR')), message: messageFile ? readFileSync(resolve(cfg.root, messageFile), 'utf8') : '' }];
    } else {
      // CI on the main branch sets QUALITY_GATE_SINCE to the commit before the push.
      const base = process.env.QUALITY_GATE_SINCE || cfg.mainBranch;
      git('rev-parse', '--verify', '--quiet', base);
      changes = lines(git('rev-list', '--no-merges', `${base}..HEAD`)).map((c) => ({
        id: `commit ${c.slice(0, 7)}`,
        files: lines(git('diff-tree', '--no-commit-id', '--name-only', '--diff-filter=ACMR', '-r', c)),
        message: git('log', '-1', '--format=%B', c),
      }));
    }
  } catch {
    console.log('Tests with changes: skipped (no git history here).');
    return true;
  }

  const problems = [];
  const excused = [];
  for (const ch of changes) {
    const touched = ch.files.filter(isCore);
    if (!touched.length || ch.files.some((f) => isTest.test(f))) continue;
    const why = TRAILER.exec(ch.message)?.[1];
    if (why) excused.push(`${ch.id}: ${why}`);
    else problems.push(`${ch.id} changes ${touched.join(', ')} without changing any test or rule.`);
  }
  if (excused.length) console.log(`Changes without a test, declared as refactors:\n${excused.map((e) => `  ${e}`).join('\n')}`);
  if (problems.length) {
    console.error(`✗ Tests with changes: write or update the test first.\n${problems.map((p) => `  ${p}`).join('\n')}\n  A pure refactor (behaviour unchanged) says so in its commit message: "No-test-change: <why>".`);
    return false;
  }
  console.log(`Tests with changes: ${changes.length} change(s) checked, core code never changed without a test.`);
  return true;
}
