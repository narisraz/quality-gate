/**
 * The senior's routine as a state machine, so a coding agent cannot skip a step. State lives in
 * `.quality/task.json` (git-ignored), one task at a time:
 *
 *   quality-gate task start "<request>"     1. context: what already exists (rules, knowledge, code)
 *   quality-gate task classify <kind> --existing "<what you reuse, or: nothing>" --accept "<how the client checks it>"
 *                                           2. kind: rule-change | new-rule | no-rule, and the acceptance in the
 *                                              client's words (agile: the agent is the dev, whoever launched it is
 *                                              the client; ask them when it is unclear)
 *        (rule-change / new-rule)           3. write or change the rule file(s); a human validates them
 *   (write a test)                          4. TDD: a test of this task first
 *   quality-gate task red                   5. the tests must FAIL (tests.command): only then core code unlocks
 *   (write the minimum code)                6. just enough production code to pass
 *   quality-gate task green                 7. the tests must pass
 *   (refactor: SOLID, reuse, knowledge home) 8. the step that makes the code good, while the tests stay green
 *   quality-gate task done --refactored "<what you changed, or why nothing>"
 *                                           close: refused while tests fail, while an added core line is run by
 *                                           no test (tests.coverage), or while the refactor checks fail
 *
 * A new test written after green needs a new red before more core code: each piece of production code is
 * asked for by a failing test, so the agent does not invent code nobody asked for.
 * `quality-gate hook before-edit` (Claude Code PreToolUse) enforces it: writing source code needs a started
 * task; writing core code (tests.core) also needs the classification, validated rules and a red test.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync, appendFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import context from './context.mjs';
import { fileSha, readLock, ruleFiles } from './checks/rules.mjs';

const KINDS = ['rule-change', 'new-rule', 'no-rule'];
const REFACTOR = 'one reason to change per function and module (split what does two things), depend on abstractions at the edges (no I/O in core logic), small functions with few parameters, import what exists instead of copying, product constants in their knowledge home, names from the domain';
/** Checks the refactor must leave clean before the task closes (those enabled in `checks`). */
const REFACTOR_CHECKS = ['lint', 'deps', 'dup', 'reuse', 'knowledge', 'constants'];
const DEFAULT_TEST = '(\\.test\\.[cm]?[jt]sx?$)|(/rules/)|(/test/)';

const taskFile = (cfg) => join(cfg.root, '.quality', 'task.json');
export const readTask = (cfg) => (existsSync(taskFile(cfg)) ? JSON.parse(readFileSync(taskFile(cfg), 'utf8')) : null);
function saveTask(cfg, task) {
  mkdirSync(join(cfg.root, '.quality'), { recursive: true });
  const ignore = join(cfg.root, '.quality', '.gitignore');
  if (!existsSync(ignore)) writeFileSync(ignore, '*\n');
  writeFileSync(taskFile(cfg), JSON.stringify(task, null, 2) + '\n');
}
const log = (cfg, line) => { mkdirSync(join(cfg.root, '.quality'), { recursive: true }); appendFileSync(join(cfg.root, '.quality', 'tasks.log'), `${new Date().toISOString()} ${line}\n`); };

/** Rule files a human has not validated in their current content. */
export function unvalidatedRules(cfg) {
  const lock = readLock(cfg);
  return ruleFiles(cfg).filter((f) => lock[f]?.sha256 !== fileSha(cfg, f));
}

const inside = (paths, f) => paths.some((p) => f === p || f.startsWith(p.endsWith('/') ? p : `${p}/`));
export const isTestFile = (cfg, f) => new RegExp(cfg.tests?.pattern ?? DEFAULT_TEST).test(f);
export const isCore = (cfg, f) => inside(cfg.tests?.core ?? [], f) && !isTestFile(cfg, f);
export const isSource = (cfg, f) => inside(cfg.sources, f);

/** The step the task is at, and what to do next. */
export function step(cfg, task = readTask(cfg)) {
  if (!task) return { name: 'none', next: 'Start the task: quality-gate task start "<the request in a few words>"' };
  const open = (task.questions ?? []).filter((q) => q.answer == null);
  if (open.length) return { name: 'question', next: `Waiting for the client's answer to: ${open.map((q) => `#${q.n} ${q.question}`).join(' / ')}. Ask the person who launched you (in a live session, ask them now), then: quality-gate task answer <n> "<their answer>".` };
  if (!task.kind) return { name: 'classify', next: 'Classify it: quality-gate task classify <rule-change|new-rule|no-rule> --existing "<what you reuse, or: nothing>" --accept "<how the client will check it is done, in their words>". You are the dev, the person who launched you is the client: if the acceptance is unclear, ask them first.' };
  if (task.kind !== 'no-rule') {
    const waiting = unvalidatedRules(cfg);
    if (!task.rulesWritten) return { name: 'rules', next: 'Write or change the rule file(s) (<package>/rules/*.rule.test.ts or knowledge/), then ask the human to validate them. Code stays locked until then.' };
    if (waiting.length) return { name: 'validation', next: `Waiting for the human to validate: ${waiting.join(', ')}. Show them the rule; do not validate it yourself.` };
  }
  if (!task.testsWritten?.length) return { name: 'test', next: 'TDD: write the test first (a *.test.ts file or a rule), then run quality-gate task red.' };
  if (task.phase === 'test') return { name: 'red', next: 'Prove the test fails: quality-gate task red. Core code stays locked until the test is red.' };
  if (task.phase === 'red') return { name: 'code', next: 'Write the MINIMUM production code that makes the failing test pass, nothing more, then: quality-gate task green.' };
  return { name: 'refactor', next: `Green. Refactor now, the tests staying green: ${REFACTOR}. For more behaviour, write a new failing test first. Close with: quality-gate task done --refactored "<what you changed, or why nothing needed it>"` };
}

/** Records a file written by the agent; returns null when allowed, or the reason it is refused. */
export function beforeWrite(cfg, file) {
  const rel = relative(cfg.root, file);
  if (rel.startsWith('.quality/')) return 'The task state is kept by quality-gate: use `quality-gate task …`, never edit .quality/ by hand.';
  if (rel === cfg.stateRel('rules.lock.json')) return 'Only a human validates rules (quality-gate validate … --by <name>, run by them).';
  if (!isSource(cfg, rel) && !rel.startsWith(`${cfg.knowledge}/`)) return null;
  const task = readTask(cfg);
  if (!task) return `No task started. ${step(cfg, null).next}`;
  if (isTestFile(cfg, rel) || rel.startsWith(`${cfg.knowledge}/`)) {
    const isRule = /\/rules\//.test(rel) || rel.startsWith(`${cfg.knowledge}/`);
    if (isRule && task.kind === 'no-rule') return `The task was classified "no-rule" but ${rel} is a rule: classify it again (quality-gate task classify rule-change|new-rule …).`;
    task.testsWritten = [...new Set([...(task.testsWritten ?? []), rel])];
    if (isRule) task.rulesWritten = true;
    task.phase = 'test';
    saveTask(cfg, task);
    return null;
  }
  if (!isCore(cfg, rel)) return null;
  const s = step(cfg, task);
  if (s.name !== 'code' && s.name !== 'refactor') return `${rel} is core code and the task is at step "${s.name}". ${s.next}`;
  if (!task.coreWritten?.includes(rel)) { task.coreWritten = [...(task.coreWritten ?? []), rel]; saveTask(cfg, task); }
  return null;
}

/** `--name value words --other …` → { name: 'value words', other: '…' } */
function flags(args) {
  const out = {};
  let key = null;
  for (const a of args) {
    if (a.startsWith('--')) { key = a.slice(2); out[key] = ''; } else if (key) out[key] = `${out[key]} ${a}`.trim();
  }
  return out;
}

const git = (cfg, ...args) => spawnSync('git', args, { cwd: cfg.root, encoding: 'utf8' });

/** Runs the project's tests (tests.command); returns { ok, tail }. */
function runTests(cfg) {
  if (!cfg.tests?.command) throw new Error('Set tests.command in quality.config.json (the command that runs the tests).');
  const r = spawnSync(cfg.tests.command, { cwd: cfg.root, shell: true, encoding: 'utf8' });
  const tail = `${r.stdout ?? ''}${r.stderr ?? ''}`.trim().split('\n').slice(-25).join('\n');
  return { ok: r.status === 0, tail };
}

/** What the refactor checks still find (lint limits, dependencies, copies, reuse, knowledge, constants). */
function refactorProblems(cfg) {
  const cli = new URL('./cli.mjs', import.meta.url).pathname;
  return REFACTOR_CHECKS.filter((c) => cfg.checks.includes(c)).flatMap((c) => {
    const r = spawnSync(process.execPath, [cli, c], { cwd: cfg.root, encoding: 'utf8' });
    return r.status === 0 ? [] : [(r.stderr.trim() || r.stdout.trim())];
  });
}

/** Lines of `file` added since the task started (all lines when the file is new). */
function addedLines(cfg, base, file) {
  const total = () => readFileSync(join(cfg.root, file), 'utf8').split('\n').map((_, i) => i + 1);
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
function uncoveredLines(cfg, task) {
  const cov = cfg.tests?.coverage;
  if (!cov?.command || !cov?.lcov || !task.coreWritten?.length) return [];
  const r = spawnSync(cov.command, { cwd: cfg.root, shell: true, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`The coverage command failed:\n${`${r.stdout}${r.stderr}`.trim().split('\n').slice(-15).join('\n')}`);
  const hits = readLcov(cfg, cov.lcov);
  const found = [];
  for (const f of task.coreWritten) {
    const lines = addedLines(cfg, task.base, f).filter((n) => hits[f]?.[n] === 0);
    if (lines.length) found.push(`${f}: line${lines.length > 1 ? 's' : ''} ${lines.join(', ')}`);
  }
  return found;
}

export default async function task(cfg, [sub, ...rest]) {
  const current = readTask(cfg);
  if (sub === 'start') {
    const request = rest.join(' ').trim();
    if (!request) throw new Error('Usage: quality-gate task start "<the request in a few words>"');
    if (current) throw new Error(`A task is already open: "${current.request}". Close it first: quality-gate task done`);
    await context(cfg, request);
    const head = git(cfg, 'rev-parse', 'HEAD');
    saveTask(cfg, { request, startedAt: new Date().toISOString(), base: head.status === 0 ? head.stdout.trim() : null, kind: null, existing: null, testsWritten: [], coreWritten: [], phase: null });
    log(cfg, `start ${JSON.stringify(request)}`);
    console.log(`\nTask started. Next: ${step(cfg).next}`);
    return true;
  }
  if (!current) throw new Error(`No task open. ${step(cfg, null).next}`);
  if (sub === 'classify') {
    const kind = rest[0];
    const { existing = '', accept = '' } = flags(rest.slice(1));
    if (!KINDS.includes(kind)) throw new Error(`Kind must be one of: ${KINDS.join(', ')}`);
    if (!existing) throw new Error('Say what already exists and what you reuse: --existing "<…>" (or --existing "nothing").');
    if (!accept) throw new Error('Say how the client will check it is done, in their words: --accept "<…>". If you do not know, ask the person who launched you before going on.');
    Object.assign(current, { kind, existing, accept });
    saveTask(cfg, current);
    log(cfg, `classify ${kind} existing=${JSON.stringify(existing)} accept=${JSON.stringify(accept)}`);
    console.log(`Classified: ${kind}. Next: ${step(cfg, current).next}`);
    return true;
  }
  if (sub === 'ask') {
    const question = rest.join(' ').trim();
    if (!question) throw new Error('Usage: quality-gate task ask "<question for the client>"');
    const n = (current.questions?.length ?? 0) + 1;
    current.questions = [...(current.questions ?? []), { n, question, askedAt: new Date().toISOString(), answer: null }];
    saveTask(cfg, current);
    log(cfg, `ask #${n} ${JSON.stringify(question)}`);
    console.log(`Question #${n} recorded. Ask the client now; core code waits for: quality-gate task answer ${n} "<their answer>"`);
    return true;
  }
  if (sub === 'answer') {
    const q = (current.questions ?? []).find((x) => x.n === Number(rest[0]));
    const answer = rest.slice(1).join(' ').trim();
    if (!q || !answer) throw new Error('Usage: quality-gate task answer <n> "<the answer, as the client gave it>"');
    Object.assign(q, { answer, answeredAt: new Date().toISOString() });
    saveTask(cfg, current);
    log(cfg, `answer #${q.n} ${JSON.stringify(answer)}`);
    console.log(`Answer recorded. Next: ${step(cfg, current).next}`);
    return true;
  }
  if (sub === 'red') {
    const s = step(cfg, current);
    if (s.name !== 'red') throw new Error(`The task is at step "${s.name}". ${s.next}`);
    const r = runTests(cfg);
    if (r.ok) throw new Error('The tests pass already: the new test asks for nothing new. Either the behaviour exists (reuse it, see task start) or the test does not test the request. Make it fail first.');
    current.phase = 'red';
    saveTask(cfg, current);
    log(cfg, 'red');
    console.log(`${r.tail}\n\nRed, as expected. Next: ${step(cfg, current).next}`);
    return true;
  }
  if (sub === 'green') {
    if (!['red', 'green'].includes(current.phase)) throw new Error(`The task is at step "${step(cfg, current).name}". ${step(cfg, current).next}`);
    const r = runTests(cfg);
    if (!r.ok) throw new Error(`Still red:\n${r.tail}`);
    current.phase = 'green';
    saveTask(cfg, current);
    log(cfg, 'green');
    const files = current.coreWritten?.length ? `\nCode changed in this task: ${current.coreWritten.join(', ')}.` : '';
    console.log(`Green. Refactor now: this is where the code becomes good (SOLID).${files}\n${step(cfg, current).next}`);
    return true;
  }
  if (sub === 'status') {
    const s = step(cfg, current);
    console.log(`Task: ${current.request}\nKind: ${current.kind ?? '—'}  Existing: ${current.existing ?? '—'}\nAcceptance: ${current.accept ?? '—'}\nTests written: ${(current.testsWritten ?? []).join(', ') || 'none'}\nStep: ${s.name}. ${s.next}`);
    return true;
  }
  if (sub === 'done') {
    const { refactored = '' } = flags(rest);
    if (current.coreWritten?.length) {
      if (!refactored) throw new Error(`The refactor is the step that makes the code good: review the code of this task (${current.coreWritten.join(', ')}) for ${REFACTOR}. Then close with --refactored "<what you changed, or why nothing needed it>".`);
      if (current.phase !== 'green') throw new Error(`Core code changed but the task is at step "${step(cfg, current).name}". ${step(cfg, current).next}`);
      const r = runTests(cfg);
      if (!r.ok) throw new Error(`The tests fail since the refactor:\n${r.tail}`);
      const extra = uncoveredLines(cfg, current);
      if (extra.length) throw new Error(`Production code that no test runs (nobody asked for it): remove it, or write the failing test that asks for it first.\n  ${extra.join('\n  ')}`);
      const problems = refactorProblems(cfg);
      if (problems.length) throw new Error(`The refactor is not finished:\n${problems.join('\n')}\nFix it (tests staying green), then close again.`);
    }
    rmSync(taskFile(cfg));
    log(cfg, `done ${JSON.stringify(current.request)} kind=${current.kind} tests=${(current.testsWritten ?? []).length} refactored=${JSON.stringify(refactored)}`);
    console.log([
      `Task closed: ${current.request}`,
      '',
      'Show this to the client (the person who launched you) and ask them to check the acceptance:',
      `  Request:    ${current.request}`,
      `  Acceptance: ${current.accept ?? '—'}`,
      `  Reused:     ${current.existing ?? '—'}`,
      `  Tests:      ${(current.testsWritten ?? []).join(', ') || 'none'}`,
      `  Code:       ${(current.coreWritten ?? []).join(', ') || 'none'}`,
      `  Refactor:   ${refactored || '—'}`,
      ...(current.questions ?? []).map((q) => `  Asked:      ${q.question} → ${q.answer}`),
      'Then deliver it (commit) before the next small task.',
    ].join('\n'));
    return true;
  }
  throw new Error('Usage: quality-gate task start "<request>" | classify <kind> --existing "<…>" | ask "<question>" | answer <n> "<answer>" | red | green | status | done');
}
