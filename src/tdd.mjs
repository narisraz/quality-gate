/**
 * What the task workflow runs: the project's tests (red, green), the refactor checks, and the coverage of the
 * lines a task added (code that no test runs is code nobody asked for).
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';

/** Checks the refactor must leave clean before a task closes (those enabled in `checks`). */
const REFACTOR_CHECKS = ['lint', 'deps', 'dup', 'reuse', 'knowledge', 'constants', 'map'];

export const git = (cfg, ...args) => spawnSync('git', args, { cwd: cfg.root, encoding: 'utf8' });

/** `{tests}` in a focus command → the task's test files, absolute (each package of a monorepo finds its own), quoted. */
export const focused = (cfg, template, files) => template.replaceAll('{tests}', files.map((f) => `'${join(cfg.root, f).replaceAll("'", "'\\''")}'`).join(' '));
/** A run that passed without running a single test (vitest's « Tests  N passed »): it says nothing. */
const ranNothing = (r, out) => r.status === 0 && !/\b[1-9]\d* passed\b/.test(out);

/**
 * Runs the project's tests; returns { ok, tail }. Given the task's test files and `tests.focus` (a command with
 * `{tests}`), only those run: red and green ask about this task's tests, the whole suite runs at done.
 */
export function runTests(cfg, only = []) {
  if (!cfg.tests?.command) throw new Error('Set tests.command in quality.config.json (the command that runs the tests).');
  if (cfg.tests.ready) {
    // A red that comes from a missing database is not a red: make sure the tests can run first.
    const ready = spawnSync(cfg.tests.ready, { cwd: cfg.root, shell: true, encoding: 'utf8' });
    if (ready.status !== 0) throw new Error(`The tests cannot run here (tests.ready failed), so red or green would mean nothing:\n${`${ready.stdout}${ready.stderr}`.trim().split('\n').slice(-10).join('\n')}`);
  }
  const run = (command) => { const r = spawnSync(command, { cwd: cfg.root, shell: true, encoding: 'utf8' }); return { r, out: `${r.stdout ?? ''}${r.stderr ?? ''}` }; };
  let { r, out } = run(cfg.tests.focus && only.length ? focused(cfg, cfg.tests.focus, only) : cfg.tests.command);
  // A focused run that found none of the task's tests is not a red nor a green: the whole suite decides.
  if (cfg.tests.focus && only.length && ranNothing(r, out)) ({ r, out } = run(cfg.tests.command));
  return { ok: r.status === 0, tail: out.trim().split('\n').slice(-25).join('\n') };
}

/** What the refactor checks still find (lint limits, dependencies, copies, reuse, knowledge, constants). */
export function refactorProblems(cfg) {
  const cli = new URL('./cli.mjs', import.meta.url).pathname;
  return REFACTOR_CHECKS.filter((c) => cfg.checks.includes(c)).flatMap((c) => {
    const r = spawnSync(process.execPath, [cli, c], { cwd: cfg.root, encoding: 'utf8' });
    return r.status === 0 ? [] : [(r.stderr.trim() || r.stdout.trim())];
  });
}

/** Lines of `file` added since the task started (all lines when the file is new). */
export function addedLines(cfg, base, file) {
  const total = () => readFileSync(join(cfg.root, file), 'utf8').replace(/\n$/, '').split('\n').map((_, i) => i + 1);
  if (!base || git(cfg, 'cat-file', '-e', `${base}:${file}`).status !== 0) return existsSync(join(cfg.root, file)) ? total() : [];
  const lines = [];
  for (const m of git(cfg, 'diff', '-U0', base, '--', file).stdout.matchAll(/^@@ -\S+ \+(\d+)(?:,(\d+))? @@/gm)) {
    const start = Number(m[1]);
    for (let i = 0; i < Number(m[2] ?? 1); i++) lines.push(start + i);
  }
  return lines;
}

/** Hit counts per file and line from lcov reports. A relative SF path is read from the project root, the
 *  report's folder or its parent (vitest writes paths relative to the package it ran in). */
function readLcov(cfg, paths) {
  const hits = {};
  for (const path of [paths].flat()) {
    const at = join(cfg.root, path);
    if (!existsSync(at)) continue;
    const bases = [cfg.root, dirname(at), dirname(dirname(at))];
    let file = null;
    for (const line of readFileSync(at, 'utf8').split('\n')) {
      if (line.startsWith('SF:')) {
        const sf = line.slice(3).trim();
        const full = bases.map((b) => resolve(b, sf)).find((f) => existsSync(f)) ?? resolve(cfg.root, sf);
        file = relative(cfg.root, full);
        hits[file] ??= {};
      } else if (line.startsWith('DA:') && file) {
        const [n, h] = line.slice(3).split(',');
        hits[file][Number(n)] = (hits[file][Number(n)] ?? 0) + Number(h);
      }
    }
  }
  return hits;
}

/** Added core lines that no test runs: code nobody asked for. */
export function uncoveredLines(cfg, task, { focus = false } = {}) {
  const cov = cfg.tests?.coverage;
  if (!cov?.command || !cov?.lcov || !task.coreWritten?.length) return [];
  if (focus && !(cov.focus && task.testsWritten?.length)) return [];
  const command = focus ? focused(cfg, cov.focus, task.testsWritten) : cov.command;
  const r = spawnSync(command, { cwd: cfg.root, shell: true, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`The ${focus ? 'focused ' : ''}coverage command failed (a failing test fails it too):\n${`${r.stdout}${r.stderr}`.trim().split('\n').slice(-15).join('\n')}`);
  const hits = readLcov(cfg, cov.lcov);
  const found = [];
  for (const f of task.coreWritten) {
    const lines = addedLines(cfg, task.base, f).filter((n) => hits[f]?.[n] === 0);
    if (lines.length) found.push(`${f}: line${lines.length > 1 ? 's' : ''} ${lines.join(', ')}`);
  }
  return found;
}
