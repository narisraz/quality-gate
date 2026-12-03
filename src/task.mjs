/**
 * The senior's routine as a state machine, so a coding agent cannot skip a step. State lives in
 * `.quality/task.json` (git-ignored), one task at a time:
 *
 *   quality-gate task start "<request>"     1. context: what already exists (rules, knowledge, code)
 *   quality-gate task classify <kind> --existing "<what you reuse, or: nothing>" --accept "<how the client checks it>" --example "<situation → result>"
 *                                           2. kind: rule-change | new-rule | no-rule, and the acceptance in the
 *                                              client's words (agile: the agent is the dev, whoever launched it is
 *                                              the client; ask them when it is unclear)
 *        (rule-change / new-rule)           3. write or change the rule file(s); a human validates them
 *   (write a test)                          4. TDD: a test of this task first
 *   quality-gate task red                   5. the tests must FAIL (tests.command): only then core code unlocks
 *   (write the minimum code)                6. just enough production code to pass
 *   quality-gate task green                 7. the tests must pass
 *   (refactor: SOLID, reuse, knowledge home) 8. the step that makes the code good, while the tests stay green
 *   quality-gate task done --refactored "<what you changed, or why nothing>" [--why-not-split "<why one task>"]
 *                                           close: refused while tests fail, while an added core line is run by
 *                                           no test (tests.coverage), or while the refactor checks fail
 *
 *   quality-gate task plan --story "<title>" --accept "<…>" [--touches "<modules>"] --story …
 *                                           before classify, for a vague request or one over several features: the client
 *                                           validates the split into small stories; then each story is a task of its own:
 *   quality-gate task start --next          starts the next story of the validated split (its acceptance already validated)
 *   quality-gate task guard --file <core file> --find "<text>" --plant "<bug>"
 *                                           instead of red, for a test that guards code which already works: the bug is
 *                                           planted, the tests must fail, the file is put back (repeat for each guard)
 *   quality-gate task cancel "<why>"        the client dropped the request: closes it with no code (its questions and the
 *                                           reason go in the journal)
 *   quality-gate task reply <n> "<answer>"  answers the client's remark #n on lines of the code (live view); the hooks
 *                                           hand each new remark to the agent and keep it from stopping, and done
 *                                           waits, until every remark has its reply
 *
 * A new test written after green needs a new red before more core code: each piece of production code is
 * asked for by a failing test, so the agent does not invent code nobody asked for.
 * `quality-gate hook before-edit` (Claude Code PreToolUse) enforces it: writing source code needs a started
 * task; writing core code (tests.core) also needs the classification, validated rules and a red test.
 */
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync, appendFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { git, refactorProblems, runTests, uncoveredLines } from './tdd.mjs';
import { earlyProblems } from './early.mjs';
import { decisionFiles, structureChanges, writeJournal } from './docs.mjs';
import map, { moduleGraph, moduleOf } from './map.mjs';
import { changedFiles, emit, fetchAnswers, fetchRemarks, fileDiff, FULL, liveOf } from './live.mjs';
import context from './context.mjs';
import { nextStory, parseStories, PLAN_QUESTION, planOutcome, readPlan, savePlan, storyDelivered, YES } from './plan.mjs';
import { fileSha, readLock, ruleFiles } from './checks/rules.mjs';
import { architectureOf, glossariesFor, placeOf } from './architecture.mjs';
import { runQuiet } from './checks/index.mjs';
import { hooksOff, rememberTask, sessionOf } from './harness.mjs';
import { writeAtomic } from './atomic.mjs';

const KINDS = ['rule-change', 'new-rule', 'no-rule'];
const REFACTOR = 'one reason to change per function and module (split what does two things), depend on abstractions at the edges (no I/O in core logic), small functions with few parameters, import what exists instead of copying, product constants in their knowledge home, names from the domain; and the tests readable by a human: one behaviour per test named by a sentence, short, setup in helpers named with the words of the business, expected values explained';
const DEFAULT_TEST = '(\\.test\\.[cm]?[jt]sx?$)|(/rules/)|(/test/)';

const taskFile = (cfg) => join(cfg.root, '.quality', 'task.json');
export const readTask = (cfg) => (existsSync(taskFile(cfg)) ? JSON.parse(readFileSync(taskFile(cfg), 'utf8')) : null);
function saveTask(cfg, task) {
  mkdirSync(join(cfg.root, '.quality'), { recursive: true });
  const ignore = join(cfg.root, '.quality', '.gitignore');
  if (!existsSync(ignore)) writeFileSync(ignore, '*\n');
  writeAtomic(taskFile(cfg), JSON.stringify(task, null, 2) + '\n');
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

/** The fast structural checks run after each write (reuse, knowledge home, constants): the failures' messages. */
/** The structural checks run after each write (`hook`, by default reuse, knowledge, constants, readable), in this process. */
export function writeChecks(cfg) {
  return runQuiet(cfg, (cfg.hook ?? ['reuse', 'knowledge', 'constants', 'readable']).filter((x) => cfg.checks.includes(x)));
}

const contentSha = (cfg, f) => (existsSync(join(cfg.root, f)) ? createHash('sha256').update(readFileSync(join(cfg.root, f))).digest('hex') : 'deleted');

/**
 * What the hooks saw, appended one line per write (`<task> <file> <sha>`): hooks of parallel edits run at the same
 * time, and a read-modify-write of task.json would lose some of them.
 */
const seenLog = (cfg) => join(cfg.root, '.quality', 'seen.log');
function recordSeen(cfg, task, rel, sha) {
  mkdirSync(join(cfg.root, '.quality'), { recursive: true });
  appendFileSync(seenLog(cfg), `${taskIdOf(task)} ${sha} ${rel}\n`);
}
const taskIdOf = (task) => task.id ?? task.startedAt;
/** The task's record of what was seen, with every write the log holds for it. */
function seenShas(cfg, task) {
  const shas = { ...(task.shas ?? {}) };
  const id = taskIdOf(task);
  const lines = existsSync(seenLog(cfg)) ? readFileSync(seenLog(cfg), 'utf8').split('\n') : [];
  for (const line of lines) {
    const [t, sha, ...file] = line.split(' ');
    if (t === id && file.length) shas[file.join(' ')] = sha;
  }
  return shas;
}

/** Sends one written file to the live view and remembers its content, so it is not sent twice. */
export async function sendWrite(cfg, task, rel) {
  const sha = contentSha(cfg, rel);
  recordSeen(cfg, task, rel, sha);
  task.shas = { ...seenShas(cfg, task), [rel]: sha };
  saveTask(cfg, task);
  await emit(cfg, task, { type: 'write', file: rel, step: step(cfg, task).name, diff: fileDiff(cfg, task.base, rel), full: fileDiff(cfg, task.base, rel, FULL), files: taskFiles(cfg, task), data: { test: isTestFile(cfg, rel) } });
}

/**
 * Files the task changed outside the editor (a shell command, a script): the edit hooks never saw them. Each goes through
 * the same gate as an edit (core code before a red test is refused), reaches the live view, and the write checks run.
 * Returns the refused writes (they stop the command) and the check failures (to fix in the refactor, as after an edit).
 */
export async function catchUp(cfg, task, { byHook = false } = {}) {
  // A task started before this check has no record of what was seen: take the folder as it is now as seen.
  if (!task.shas) { task.shas = Object.fromEntries(changedFiles(cfg, task.base).map((f) => [f.file, contentSha(cfg, f.file)])); saveTask(cfg, task); return { refusals: [], checks: [] }; }
  task.shas = seenShas(cfg, task);
  const changed = taskFiles(cfg, task).map((f) => f.file).filter((f) => !f.startsWith('.quality/'));
  // Code the task already wrote but whose content was never recorded (a task from before this check): taken as seen.
  for (const f of changed) if (!(f in task.shas) && task.coreWritten?.includes(f)) task.shas[f] = contentSha(cfg, f);
  const unseen = changed.filter((f) => contentSha(cfg, f) !== task.shas[f]);
  const refusals = [];
  for (const f of unseen) {
    const refused = isSource(cfg, f) ? beforeWrite(cfg, join(cfg.root, f)) : null;
    Object.assign(task, readTask(cfg) ?? task);
    if (refused) { refusals.push(`${f} changed outside the editor, so no hook checked it: ${refused}`); await emit(cfg, task, { type: 'refused', file: f, text: refused }); continue; }
    // Seen only now, by a step of the task: no hook checked it when it was written (shown at done and in the journal).
    if (!byHook && !(task.unhooked ?? []).includes(f)) task.unhooked = [...(task.unhooked ?? []), f];
    await sendWrite(cfg, task, f);
  }
  const checks = unseen.some((f) => isSource(cfg, f)) ? await writeChecks(cfg) : [];
  return { refusals, checks };
}
/**
 * A file as another session pushed it: unchanged since HEAD, and the last commit that changed it since the task began
 * is on a remote branch (a pull or a merge brought it). A commit made here and not pushed is still the task's own write.
 */
/** The files this task changed since it began: what a pull or a merge brought from other sessions left out. */
function taskFiles(cfg, task) {
  return changedFiles(cfg, task.base).filter((f) => !pulled(cfg, task.base, f.file));
}
/** The commits a pull or a merge brought since the task began: where HEAD meets each remote branch, past the base. */
function pulledTips(cfg, base) {
  const refs = git(cfg, 'for-each-ref', '--format=%(refname)', 'refs/remotes').stdout.split('\n').filter(Boolean);
  const tips = refs.map((r) => git(cfg, 'merge-base', 'HEAD', r).stdout.trim()).filter(Boolean);
  return [...new Set(tips)].filter((c) => c !== base && git(cfg, 'merge-base', '--is-ancestor', base, c).status === 0);
}
function pulled(cfg, base, file) {
  if (git(cfg, 'diff', '--quiet', 'HEAD', '--', file).status !== 0) return false;
  const last = git(cfg, 'log', '-1', '--format=%H', `${base}..HEAD`, '--', file).stdout.trim();
  return !!last && git(cfg, 'branch', '-r', '--contains', last).stdout.trim() !== '';
}
/**
 * After a shell command (`hook after-shell`): what it wrote goes through the same gate as an edit. During a task,
 * through catchUp (core code before a red is refused). Without a task, the source files changed since the last commit
 * are checked when they differ from what the last shell command left, or while the last check still failed.
 */
export async function afterShell(cfg) {
  const task = readTask(cfg);
  if (task) return { ...(await catchUp(cfg, task, { byHook: true })), files: [] };
  const sources = changedFiles(cfg, 'HEAD').map((f) => f.file).filter((f) => isSource(cfg, f));
  const key = sources.map((f) => `${f}:${contentSha(cfg, f)}`).join('|');
  const file = join(cfg.root, '.quality', 'shell.json');
  const last = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { key: '', failed: false };
  if (key === last.key && !last.failed) return { refusals: [], checks: [], files: [] };
  const checks = sources.length || last.failed ? await writeChecks(cfg) : [];
  mkdirSync(join(cfg.root, '.quality'), { recursive: true });
  if (!existsSync(join(cfg.root, '.quality', '.gitignore'))) writeFileSync(join(cfg.root, '.quality', '.gitignore'), '*\n');
  writeAtomic(file, JSON.stringify({ key, failed: checks.length > 0 }));
  return { refusals: [], checks, files: sources };
}

/** The production code a task changed (tests left out) and the modules it falls in: a task too big to check at a glance should have been split. */
export function taskSize(cfg, task) {
  const files = taskFiles(cfg, task).map((f) => f.file).filter((f) => isSource(cfg, f) && !isTestFile(cfg, f));
  return { files, modules: [...new Set(files.map((f) => moduleOf(cfg, f)))].sort() };
}
function tooBig(cfg, { files, modules }) {
  return modules.length > cfg.size.maxModules || files.length > cfg.size.maxFiles;
}
const sizeLine = ({ files, modules }) => `${modules.length} modules, ${files.length} files`;

/** Test cases per test file of the task (`it(`, `test(`, `.each`): a new one asks for behaviour, a reworded one does not. */
const CASE = /\b(?:it|test)(?:\.(?:each|only|concurrent)\b[^(]*\([^)]*\))?\s*\(/g;
function testCases(cfg, files) {
  return Object.fromEntries((files ?? []).map((f) => [f, existsSync(join(cfg.root, f)) ? (readFileSync(join(cfg.root, f), 'utf8').match(CASE) ?? []).length : 0]));
}
/** The test files with more cases than at the last proof (red, green or guard). */
function newCases(cfg, task) {
  // A task started before cases were counted has nothing to compare with.
  if (!task.cases) return [];
  const before = task.cases;
  return Object.entries(testCases(cfg, task.testsWritten)).filter(([f, n]) => n > (before[f] ?? 0)).map(([f]) => f);
}

/** Stops on a refused write; tells the check failures, which the refactor must fix. */
function stopOn({ refusals, checks }) {
  if (refusals.length) throw new Error(`${refusals.join('\n')}\nUndo it (git checkout -- <file>), then write it again once the step allows it.`);
  if (checks.length) console.log(`Written outside the editor, checked now:\n${checks.join('\n')}\nFix it in the refactor.\n`);
}

/** The client's own words, in the language of the docs: the questions the gate asks them itself. */
const ASK = {
  en: { accept: (a) => `Is this how you will check it is done? "${a}" Answer "yes", or correct it.`, example: (e) => `Here is the example that becomes the first test: "${e}" Answer "yes", or correct it.` },
  fr: { accept: (a) => `C'est bien comme ça que tu vérifieras que c'est fini ? « ${a} » Réponds « oui », ou corrige-le.`, example: (e) => `Voici l'exemple qui deviendra le premier test : « ${e} » Réponds « oui », ou corrige-le.` },
};
const lastOf = (task, kind) => (task.questions ?? []).filter((q) => q.kind === kind).at(-1);
/** The first test of the task: the agent's example once the client validated it (in the split for a story), or the client's correction (null until they answer). */
export function exampleOf(task) {
  const q = lastOf(task, 'example');
  if (!q) return task.story?.example ?? null;
  if (q.answer == null) return null;
  return q.proposal && YES.test(q.answer) ? q.proposal : q.answer;
}
/** The criterion the client corrected, or null when they confirmed it (or the task predates the confirmation). */
function correctedAcceptance(task) {
  const q = lastOf(task, 'accept');
  return q && q.answer != null && !YES.test(q.answer) ? q.answer : null;
}
function addQuestion(cfg, task, kind, question, extra = {}) {
  const n = (task.questions?.length ?? 0) + 1;
  task.questions = [...(task.questions ?? []), { n, kind, question, ...extra, askedAt: new Date().toISOString(), answer: null }];
  return n;
}

/** The step the task is at, and what to do next. */
export function step(cfg, task = readTask(cfg)) {
  if (!task) return { name: 'none', next: 'Start the task: quality-gate task start "<the request in a few words>"' };
  const open = (task.questions ?? []).filter((q) => q.answer == null);
  if (open.length) {
    const how = liveOf(cfg) ? 'They answer on their live view; start it in the background (it ends when they answer, which brings you back): npx quality-gate task wait 120' : 'Ask the person who launched you now, then: quality-gate task answer <n> "<their answer>"';
    return { name: 'question', next: `Waiting for the client's answer to: ${open.map((q) => `#${q.n} ${q.question}`).join(' / ')}. ${how}.` };
  }
  const split = planOutcome(task);
  if (split?.redo) return { name: 'plan', next: `The client asked for another split: "${split.redo}". Propose it again: quality-gate task plan --story "<title>" --accept "<how they check it>" --example "<situation → result>" --story …` };
  if (split?.stories) return { name: 'split', next: 'The client validated the split. Start its first story: quality-gate task start --next' };
  if (!task.kind) return { name: 'classify', next: 'Classify it: quality-gate task classify <rule-change|new-rule|no-rule> --existing "<what you reuse, or: nothing>" --accept "<how the client will check it is done, in their words>" --example "<one situation and the result wanted: the first test>". You are the dev, the person who launched you is the client: if the acceptance is unclear, ask them first. A vague request, or one over several features, is split first, each story with its example so the client validates them all at once: quality-gate task plan --story "<title>" --accept "<…>" --example "<situation → result>" --story …' };
  const corrected = correctedAcceptance(task);
  if (corrected) return { name: 'acceptance', next: `The client corrected the acceptance: "${corrected}". Classify again with their words: quality-gate task classify ${task.kind} --existing "${task.existing}" --accept "<their criterion>".` };
  if (task.kind !== 'no-rule') {
    const waiting = unvalidatedRules(cfg);
    if (!task.rulesWritten) return { name: 'rules', next: 'Write or change the rule file(s) (<package>/rules/*.rule.test.ts or knowledge/), then ask the human to validate them. Code stays locked until then.' };
    if (waiting.length) return { name: 'validation', next: `Waiting for the human to validate: ${waiting.join(', ')}. Show them the rule; do not validate it yourself.` };
  }
  if (!task.testsWritten?.length) return { name: 'test', next: `TDD: write the test first (a *.test.ts file or a rule), then run quality-gate task red.${exampleOf(task) ? ` The first test is the client's example: "${exampleOf(task)}".` : ''}` };
  if (task.phase === 'test') return { name: 'red', next: `Prove the test fails: quality-gate task red. Core code stays locked until the test is red.${task.wasGreen || task.coreWritten?.length ? ' If you only refactored the tests (no new behaviour), check they still pass: quality-gate task green.' : ''}` };
  if (task.phase === 'red') return { name: 'code', next: 'Write the MINIMUM production code that makes the failing test pass, nothing more, then: quality-gate task green.' };
  return { name: 'refactor', next: `Green. Refactor now, the tests staying green: ${REFACTOR}. For more behaviour, write a new failing test first. Close with: quality-gate task done --refactored "<what you changed, or why nothing needed it>"` };
}

/** Records a file written by the agent; returns null when allowed, or the reason it is refused. */
export function beforeWrite(cfg, file) {
  const rel = relative(cfg.root, file);
  if (rel.startsWith('.quality/')) return 'The task state is kept by quality-gate: use `quality-gate task …`, never edit .quality/ by hand.';
  if (rel === cfg.stateRel('rules.lock.json')) return 'Only a human validates rules (quality-gate validate … --by <name>, run by them).';
  if (!isSource(cfg, rel) && !rel.startsWith(`${cfg.knowledge}/`)) return null;
  const arch = architectureOf(cfg);
  const placed = arch && /\.tsx?$/.test(rel) && !isTestFile(cfg, rel) && !existsSync(file) ? placeOf(arch, rel) : null;
  if (placed?.problem) return `a new file sits in a known context and layer (rule 9). ${placed.problem}`;
  const task = readTask(cfg);
  if (!task) return `No task started. ${step(cfg, null).next}`;
  if (arch && /\/glossary\.md$/.test(rel)) {
    if (task.kind === 'no-rule') return `The task was classified "no-rule" but ${rel} is a glossary, validated like a rule: classify it again (quality-gate task classify rule-change|new-rule …).`;
    task.rulesWritten = true;
    saveTask(cfg, task);
    return null;
  }
  if (isTestFile(cfg, rel) || rel.startsWith(`${cfg.knowledge}/`)) {
    const before = step(cfg, task);
    if (['question', 'acceptance', 'plan', 'split'].includes(before.name)) return `${rel} is a test and the task is at step "${before.name}": the client confirms what is asked before any test. ${before.next}`;
    const isRule = /\/rules\//.test(rel) || rel.startsWith(`${cfg.knowledge}/`);
    if (isRule && task.kind === 'no-rule') return `The task was classified "no-rule" but ${rel} is a rule: classify it again (quality-gate task classify rule-change|new-rule …).`;
    task.testsWritten = [...new Set([...(task.testsWritten ?? []), rel])];
    if (isRule) task.rulesWritten = true;
    // A knowledge entry is not a test: declaring a home for a constant asks for no new code.
    if (!rel.startsWith(`${cfg.knowledge}/`)) task.phase = 'test';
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

/** With live on, the client's answers come from the live view: records the new ones; returns how many arrived. */
const waitFile = (cfg) => join(cfg.root, '.quality', 'wait.json');
/** A `task wait` still runs: it ends when the client answers on the live view, which brings the agent back. */
export function waiting(cfg) {
  if (!existsSync(waitFile(cfg))) return false;
  try { process.kill(JSON.parse(readFileSync(waitFile(cfg), 'utf8')).pid, 0); return true; } catch { return false; }
}
/** The questions the client has not answered yet. */
export const openQuestions = (task) => (task?.questions ?? []).filter((q) => q.answer == null);
export async function syncAnswers(cfg, task = readTask(cfg)) {
  const open = (task?.questions ?? []).filter((q) => q.answer == null);
  if (!open.length) return 0;
  const answers = await fetchAnswers(cfg, task);
  let got = 0;
  for (const a of answers ?? []) {
    const q = open.find((x) => x.n === a.n);
    if (q) { Object.assign(q, { answer: a.answer, answeredAt: a.at, by: a.by }); got++; log(cfg, `answer #${q.n} by ${a.by} ${JSON.stringify(a.answer)}`); }
  }
  if (got) saveTask(cfg, task);
  return got;
}

/** The client's remarks on the code, from the live view: records the new ones and returns them (told: false). */
export async function syncRemarks(cfg, task = readTask(cfg)) {
  if (!task) return [];
  const remarks = await fetchRemarks(cfg, task);
  if (!remarks) return [];
  const known = new Map((task.remarks ?? []).map((r) => [r.n, r]));
  const fresh = [];
  for (const r of remarks) {
    if (known.has(r.n)) continue;
    const rec = { n: r.n, file: r.file, from: r.from, to: r.to, text: r.text, by: r.by, at: r.at, reply: r.reply ?? null };
    known.set(r.n, rec);
    fresh.push(rec);
    log(cfg, `remark #${r.n} ${r.file}:${r.from}-${r.to} ${JSON.stringify(r.text)}`);
  }
  if (fresh.length) { task.remarks = [...known.values()].sort((a, b) => a.n - b.n); saveTask(cfg, task); }
  return fresh;
}
export const guardLine = (g) => `${g.file}: "${g.find}" → "${g.plant}"`;
export const openRemarks = (task) => (task?.remarks ?? []).filter((r) => r.reply == null);
export const remarkLine = (r) => `#${r.n} ${r.file}:${r.from === r.to ? r.from : `${r.from}-${r.to}`}: ${r.text}`;

const WAIT_STEP_MS = 5000;

/** The generated documents (map of the code, AGENTS.md, catalog of helpers) follow the code of the task. */
async function refreshGenerated(cfg) {
  if (cfg.checks.includes('map')) await map(cfg, { write: true, quiet: true });
  if (cfg.checks.includes('catalog')) (await import('./checks/catalog.mjs')).default(cfg, { write: true, quiet: true });
}

/**
 * A test of code that already works cannot be red. It is proven instead by a planted bug: `find` (exactly once in a
 * core file) is replaced by `plant`, the tests must fail, and the file is put back byte for byte whatever happens.
 * A planted bug the tests do not see means the test guards nothing: refused.
 */
async function guard(cfg, current, { file = '', find = '', plant = '' }) {
  const s = step(cfg, current);
  if (s.name !== 'red' && s.name !== 'refactor') throw new Error(`The task is at step "${s.name}". ${s.next}`);
  if (!file || !find || !plant) throw new Error('Usage: quality-gate task guard --file <core file> --find "<exact text>" --plant "<the bug>"');
  if (!isCore(cfg, file)) throw new Error(`${file} is not core code (tests.core): plant the bug in the code the test guards.`);
  const path = join(cfg.root, file);
  const original = existsSync(path) ? readFileSync(path, 'utf8') : '';
  const found = original.split(find).length - 1;
  if (found !== 1) throw new Error(`"${find}" found ${found} times in ${file}: give a text found exactly once.`);
  stopOn(await catchUp(cfg, current));
  if (!runTests(cfg).ok) throw new Error('The tests fail already, before any planted bug: make them pass first (or, for new behaviour, this is a red: quality-gate task red).');
  let r;
  try {
    writeFileSync(path, original.replace(find, () => plant));
    r = runTests(cfg);
  } finally {
    writeFileSync(path, original);
  }
  if (r.ok) throw new Error(`With "${find}" → "${plant}" in ${file}, the tests still pass: they do not guard this code. Strengthen them, then plant the bug again.`);
  current.guards = [...(current.guards ?? []), { file, find, plant }];
  Object.assign(current, { phase: 'green', wasGreen: true, cases: testCases(cfg, current.testsWritten) });
  saveTask(cfg, current);
  log(cfg, `guard ${file} ${JSON.stringify(find)} -> ${JSON.stringify(plant)}`);
  await emit(cfg, current, { type: 'guard', step: 'refactor', file, text: `${find} → ${plant}`, data: { find, plant } });
  console.log(`${r.tail.split('\n').slice(-6).join('\n')}\n\nThe tests caught the planted bug; ${file} is back as it was. Plant another bug, or close: quality-gate task done`);
  return true;
}

/** `task start --next`: closes a request whose split the client validated (journal kept), then gives its next story. */
async function splitInto(cfg, current) {
  let plan = readPlan(cfg);
  if (current) {
    const split = planOutcome(current);
    if (!split?.stories) throw new Error(split?.redo ? step(cfg, current).next : `The open task "${current.request}" has no validated split. ${step(cfg, current).next}`);
    plan = { request: current.request, from: current.id, stories: split.stories.map((s) => ({ ...s })) };
    savePlan(cfg, plan);
    current.split = plan.stories;
    const journal = cfg.docs.journal ? writeJournal(cfg, current, null, []) : null;
    rmSync(taskFile(cfg));
    await emit(cfg, current, { type: 'done', text: `${plan.stories.length} stories`, data: { journal, split: plan.stories } });
    log(cfg, `split ${JSON.stringify(current.request)} into ${plan.stories.length}`);
  }
  const story = nextStory(plan);
  if (!story) throw new Error('No validated split waits for its next story. Start a request: quality-gate task start "<…>"');
  return story;
}

/** The request of `task start`: its words, never the flags written after them. */
function requestOf(args) {
  const flag = args.findIndex((a) => a.startsWith('--'));
  return (flag < 0 ? args : args.slice(0, flag)).join(' ').trim();
}

/** The steps that move the task on: each needs the hooks running, or a write could skip them unseen. */
const GATED = ['start', 'classify', 'plan', 'guard', 'red', 'green', 'done'];

export default async function task(cfg, [sub, ...rest]) {
  const current = readTask(cfg);
  const off = GATED.includes(sub) ? hooksOff(cfg) : null;
  if (off) {
    // Shown to the client: on the open task, or, for a start refused, under the request (one line per session).
    const shown = current ?? { id: `hooks-off-${sessionOf()}`, ...(sub === 'start' ? { request: requestOf(rest) } : {}) };
    await emit(cfg, shown, { type: 'hooks-off', text: off });
    throw new Error(off);
  }
  let story = null;
  if (sub === 'start' && rest[0] === '--next') {
    story = await splitInto(cfg, current);
    console.log(`Story ${story.n}/${story.of}: ${story.title} (from "${story.parent}")`);
  }
  if (sub === 'start') {
    const request = story ? story.title : requestOf(rest);
    if (!request) throw new Error('Usage: quality-gate task start "<the request in a few words>"');
    if (current && !story) throw new Error(`A task is already open in this folder: "${current.request}". Close it first (quality-gate task done), or, for a session working in parallel, use its own git worktree: git worktree add ../<name> -b <branch>`);
    await context(cfg, request);
    const arch = architectureOf(cfg);
    for (const g of arch ? glossariesFor(cfg, arch, request) : []) console.log(`\nContext ${g.context}: use its words (${g.file}).\n${g.text}`);
    const head = git(cfg, 'rev-parse', 'HEAD');
    const startedAt = new Date().toISOString();
    const base = head.status === 0 ? head.stdout.trim() : null;
    // Changes already in the folder before the task are not the task's: only later ones are checked.
    const shas = Object.fromEntries(changedFiles(cfg, base).map((f) => [f.file, contentSha(cfg, f.file)]));
    saveTask(cfg, { request, id: `${startedAt}-${randomBytes(3).toString('hex')}`, startedAt, base, shas, kind: null, existing: null, testsWritten: [], coreWritten: [], phase: null, modules: moduleGraph(cfg).modules.map(([m]) => m), decisions: decisionFiles(cfg), ...(story ? { story: { n: story.n, of: story.of, parent: story.parent, accept: story.accept, ...(story.example ? { example: story.example } : {}) }, accept: story.accept } : {}) });
    rememberTask(cfg);
    log(cfg, `start ${JSON.stringify(request)}`);
    await emit(cfg, readTask(cfg), { type: 'start', step: 'classify', ...(story ? { data: { story: readTask(cfg).story } } : {}) });
    console.log(`\nTask started. Next: ${step(cfg).next}`);
    return true;
  }
  if (!current) throw new Error(`No task open. ${step(cfg, null).next}`);
  if (sub === 'classify') {
    const kind = rest[0];
    const { existing = '', accept = current.story?.accept ?? '', example = current.story?.example ?? '' } = flags(rest.slice(1));
    if (!KINDS.includes(kind)) throw new Error(`Kind must be one of: ${KINDS.join(', ')}`);
    if (!existing) throw new Error('Say what already exists and what you reuse: --existing "<…>" (or --existing "nothing").');
    if (!accept) throw new Error('Say how the client will check it is done, in their words: --accept "<…>". If you do not know, ask the person who launched you before going on.');
    // The agent proposes the first example; the client only validates or corrects it.
    if (!example && !lastOf(current, 'example')) throw new Error('Propose one concrete example of the acceptance, which becomes the first test: --example "<a situation and the result wanted, in the client\'s words>". The client validates or corrects it.');
    Object.assign(current, { kind, existing, accept });
    const words = ASK[cfg.docs?.lang] ?? ASK.en;
    // A story's acceptance was validated with the split: asked again only when the agent changed it.
    const asked = current.story?.accept === accept ? [] : [{ kind: 'accept', question: words.accept(accept) }];
    // Likewise its example, when the split carried one: asked only when the agent changed it.
    if (!lastOf(current, 'example') && current.story?.example !== example) asked.push({ kind: 'example', question: words.example(example), proposal: example });
    for (const a of asked) a.n = addQuestion(cfg, current, a.kind, a.question, a.proposal ? { proposal: a.proposal } : {});
    saveTask(cfg, current);
    log(cfg, `classify ${kind} existing=${JSON.stringify(existing)} accept=${JSON.stringify(accept)}`);
    await emit(cfg, current, { type: 'classify', step: step(cfg, current).name, data: { kind, existing, accept } });
    for (const a of asked) await emit(cfg, current, { type: 'ask', text: a.question, data: { n: a.n, kind: a.kind, ...(a.proposal ? { proposal: a.proposal } : {}) } });
    console.log(asked.length
      ? `Classified: ${kind}. The client confirms it before any test:\n${asked.map((a) => `  #${a.n} ${a.question}`).join('\n')}\nNext: ${step(cfg, current).next}`
      : `Classified: ${kind}. The client validated the acceptance and the example with the split.\nNext: ${step(cfg, current).next}`);
    return true;
  }
  if (sub === 'plan') {
    if (current.kind || current.testsWritten?.length) throw new Error('A split comes before classify, while nothing is written: cancel this task and start the request again to split it.');
    const stories = parseStories(rest);
    const question = PLAN_QUESTION[cfg.docs?.lang] ?? PLAN_QUESTION.en;
    const n = addQuestion(cfg, current, 'plan', question);
    current.questions.at(-1).stories = stories;
    saveTask(cfg, current);
    log(cfg, `plan #${n} ${JSON.stringify(stories.map((s) => s.title))}`);
    await emit(cfg, current, { type: 'ask', text: question, data: { n, kind: 'plan', stories } });
    console.log(`Split #${n} proposed to the client:\n${stories.map((s, i) => `  ${i + 1}. ${s.title}: ${s.accept}${s.example ? `\n     example: ${s.example}` : ''}`).join('\n')}\nNext: ${step(cfg, current).next}`);
    return true;
  }
  if (sub === 'ask') {
    const question = rest.join(' ').trim();
    if (!question || question.startsWith('-')) throw new Error('Usage: quality-gate task ask "<question for the client>"');
    const n = (current.questions?.length ?? 0) + 1;
    current.questions = [...(current.questions ?? []), { n, question, askedAt: new Date().toISOString(), answer: null }];
    saveTask(cfg, current);
    log(cfg, `ask #${n} ${JSON.stringify(question)}`);
    await emit(cfg, current, { type: 'ask', text: question, data: { n } });
    console.log(liveOf(cfg)
      ? `Question #${n} sent to the client's live view. Core code waits for their answer; start it in the background (it ends when they answer, which brings you back): npx quality-gate task wait 120`
      : `Question #${n} recorded. Ask the client now; core code waits for: quality-gate task answer ${n} "<their answer>"`);
    return true;
  }
  if (sub === 'wait') {
    const minutes = Number(rest[0] ?? 30);
    if (!liveOf(cfg)) throw new Error('Live is off: ask the client in the session, then quality-gate task answer <n> "<their answer>".');
    mkdirSync(join(cfg.root, '.quality'), { recursive: true });
    writeFileSync(waitFile(cfg), JSON.stringify({ pid: process.pid }));
    process.on('exit', () => rmSync(waitFile(cfg), { force: true }));
    for (let waited = 0; ; waited += WAIT_STEP_MS) {
      await syncAnswers(cfg, current);
      const open = (current.questions ?? []).filter((q) => q.answer == null);
      if (!open.length) {
        console.log(`The client answered:\n${(current.questions ?? []).map((q) => `  #${q.n} ${q.question} → ${q.answer}`).join('\n')}\nNext: ${step(cfg, current).next}`);
        return true;
      }
      if (waited >= minutes * 60_000) throw new Error(`No answer after ${minutes} min to: ${open.map((q) => `#${q.n} ${q.question}`).join(' / ')}. Work on something that does not depend on it, or wait again: start it in the background (it ends when they answer, which brings you back): npx quality-gate task wait 120`);
      await new Promise((ok) => setTimeout(ok, WAIT_STEP_MS));
    }
  }
  if (sub === 'answer') {
    if (liveOf(cfg)) throw new Error('Live is on: only the client answers, on their live view. Wait for it: quality-gate task wait');
    const q = (current.questions ?? []).find((x) => x.n === Number(rest[0]));
    const answer = rest.slice(1).join(' ').trim();
    if (!q || !answer) throw new Error('Usage: quality-gate task answer <n> "<the answer, as the client gave it>"');
    Object.assign(q, { answer, answeredAt: new Date().toISOString() });
    saveTask(cfg, current);
    log(cfg, `answer #${q.n} ${JSON.stringify(answer)}`);
    await emit(cfg, current, { type: 'answer', text: answer, data: { n: q.n, by: 'session' } });
    console.log(`Answer recorded. Next: ${step(cfg, current).next}`);
    return true;
  }
  if (sub === 'cancel') {
    const why = rest.join(' ').trim();
    if (!why) throw new Error('Usage: quality-gate task cancel "<why: the client\'s words>"');
    const stillChanged = new Set(changedFiles(cfg, current.base).map((f) => f.file));
    const written = [...(current.testsWritten ?? []), ...(current.coreWritten ?? [])].filter((f) => stillChanged.has(f));
    if (written.length) throw new Error(`This task already wrote ${written.join(', ')}: undo those changes first (git checkout -- <files>), then cancel.`);
    const journal = cfg.docs.journal ? writeJournal(cfg, current, null, [], why) : null;
    rmSync(taskFile(cfg));
    await emit(cfg, current, { type: 'cancel', text: why, data: { journal } });
    log(cfg, `cancel ${JSON.stringify(current.request)} ${JSON.stringify(why)}`);
    console.log(`Task cancelled: ${current.request} (${why}).${journal ? ` Journal: ${journal} (commit it: the decision is worth keeping).` : ''}`);
    return true;
  }
  if (sub === 'reply') {
    await syncRemarks(cfg, current);
    const r = (current.remarks ?? []).find((x) => x.n === Number(rest[0]));
    const reply = rest.slice(1).join(' ').trim();
    if (!r || !reply) throw new Error(`Usage: quality-gate task reply <n> "<your answer to the client's remark>". Remarks: ${(current.remarks ?? []).map(remarkLine).join(' / ') || 'none'}`);
    Object.assign(r, { reply, repliedAt: new Date().toISOString() });
    saveTask(cfg, current);
    log(cfg, `reply #${r.n} ${JSON.stringify(reply)}`);
    await emit(cfg, current, { type: 'remark-reply', file: r.file, text: reply, data: { n: r.n } });
    console.log(`Reply sent to the client's live view. ${openRemarks(current).length ? `Still open: ${openRemarks(current).map(remarkLine).join(' / ')}` : 'No remark left.'}`);
    return true;
  }
  if (sub === 'red') {
    const s = step(cfg, current);
    if (s.name !== 'red') throw new Error(`The task is at step "${s.name}". ${s.next}`);
    stopOn(await catchUp(cfg, current));
    const r = runTests(cfg, current.testsWritten);
    if (r.ok) throw new Error('The tests pass already: the new test asks for nothing new. Either the behaviour exists (reuse it, see task start) or the test does not test the request. Make it fail first. A test that guards code which already works is proven by planting a bug instead: quality-gate task guard --file <core file> --find "<exact text>" --plant "<the bug>"');
    current.phase = 'red';
    saveTask(cfg, current);
    log(cfg, 'red');
    await emit(cfg, current, { type: 'red', step: 'code', text: r.tail.split('\n').slice(-6).join('\n') });
    console.log(`${r.tail}\n\nRed, as expected. Next: ${step(cfg, current).next}`);
    return true;
  }
  if (sub === 'guard') return guard(cfg, current, flags(rest));
  if (sub === 'green') {
    // After a green, tests changed and still passing are a refactor of the tests: no new code is asked for.
    const testRefactor = current.phase === 'test' && (current.wasGreen || current.coreWritten?.length > 0);
    if (!['red', 'green'].includes(current.phase) && !testRefactor) throw new Error(`The task is at step "${step(cfg, current).name}". ${step(cfg, current).next}`);
    stopOn(await catchUp(cfg, current));
    const added = testRefactor ? newCases(cfg, current) : [];
    if (added.length) throw new Error(`A new test since the last green (${added.join(', ')}) asks for behaviour, and it was never seen failing: prove it with quality-gate task red (undo the code it asks for first). For code already written, prove the test guards it with a planted bug: quality-gate task guard --file <core file> --find "<exact text>" --plant "<the bug>"`);
    const r = runTests(cfg, current.testsWritten);
    if (!r.ok) throw new Error(testRefactor ? `The tests changed and fail: a new test asks for code, prove it with quality-gate task red first.\n${r.tail}` : `Still red:\n${r.tail}`);
    current.wasGreen = true;
    current.phase = 'green';
    current.cases = testCases(cfg, current.testsWritten);
    saveTask(cfg, current);
    log(cfg, 'green');
    await emit(cfg, current, { type: 'green', step: 'refactor' });
    const files = current.coreWritten?.length ? `\nCode changed in this task: ${current.coreWritten.join(', ')}.` : '';
    const early = earlyProblems(cfg, current);
    const told = early.length ? `\n\nWhat done would refuse today, to fix in this refactor rather than at the end:\n${early.join('\n')}` : '';
    console.log(`Green. Refactor now: this is where the code becomes good (SOLID).${files}${told}\n${step(cfg, current).next}`);
    return true;
  }
  if (sub === 'status') {
    await syncAnswers(cfg, current);
    const { refusals, checks } = await catchUp(cfg, current);
    if (refusals.length || checks.length) console.log([...refusals, ...checks].join('\n'));
    const s = step(cfg, current);
    console.log(`Task: ${current.request}\nKind: ${current.kind ?? '—'}  Existing: ${current.existing ?? '—'}\nAcceptance: ${current.accept ?? '—'}\nExample: ${exampleOf(current) ?? '—'}\nTests written: ${(current.testsWritten ?? []).join(', ') || 'none'}\nStep: ${s.name}. ${s.next}`);
    return true;
  }
  if (sub === 'done') {
    const { refactored = '', 'why-not-split': whyNotSplit = '' } = flags(rest);
    await syncRemarks(cfg, current);
    stopOn(await catchUp(cfg, current));
    if (openRemarks(current).length) throw new Error(`The client left remarks on your code: ${openRemarks(current).map(remarkLine).join(' / ')}. Answer each (change the code if they ask): quality-gate task reply <n> "<…>"`);
    if (current.coreWritten?.length) {
      if (!refactored) throw new Error(`The refactor is the step that makes the code good: review the code of this task (${current.coreWritten.join(', ')}) for ${REFACTOR}. Then close with --refactored "<what you changed, or why nothing needed it>".`);
      if (current.phase !== 'green') throw new Error(`Core code changed but the task is at step "${step(cfg, current).name}". ${step(cfg, current).next}`);
      // The coverage run is the whole suite: the tests run once, not twice.
      if (!cfg.tests?.coverage?.command) {
        const r = runTests(cfg);
        if (!r.ok) throw new Error(`The tests fail since the refactor:\n${r.tail}`);
      }
      const extra = uncoveredLines(cfg, current);
      if (extra.length) throw new Error(`Production code that no test runs (nobody asked for it): remove it, or write the failing test that asks for it first.\n  ${extra.join('\n  ')}`);
      await refreshGenerated(cfg);
      const problems = refactorProblems(cfg);
      if (problems.length) throw new Error(`The refactor is not finished:\n${problems.join('\n')}\nFix it (tests staying green), then close again.`);
    }
    const size = taskSize(cfg, current);
    const big = tooBig(cfg, size);
    if (big && !whyNotSplit) throw new Error(`This task is too big for the client to check at a glance: ${sizeLine(size)} (at most ${cfg.size.maxModules} modules and ${cfg.size.maxFiles} files): ${size.modules.join(', ')}. Next time, split the request into small stories first: quality-gate task plan. To close this one, say why it could not be split: --why-not-split "<…>".`);
    if (big) current.notSplit = `${sizeLine(size)}: ${whyNotSplit}`;
    const newDecisions = decisionFiles(cfg).filter((f) => !(current.decisions ?? []).includes(f));
    const touched = new Set(taskFiles(cfg, current).map((f) => moduleOf(cfg, f.file)));
    const modulesNow = moduleGraph(cfg).modules.map(([m]) => m).filter((m) => (current.modules ?? []).includes(m) || touched.has(m));
    const changes = structureChanges(cfg, current, modulesNow, pulledTips(cfg, current.base));
    if (changes.length && !newDecisions.length) throw new Error(`This task changes the structure (${changes.join('; ')}). Record why so the next developer knows: quality-gate decision "<title>", fill it in, then close again.`);
    await refreshGenerated(cfg);
    const journal = cfg.docs.journal ? writeJournal(cfg, current, refactored, newDecisions) : null;
    rmSync(taskFile(cfg));
    const next = storyDelivered(cfg, current);
    await emit(cfg, current, { type: 'done', text: refactored, files: taskFiles(cfg, current), data: { journal, decisions: newDecisions, ...(current.unhooked?.length ? { unhooked: current.unhooked } : {}) } });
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
      ...(current.notSplit ? [`  Not split:  ${current.notSplit}`] : []),
      ...(current.unhooked?.length ? [`  No hook saw: ${current.unhooked.join(', ')}`] : []),
      ...(current.guards ?? []).map((g) => `  Guards:     ${guardLine(g)}`),
      ...(current.questions ?? []).map((q) => `  Asked:      ${q.question} → ${q.answer}`),
      ...(current.remarks ?? []).map((r) => `  Remark:     ${remarkLine(r)} → ${r.reply}`),
      ...(journal ? [`  Journal:    ${journal}`] : []),
      'Then deliver it (commit, with the journal entry) before the next small task.',
      ...(next ? [`Next story (${next.n}/${next.of}): ${next.title}. Once the client has seen this delivery: quality-gate task start --next`] : current.story ? [`All ${current.story.of} stories of "${current.story.parent}" are delivered.`] : []),
    ].join('\n'));
    return true;
  }
  throw new Error('Usage: quality-gate task start "<request>" | classify <kind> --existing "<…>" | guard --file <f> --find "<…>" --plant "<…>" | plan --story "<…>" --accept "<…>" --story … | start --next | ask "<question>" | answer <n> "<answer>" | wait [minutes] | reply <n> "<answer>" | cancel "<why>" | red | green | status | done');
}
