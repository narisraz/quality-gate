import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';

const CLI = new URL('../src/cli.mjs', import.meta.url).pathname;
const KNOWLEDGE = new URL('../src/knowledge.mjs', import.meta.url).href;

function project(files) {
  const root = mkdtempSync(join(tmpdir(), 'qg-'));
  const all = {
    'quality.config.json': JSON.stringify({ sources: ['src'], checks: ['rules', 'reuse', 'knowledge', 'catalog'] }),
    ...files,
  };
  for (const [path, text] of Object.entries(all)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  mkdirSync(join(root, 'quality'), { recursive: true });
  return root;
}
// The tests never reach a real live view, and run outside any Claude Code session, whatever the machine's environment says.
const { QUALITY_GATE_LIVE_URL, QUALITY_GATE_LIVE_TOKEN, CLAUDECODE, CLAUDE_CODE_SESSION_ID, ...ENV } = process.env;
const gate = (root, ...args) => spawnSync(process.execPath, [CLI, ...args], { cwd: root, encoding: 'utf8', env: ENV });

test('a clean project passes once its catalog is written', () => {
  const root = project({ 'src/a.ts': 'export const double = (n: number) => n * 2;\n' });
  assert.equal(gate(root, 'check').status, 1, 'catalog missing');
  assert.equal(gate(root, 'catalog', '--write').status, 0);
  assert.equal(gate(root, 'check').status, 0);
});

test('a function name defined in a second file fails, unless it is known debt', () => {
  const root = project({ 'src/a.ts': 'export const double = (n: number) => n * 2;\n', 'src/b.ts': 'export const double = (x: number) => x + x;\n' });
  const r = gate(root, 'reuse');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /`double` is defined in 2 files/);
  assert.equal(gate(root, 'reuse', '--init').status, 0);
  assert.equal(gate(root, 'reuse').status, 0);
  assert.notEqual(gate(root, 'reuse', '--init').status, 0, 'a baseline is created once');
});

test('the code index is kept between runs, and a file changed since is read again', () => {
  const root = project({ 'src/a.ts': 'export const double = (n: number) => n * 2;\n', 'src/b.ts': 'export const triple = (x: number) => x * 3;\n' });
  assert.equal(gate(root, 'reuse').status, 0);
  assert.ok(existsSync(join(root, '.quality/index.json')), 'the index is written for the next run');
  assert.equal(readFileSync(join(root, '.quality/.gitignore'), 'utf8'), '*\n');
  writeFileSync(join(root, 'src/b.ts'), 'export const double = (x: number) => x + x;\n');
  const r = gate(root, 'reuse');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /`double` is defined in 2 files/);
});

test('known debt follows a file moved with git, and the baseline keeps its size', () => {
  const root = project({ 'src/a.ts': 'export const double = (n: number) => n * 2;\n', 'src/b.ts': 'export const double = (x: number) => x + x;\n' });
  assert.equal(gate(root, 'reuse', '--init').status, 0);
  const git = (...a) => spawnSync('git', a, { cwd: root, encoding: 'utf8' });
  git('init', '-q'); git('add', '-A'); git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'base');
  mkdirSync(join(root, 'src/deep'));
  git('mv', 'src/b.ts', 'src/deep/b.ts');
  assert.equal(gate(root, 'reuse').status, 0, 'a move is not new debt');
  const known = JSON.parse(readFileSync(join(root, 'quality/known-reuse.json'), 'utf8'));
  assert.deepEqual(known.filter((id) => id.includes('b.ts')), ['name double @ src/deep/b.ts']);
  assert.equal(known.length, 2);
});

test('known debt follows a file split in two new files', () => {
  const root = project({ 'src/a.ts': 'export const double = (n: number) => n * 2;\n', 'src/b.ts': 'export const double = (x: number) => x + x;\n' });
  assert.equal(gate(root, 'reuse', '--init').status, 0);
  const git = (...a) => spawnSync('git', a, { cwd: root, encoding: 'utf8' });
  git('init', '-q'); git('add', '-A'); git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'base');
  rmSync(join(root, 'src/b.ts'));
  writeFileSync(join(root, 'src/c.ts'), `export const double = (x: number) => x + x;\n${Array.from({ length: 12 }, (_, i) => `export const v${i} = ${i};`).join('\n')}\n`);
  git('add', '-A');
  assert.equal(gate(root, 'reuse').status, 0, 'a split is not new debt');
  assert.ok(JSON.parse(readFileSync(join(root, 'quality/known-reuse.json'), 'utf8')).includes('name double @ src/c.ts'));
});

test('the same code under another name fails', () => {
  const body = '{ const t = a.filter((x) => x > 0); let s = 0; for (const x of t) { s += x * 2; } return s > 10 ? s : -s; }';
  const root = project({ 'src/a.ts': `export function total(a: number[]) ${body}\n`, 'src/b.ts': `export function somme(b: number[]) ${body.replaceAll('x', 'y')}\n` });
  const r = gate(root, 'reuse');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /same code under 2 names/);
});

test('knowledge outside its home fails, comments do not count', () => {
  const entry = `import { knowledge } from '${KNOWLEDGE}';\nexport default knowledge('VAT in one place', { why: 'one rate', home: 'src/vat.ts', forbidden: [{ pattern: '0\\\\.2\\\\b', meaning: 'a VAT rate' }] });\n`;
  const root = project({ 'knowledge/vat.knowledge.mjs': entry, 'src/vat.ts': 'export const RATE = 0.2;\n', 'src/price.ts': '// rate is 0.2, see vat.ts\nexport const ok = 1;\n' });
  assert.equal(gate(root, 'knowledge').status, 0);
  writeFileSync(join(root, 'src/price.ts'), 'export const ttc = (ht: number) => ht * (1 + 0.2);\n');
  const r = gate(root, 'knowledge');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /src\/price\.ts:1 "0\.2": a VAT rate/);
});

test('a validated rule that changes fails until it is validated again', () => {
  const root = project({ 'src/domain/rules/sum.rule.test.ts': "rule('Totals add up', {});\n" });
  assert.equal(gate(root, 'rules').status, 0, 'waiting is not a failure');
  assert.equal(gate(root, 'validate', 'src/domain/rules/sum.rule.test.ts', '--by', 'Ana').status, 0);
  writeFileSync(join(root, 'src/domain/rules/sum.rule.test.ts'), "rule('Totals add up, mostly', {});\n");
  const r = gate(root, 'rules');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /changed after it was validated/);
  assert.notEqual(gate(root, 'validate', 'src/domain/rules/sum.rule.test.ts').status, 0, '--by is required');
});

test('init records today\'s debt once, then new debt still fails', () => {
  const copy = Array.from({ length: 12 }, (_, i) => `  const v${i} = list.map((x) => x * ${i}).filter((x) => x > ${i}).reduce((a, b) => a + b, 0);`).join('\n');
  const root = project({
    'quality.config.json': JSON.stringify({ sources: ['src'], checks: ['dup', 'reuse', 'catalog'] }),
    'src/a.ts': `export function first(list: number[]) {\n${copy}\n  return v0;\n}\n`,
    'src/b.ts': `export function second(list: number[]) {\n${copy}\n  return v1;\n}\n`,
  });
  assert.equal(gate(root, 'check').status, 1, 'copies fail before init');
  assert.equal(gate(root, 'init').status, 0);
  assert.equal(gate(root, 'check').status, 0, 'known debt passes');
  assert.notEqual(gate(root, 'init').status, 0, 'init is refused once baselines exist');
  writeFileSync(join(root, 'src/c.ts'), `export function third(list: number[]) {\n${copy}\n  return v2;\n}\n`);
  assert.equal(gate(root, 'dup').status, 1, 'a new copy fails');
});

const sh = (root, ...a) => spawnSync('git', a, { cwd: root, encoding: 'utf8' });
function repo(files) {
  const root = project({ 'quality.config.json': JSON.stringify({ sources: ['src'], checks: ['tests'], fast: ['tests'], tests: { core: ['src/domain'] } }), ...files });
  sh(root, 'init', '-q', '-b', 'main');
  sh(root, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qam', 'start', '--allow-empty');
  sh(root, 'add', '-A');
  sh(root, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'start');
  sh(root, 'branch', 'base');
  return root;
}
const commit = (root, msg) => { sh(root, 'add', '-A'); return sh(root, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', msg); };

test('core code changed without a test fails, with a test or a declared refactor passes', () => {
  const root = repo({ 'src/domain/price.ts': 'export const ttc = (ht: number) => ht;\n' });
  const env = { ...process.env, QUALITY_GATE_SINCE: 'base' };
  const run = () => spawnSync(process.execPath, [CLI, 'tests'], { cwd: root, encoding: 'utf8', env });
  writeFileSync(join(root, 'src/domain/price.ts'), 'export const ttc = (ht: number) => ht * 2;\n');
  sh(root, 'add', '-A');
  assert.equal(spawnSync(process.execPath, [CLI, 'check', '--fast'], { cwd: root, encoding: 'utf8', env: ENV }).status, 1, 'staged change without a test');
  commit(root, 'change price');
  const r = run();
  assert.equal(r.status, 1);
  assert.match(r.stderr, /changes src\/domain\/price\.ts without changing any test/);
  sh(root, 'reset', '-q', '--soft', 'base');
  writeFileSync(join(root, 'src/domain/price.test.ts'), "// ttc doubles\n");
  commit(root, 'change price, with its test');
  assert.equal(run().status, 0);
  writeFileSync(join(root, 'src/domain/price.ts'), 'export const ttc = (ht: number): number => ht * 2;\n');
  commit(root, 'Type the result\n\nNo-test-change: type annotation only');
  const ok = run();
  assert.equal(ok.status, 0);
  assert.match(ok.stdout, /declared as refactors:\n  commit \w+: type annotation only/);
});

test('readable tests: a new test that is too long or not named by a sentence fails, known ones are recorded', () => {
  const root = project({
    'quality.config.json': JSON.stringify({ sources: ['src'], checks: ['readable'], readable: { maxLines: 3 } }),
    'src/old.test.ts': "import { it } from 'vitest';\nit('old and long', () => {\n  a();\n  b();\n  c();\n  d();\n});\n",
    'src/good.test.ts': "it('adds two numbers', () => {\n  expect(1 + 1).toBe(2);\n});\nit.each([[1]])('keeps %d as it is', (n) => expect(n).toBe(n));\n",
    'src/helpers/setup.ts': 'export const nothing = () => {\n  a();\n  b();\n  c();\n  d();\n};\n',
  });
  assert.equal(gate(root, 'readable').status, 1, 'existing debt before init');
  assert.equal(gate(root, 'readable', '--init').status, 0);
  assert.equal(gate(root, 'readable').status, 0);
  writeFileSync(join(root, 'src/new.test.ts'), "it('sum', () => { a(); });\ntest.each([[1]])('a long new test here', () => {\n  a();\n  b();\n  c();\n  d();\n});\n");
  const r = gate(root, 'readable');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /src\/new\.test\.ts:1 "sum": name it with a sentence/);
  assert.match(r.stderr, /src\/new\.test\.ts:2 "a long new test here": 4 lines/);
  assert.doesNotMatch(r.stderr, /good\.test|setup\.ts/);
});

test('a new bare-value constant fails outside a knowledge home', () => {
  const entry = `import { knowledge } from '${KNOWLEDGE}';\nexport default knowledge('VAT', { why: 'one rate', home: 'src/vat.ts', forbidden: [{ pattern: 'never', meaning: 'x' }] });\n`;
  const root = project({
    'quality.config.json': JSON.stringify({ sources: ['src'], checks: ['constants'] }),
    'knowledge/vat.knowledge.mjs': entry,
    'src/vat.ts': 'export const RATE = 20;\n',
    'src/old.ts': 'const LIMIT = 50;\nconst ONE = 1;\nexport const x = LIMIT + ONE;\n',
  });
  assert.equal(gate(root, 'constants').status, 1, 'existing debt before init');
  assert.equal(gate(root, 'constants', '--init').status, 0);
  assert.equal(gate(root, 'constants').status, 0);
  writeFileSync(join(root, 'src/new.ts'), 'export const DELAY_MS = 24 * 3600 * 1000;\nexport const EMAIL = /@/;\n');
  const r = gate(root, 'constants');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /src\/new\.ts:1 DELAY_MS = 24 \* 3600 \* 1000/);
  assert.match(r.stderr, /src\/new\.ts:2 EMAIL = \/@\//);
});

test('context lists existing code, knowledge and rules for a request', () => {
  const entry = `import { knowledge } from '${KNOWLEDGE}';\nexport default knowledge('La TVA se calcule à un seul endroit', { why: 'un taux', home: 'src/tva.ts', forbidden: [{ pattern: 'x', meaning: 'x' }] });\n`;
  const root = project({ 'knowledge/tva.knowledge.mjs': entry, 'src/tva.ts': '/** TVA d\'un montant HT. */\nexport const tvaSurHt = (ht: number) => ht / 5;\n', 'src/autre.ts': 'export const rien = 1;\n' });
  const r = gate(root, 'context', 'calculer la TVA d’une facture');
  assert.equal(r.status, 0);
  assert.match(r.stdout, /La TVA se calcule à un seul endroit → src\/tva\.ts/);
  assert.match(r.stdout, /tvaSurHt \(function\) src\/tva\.ts:2 — TVA d'un montant HT\./);
  assert.doesNotMatch(r.stdout, /rien/);
});

test('after-edit hook hands a duplicate back to the model with exit 2', () => {
  const root = project({ 'quality.config.json': JSON.stringify({ sources: ['src'], checks: ['reuse'] }), 'src/a.ts': 'export const double = (n: number) => n * 2;\n' });
  writeFileSync(join(root, 'src/b.ts'), 'export const double = (x: number) => x + x;\n');
  const r = spawnSync(process.execPath, [CLI, 'hook', 'after-edit'], { cwd: root, encoding: 'utf8', env: ENV, input: JSON.stringify({ tool_input: { file_path: join(root, 'src/b.ts') } }) });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /after writing src\/b\.ts/);
  assert.match(r.stderr, /`double` is defined in 2 files/);
  const start = gate(root, 'hook', 'session-start');
  assert.match(start.stdout, /quality-gate task start/);
});

test('after-edit hook hands back every failing check at once, from one run', () => {
  const root = project({ 'quality.config.json': JSON.stringify({ sources: ['src'], checks: ['reuse', 'constants'] }), 'src/a.ts': 'export const double = (n: number) => n * 2;\n' });
  writeFileSync(join(root, 'src/b.ts'), 'export const double = (x: number) => x + x;\nexport const VAT_RATE = 20;\n');
  const r = spawnSync(process.execPath, [CLI, 'hook', 'after-edit'], { cwd: root, encoding: 'utf8', env: ENV, input: JSON.stringify({ tool_input: { file_path: join(root, 'src/b.ts') } }) });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /`double` is defined in 2 files/);
  assert.match(r.stderr, /src\/b\.ts:2 VAT_RATE = 20/);
});

function tddProject() {
  // The "tests" pass when src/core/add.ts exists and exports add; coverage marks line 2 of it as never run.
  const root = project({
    'quality.config.json': JSON.stringify({
      sources: ['src'], checks: ['rules'],
      tests: { core: ['src/core'], command: 'node run-tests.mjs', coverage: { command: 'node coverage.mjs', lcov: 'lcov.info' } },
    }),
    'src/core/index.ts': 'export const version = 1;\n',
    'run-tests.mjs': "import { existsSync, readFileSync } from 'node:fs';\nprocess.exit(existsSync('src/core/add.ts') && readFileSync('src/core/add.ts', 'utf8').includes('add') ? 0 : 1);\n",
    'coverage.mjs': "import { readFileSync, writeFileSync } from 'node:fs';\nconst n = readFileSync('src/core/add.ts', 'utf8').trimEnd().split('\\n').length;\nwriteFileSync('lcov.info', `SF:src/core/add.ts\\n${Array.from({ length: n }, (_, i) => `DA:${i + 1},${i === 1 ? 0 : 1}`).join('\\n')}\\nend_of_record\\n`);\n",
  });
  mkdirSync(join(root, 'src/core'), { recursive: true });
  spawnSync('git', ['init', '-q'], { cwd: root });
  spawnSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'base'], { cwd: root });
  return root;
}
/** Classifies the task; the client (in the session) confirms the acceptance and gives an example. */
function classify(root, ...args) {
  const r = gate(root, 'task', 'classify', ...args, ...(args.includes('--example') ? [] : ['--example', '1 and 2 show 3']));
  const task = JSON.parse(readFileSync(join(root, '.quality/task.json'), 'utf8'));
  for (const q of (task.questions ?? []).filter((x) => x.answer == null && x.kind)) gate(root, 'task', 'answer', String(q.n), 'yes');
  return r;
}
const hookWrite = (root, file) => spawnSync(process.execPath, [CLI, 'hook', 'before-edit'], { cwd: root, encoding: 'utf8', env: ENV, input: JSON.stringify({ tool_input: { file_path: join(root, file) } }) });

test('TDD: core code stays locked until a task is classified and its test is red', () => {
  const root = tddProject();
  let r = hookWrite(root, 'src/core/add.ts');
  assert.equal(r.status, 2);
  assert.match(r.stderr, /No task started/);
  assert.equal(gate(root, 'task', 'start', 'add two numbers').status, 0);
  assert.match(hookWrite(root, 'src/core/add.ts').stderr, /step "classify"/);
  assert.notEqual(gate(root, 'task', 'classify', 'no-rule').status, 0, '--existing is required');
  assert.match(gate(root, 'task', 'classify', 'no-rule', '--existing', 'nothing').stderr, /ask the person who launched you/, '--accept is required');
  assert.equal(classify(root, 'no-rule', '--existing', 'nothing', '--accept', 'the sum shows').status, 0);
  assert.match(hookWrite(root, 'src/core/add.ts').stderr, /step "test"/);
  assert.equal(hookWrite(root, 'src/core/add.test.ts').status, 0, 'a test may be written');
  assert.match(hookWrite(root, 'src/core/add.ts').stderr, /step "red"/);
  assert.equal(gate(root, 'task', 'red').status, 0, 'the tests fail: red');
  assert.equal(hookWrite(root, 'src/core/add.ts').status, 0, 'now the minimum code may be written');
  writeFileSync(join(root, 'src/core/add.ts'), 'export const add = (a: number, b: number) => a + b;\n');
  assert.equal(gate(root, 'task', 'green').status, 0);
  const noReview = gate(root, 'task', 'done');
  assert.equal(noReview.status, 2, 'the refactor is not optional');
  assert.match(noReview.stderr, /--refactored/);
  const done = gate(root, 'task', 'done', '--refactored', 'nothing to split: one pure function');
  assert.equal(done.status, 0);
  assert.match(done.stdout, /Show this to the client[\s\S]*Acceptance: the sum shows[\s\S]*Refactor:   nothing to split/);
});

test('size: a task that touches more modules than size.maxModules is refused at done, unless the agent says why it was not split', () => {
  const root = tddProject();
  const modules = ['billing', 'stock', 'users', 'mail'];
  const writeModules = (value) => { for (const m of modules) { mkdirSync(join(root, 'src', m), { recursive: true }); writeFileSync(join(root, 'src', m, 'index.ts'), `export const ${m} = ${value};\n`); } };
  writeModules(1);
  spawnSync('git', ['add', '-A'], { cwd: root });
  spawnSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '-m', 'four modules'], { cwd: root });
  gate(root, 'task', 'start', 'rework billing, stock, users and mail');
  classify(root, 'no-rule', '--existing', 'the four modules', '--accept', 'each module still works');
  writeModules(2);
  const tooBig = gate(root, 'task', 'done');
  assert.equal(tooBig.status, 2);
  assert.match(tooBig.stderr, /4 modules[\s\S]*src\/billing[\s\S]*quality-gate task plan[\s\S]*--why-not-split/);
  const done = gate(root, 'task', 'done', '--why-not-split', 'one rename across the four');
  assert.equal(done.status, 0, done.stderr);
  assert.match(done.stdout, /Not split:  4 modules, 4 files: one rename across the four/);
  const journal = readdirSync(join(root, 'docs/journal')).map((f) => readFileSync(join(root, 'docs/journal', f), 'utf8')).join('');
  assert.match(journal, /one rename across the four/);
});

const taskJson = (root) => JSON.parse(readFileSync(join(root, '.quality/task.json'), 'utf8'));
const planQuestion = (root) => taskJson(root).questions.find((q) => q.kind === 'plan');
function proposeInvoicesPlan(root) {
  gate(root, 'task', 'start', 'send my invoices and see who owes me');
  return gate(root, 'task', 'plan', '--story', 'enter an invoice', '--accept', 'it shows in the list', '--touches', 'src/core', '--story', 'see late invoices', '--accept', 'late ones come first');
}

test('plan: a vague request is split into stories the client validates, then each story is a small task of its own', () => {
  const root = tddProject();
  const proposed = proposeInvoicesPlan(root);
  assert.equal(proposed.status, 0, proposed.stderr);
  assert.match(hookWrite(root, 'src/core/add.test.ts').stderr, /step "question"/, 'nothing is written before the split is validated');
  assert.deepEqual(planQuestion(root).stories.map((s) => s.title), ['enter an invoice', 'see late invoices']);
  const [enter, late] = planQuestion(root).stories;
  gate(root, 'task', 'answer', String(planQuestion(root).n), JSON.stringify({ stories: [late, enter] }));
  const first = gate(root, 'task', 'start', '--next');
  assert.equal(first.status, 0, first.stderr);
  assert.match(first.stdout, /Story 1\/2: see late invoices/);
  assert.equal(taskJson(root).accept, 'late ones come first', 'the acceptance the client validated in the split');
  classify(root, 'no-rule', '--existing', 'nothing');
  assert.deepEqual(taskJson(root).questions.map((q) => q.kind), ['example'], 'the acceptance is not asked twice');
  const done = gate(root, 'task', 'done');
  assert.match(done.stdout, /Next story \(2\/2\): enter an invoice[\s\S]*task start --next/);
  const journal = readdirSync(join(root, 'docs/journal')).map((f) => readFileSync(join(root, 'docs/journal', f), 'utf8')).join('');
  assert.match(journal, /send my invoices and see who owes me[\s\S]*1\. see late invoices/);
});

test('plan: when the client asks for another split, the agent proposes again before any story starts', () => {
  const root = tddProject();
  proposeInvoicesPlan(root);
  gate(root, 'task', 'answer', String(planQuestion(root).n), 'split by client first');
  assert.match(gate(root, 'task', 'status').stdout, /another split: "split by client first"[\s\S]*task plan --story/);
  assert.match(gate(root, 'task', 'start', '--next').stderr, /another split/);
});

test('plan: the client validates each story\'s acceptance and example with the split, so no story asks again', () => {
  const root = tddProject();
  gate(root, 'task', 'start', 'send my invoices and see who owes me');
  const proposed = gate(root, 'task', 'plan', '--story', 'enter an invoice', '--accept', 'it shows in the list', '--example', 'invoice 12 of 30 000 shows first',
    '--story', 'see late invoices', '--accept', 'late ones come first', '--example', 'invoice 7 due last week comes before invoice 9');
  assert.equal(proposed.status, 0, proposed.stderr);
  assert.match(proposed.stdout, /example: invoice 12 of 30 000 shows first/);
  const [enter, late] = planQuestion(root).stories;
  assert.equal(late.example, 'invoice 7 due last week comes before invoice 9');
  gate(root, 'task', 'answer', String(planQuestion(root).n), JSON.stringify({ stories: [{ ...late, example: 'invoice 7 comes first' }, enter] }));
  gate(root, 'task', 'start', '--next');
  const r = gate(root, 'task', 'classify', 'no-rule', '--existing', 'nothing');
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(taskJson(root).questions ?? [], [], 'nothing is asked again: the split carried both');
  assert.match(gate(root, 'task', 'status').stdout, /Example: invoice 7 comes first[\s\S]*Step: test/);
  assert.equal(hookWrite(root, 'src/core/add.test.ts').status, 0, 'the first test may be written at once');
});

function focusProject(extra = {}) {
  const root = tddProject();
  const cfg = JSON.parse(readFileSync(join(root, 'quality.config.json'), 'utf8'));
  writeFileSync(join(root, 'quality.config.json'), JSON.stringify({ ...cfg, ...extra, tests: { ...cfg.tests, focus: 'node run-focus.mjs {tests}', ...extra.tests } }));
  writeFileSync(join(root, 'run-focus.mjs'), "import { appendFileSync, existsSync, readFileSync } from 'node:fs';\nappendFileSync('focus.log', process.argv.slice(2).join(' ') + '\\n');\nconst ok = existsSync('src/core/add.ts') && readFileSync('src/core/add.ts', 'utf8').includes('add');\nconsole.log(ok ? 'Tests  1 passed (1)' : 'Tests  1 failed (1)');\nprocess.exit(ok ? 0 : 1);\n");
  writeFileSync(join(root, 'run-tests.mjs'), `import { appendFileSync } from 'node:fs';\nappendFileSync('full.log', 'run\\n');\n${readFileSync(join(root, 'run-tests.mjs'), 'utf8')}`);
  return root;
}
const runsOf = (root, log) => (existsSync(join(root, log)) ? readFileSync(join(root, log), 'utf8').trim().split('\n') : []);

test('focus: red and green run only the tests of the task, the whole suite runs once at done', () => {
  const root = focusProject();
  gate(root, 'task', 'start', 'add');
  classify(root, 'no-rule', '--existing', 'nothing', '--accept', 'the sum shows');
  hookWrite(root, 'src/core/add.test.ts');
  assert.equal(gate(root, 'task', 'red').status, 0);
  hookWrite(root, 'src/core/add.ts');
  writeFileSync(join(root, 'src/core/add.ts'), 'export const add = (a: number, b: number) => a + b;\n');
  assert.equal(gate(root, 'task', 'green').status, 0);
  assert.deepEqual(runsOf(root, 'focus.log'), [join(root, 'src/core/add.test.ts'), join(root, 'src/core/add.test.ts')], 'absolute paths: each package of a monorepo finds its own');
  assert.deepEqual(runsOf(root, 'full.log'), [], 'the whole suite waits for done');
  const done = gate(root, 'task', 'done', '--refactored', 'none');
  assert.equal(done.status, 0, done.stderr);
  assert.deepEqual(runsOf(root, 'full.log'), [], 'with coverage, the coverage run is the whole suite: not run twice');
});

test('focus: a focused run that finds no test is not a green, the whole suite runs instead', () => {
  const root = focusProject();
  writeFileSync(join(root, 'run-focus.mjs'), "console.log('No test files found, exiting with code 0');\n");
  gate(root, 'task', 'start', 'add');
  classify(root, 'no-rule', '--existing', 'nothing', '--accept', 'the sum shows');
  hookWrite(root, 'src/core/add.test.ts');
  assert.equal(gate(root, 'task', 'red').status, 0, 'the whole suite fails: red');
  assert.deepEqual(runsOf(root, 'full.log'), ['run']);
});

test('focus: without coverage, done runs the whole suite', () => {
  const root = focusProject();
  const cfg = JSON.parse(readFileSync(join(root, 'quality.config.json'), 'utf8'));
  writeFileSync(join(root, 'quality.config.json'), JSON.stringify({ ...cfg, tests: { ...cfg.tests, coverage: undefined } }));
  gate(root, 'task', 'start', 'add');
  classify(root, 'no-rule', '--existing', 'nothing', '--accept', 'the sum shows');
  hookWrite(root, 'src/core/add.test.ts');
  gate(root, 'task', 'red');
  hookWrite(root, 'src/core/add.ts');
  writeFileSync(join(root, 'src/core/add.ts'), 'export const add = (a: number, b: number) => a + b;\n');
  gate(root, 'task', 'green');
  assert.equal(gate(root, 'task', 'done', '--refactored', 'none').status, 0);
  assert.deepEqual(runsOf(root, 'full.log'), ['run']);
});

test('early: green already tells what done would refuse, so the refactor fixes it at once', () => {
  const root = focusProject({ checks: ['rules', 'reuse'], tests: { coverage: { command: 'node coverage.mjs', lcov: 'lcov.info', focus: 'node coverage.mjs {tests}' } } });
  writeFileSync(join(root, 'src/other.ts'), 'export const add = (x: number, y: number) => y + x;\n');
  gate(root, 'task', 'start', 'add');
  classify(root, 'no-rule', '--existing', 'nothing', '--accept', 'the sum shows');
  hookWrite(root, 'src/core/add.test.ts');
  gate(root, 'task', 'red');
  hookWrite(root, 'src/core/add.ts');
  writeFileSync(join(root, 'src/core/add.ts'), 'export const add = (a: number, b: number) => a + b;\nexport const invented = () => 42;\n');
  const green = gate(root, 'task', 'green');
  assert.equal(green.status, 0, 'green stays green: the refactor fixes it');
  assert.match(green.stdout, /done would refuse[\s\S]*`add` is defined in 2 files/);
  assert.match(green.stdout, /no test of this task runs[\s\S]*src\/core\/add\.ts: line 2/);
});

function guardProject() {
  const root = tddProject();
  writeFileSync(join(root, 'src/core/add.ts'), 'export const add = (a: number, b: number) => a + b;\n');
  spawnSync('git', ['add', '-A'], { cwd: root });
  spawnSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '-m', 'add exists'], { cwd: root });
  gate(root, 'task', 'start', 'guard the sum');
  classify(root, 'no-rule', '--existing', 'add', '--accept', 'a broken add is caught');
  hookWrite(root, 'src/core/add.guard.test.ts');
  return root;
}

test('guard: a test of code that already works is proven by a planted bug, then the code is put back', () => {
  const root = guardProject();
  assert.match(gate(root, 'task', 'red').stderr, /task guard/, 'red points to guard when the behaviour exists');
  const r = gate(root, 'task', 'guard', '--file', 'src/core/add.ts', '--find', 'add', '--plant', 'sum');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /caught the planted bug/);
  assert.equal(readFileSync(join(root, 'src/core/add.ts'), 'utf8'), 'export const add = (a: number, b: number) => a + b;\n', 'the code is put back');
  const done = gate(root, 'task', 'done');
  assert.equal(done.status, 0, done.stderr);
  assert.match(done.stdout, /Guards:     src\/core\/add\.ts: "add" → "sum"/);
});

test('guard: a planted bug the tests miss is refused, and so is a guard on failing tests', () => {
  const root = guardProject();
  const missed = gate(root, 'task', 'guard', '--file', 'src/core/add.ts', '--find', 'a + b', '--plant', 'a - b');
  assert.equal(missed.status, 2);
  assert.match(missed.stderr, /still pass/);
  assert.match(gate(root, 'task', 'guard', '--file', 'src/core/add.ts', '--find', 'nowhere', '--plant', 'x').stderr, /found 0 times/);
  writeFileSync(join(root, 'run-tests.mjs'), 'process.exit(1);\n');
  assert.match(gate(root, 'task', 'guard', '--file', 'src/core/add.ts', '--find', 'add', '--plant', 'sum').stderr, /fail already/);
});

test('TDD: a test that already passes is not red, and code no test runs blocks done', () => {
  const root = tddProject();
  gate(root, 'task', 'start', 'add');
  classify(root, 'no-rule', '--existing', 'nothing', '--accept', 'the sum shows');
  hookWrite(root, 'src/core/add.test.ts');
  assert.equal(gate(root, 'task', 'red').status, 0);
  hookWrite(root, 'src/core/add.ts');
  writeFileSync(join(root, 'src/core/add.ts'), 'export const add = (a: number, b: number) => a + b;\nexport const invented = () => 42;\n');
  assert.notEqual(gate(root, 'task', 'done', '--refactored', 'none').status, 0, 'not green yet');
  assert.equal(gate(root, 'task', 'green').status, 0);
  const r = gate(root, 'task', 'done', '--refactored', 'none');
  assert.equal(r.status, 2);
  assert.match(r.stderr, /no test runs[\s\S]*src\/core\/add\.ts: line 2/);
  hookWrite(root, 'src/core/add.more.test.ts');
  assert.match(hookWrite(root, 'src/core/add.ts').stderr, /step "red"/, 'a new test locks core code again');
  const again = gate(root, 'task', 'red');
  assert.equal(again.status, 2);
  assert.match(again.stderr, /pass already/);
});

test('TDD: rules come first and the agent cannot touch the task state or the lock', () => {
  const root = tddProject();
  gate(root, 'task', 'start', 'vat');
  classify(root, 'new-rule', '--existing', 'nothing', '--accept', 'the sum shows');
  assert.match(hookWrite(root, 'src/core/vat.ts').stderr, /step "rules"/);
  assert.match(hookWrite(root, '.quality/task.json').stderr, /never edit \.quality/);
  assert.match(hookWrite(root, 'quality/rules.lock.json').stderr, /Only a human validates/);
  mkdirSync(join(root, 'src/core/rules'), { recursive: true });
  assert.equal(hookWrite(root, 'src/core/rules/vat.rule.test.ts').status, 0);
  writeFileSync(join(root, 'src/core/rules/vat.rule.test.ts'), "rule('VAT is 20 %', {});\n");
  assert.match(hookWrite(root, 'src/core/vat.ts').stderr, /step "validation"/);
  assert.equal(gate(root, 'validate', 'src/core/rules/vat.rule.test.ts', '--by', 'Ana').status, 0);
  assert.match(hookWrite(root, 'src/core/vat.ts').stderr, /step "red"/);
});

test('TDD: done refuses while the refactor checks still find a problem in the code', () => {
  const root = tddProject();
  const cfg = JSON.parse(readFileSync(join(root, 'quality.config.json'), 'utf8'));
  writeFileSync(join(root, 'quality.config.json'), JSON.stringify({ ...cfg, checks: ['rules', 'reuse'], tests: { ...cfg.tests, coverage: undefined } }));
  writeFileSync(join(root, 'src/other.ts'), 'export const add = (x: number, y: number) => y + x;\n');
  gate(root, 'task', 'start', 'add');
  classify(root, 'no-rule', '--existing', 'nothing', '--accept', 'the sum shows');
  hookWrite(root, 'src/core/add.test.ts');
  gate(root, 'task', 'red');
  hookWrite(root, 'src/core/add.ts');
  writeFileSync(join(root, 'src/core/add.ts'), 'export const add = (a: number, b: number) => a + b;\n');
  const green = gate(root, 'task', 'green');
  assert.match(green.stdout, /Refactor now/);
  const r = gate(root, 'task', 'done', '--refactored', 'none');
  assert.equal(r.status, 2);
  assert.match(r.stderr, /refactor is not finished[\s\S]*`add` is defined in 2 files/);
});

test('TDD: core code written outside the editor (a shell command) before the red is caught by red', () => {
  const root = tddProject();
  gate(root, 'task', 'start', 'add');
  classify(root, 'no-rule', '--existing', 'nothing', '--accept', 'the sum shows');
  hookWrite(root, 'src/core/add.test.ts');
  writeFileSync(join(root, 'src/core/add.ts'), 'export const add = (a: number, b: number) => a + b;\n');
  const r = gate(root, 'task', 'red');
  assert.equal(r.status, 2);
  assert.match(r.stderr, /src\/core\/add\.ts changed outside the editor[\s\S]*step "red"/);
});

test('TDD: tests refactored after a green go back to green without a red, a new failing test does not', () => {
  const root = tddProject();
  gate(root, 'task', 'start', 'add');
  classify(root, 'no-rule', '--existing', 'nothing', '--accept', 'the sum shows');
  hookWrite(root, 'src/core/add.test.ts');
  gate(root, 'task', 'red');
  hookWrite(root, 'src/core/add.ts');
  writeFileSync(join(root, 'src/core/add.ts'), 'export const add = (a: number, b: number) => a + b;\n');
  assert.equal(gate(root, 'task', 'green').status, 0);
  hookWrite(root, 'src/core/add.test.ts');
  assert.match(gate(root, 'task', 'status').stdout, /only refactored the tests/);
  assert.equal(gate(root, 'task', 'green').status, 0, 'a refactor of the tests');
  hookWrite(root, 'src/core/add.test.ts');
  writeFileSync(join(root, 'src/core/add.ts'), 'export const sub = 1;\n');
  assert.match(gate(root, 'task', 'green').stderr, /changed outside the editor|a new test asks for code/);
});

test('agile: the client confirms the acceptance and the example before any test is written', () => {
  const root = tddProject();
  gate(root, 'task', 'start', 'add two numbers');
  const c = gate(root, 'task', 'classify', 'no-rule', '--existing', 'nothing', '--accept', 'the sum shows', '--example', '2 and 3 show 5');
  assert.match(c.stdout, /#1 [^\n]*the sum shows/);
  assert.match(c.stdout, /#2 [^\n]*example[^\n]*2 and 3 show 5/);
  assert.match(hookWrite(root, 'src/core/add.test.ts').stderr, /step "question"/, 'no test before the client answers');
  gate(root, 'task', 'answer', '1', 'no: the sum and the difference');
  gate(root, 'task', 'answer', '2', '2 and 3 show 5 and -1');
  assert.match(hookWrite(root, 'src/core/add.test.ts').stderr, /corrected the acceptance[\s\S]*the sum and the difference/);
  const again = gate(root, 'task', 'classify', 'no-rule', '--existing', 'nothing', '--accept', 'the sum and the difference show');
  assert.doesNotMatch(again.stdout, /example/, 'the example is asked once');
  gate(root, 'task', 'answer', '3', 'oui');
  assert.equal(hookWrite(root, 'src/core/add.test.ts').status, 0);
  assert.match(gate(root, 'task', 'status').stdout, /Example: 2 and 3 show 5 and -1/);
});

test('agile: a question to the client holds core code until it is answered', () => {
  const root = tddProject();
  gate(root, 'task', 'start', 'add');
  classify(root, 'no-rule', '--existing', 'nothing', '--accept', 'the sum shows');
  hookWrite(root, 'src/core/add.test.ts');
  gate(root, 'task', 'red');
  assert.equal(gate(root, 'task', 'ask', 'round the sum?').status, 0);
  assert.match(hookWrite(root, 'src/core/add.ts').stderr, /step "question"[\s\S]*round the sum/);
  assert.equal(gate(root, 'task', 'answer', '3', 'no, keep it exact').status, 0);
  assert.equal(hookWrite(root, 'src/core/add.ts').status, 0);
});

test('a flag is not a question: task ask --help sends nothing to the client', () => {
  const root = tddProject();
  gate(root, 'task', 'start', 'add');
  const r = gate(root, 'task', 'ask', '--help');
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /Usage: quality-gate task ask/);
  assert.equal(JSON.parse(readFileSync(join(root, '.quality/task.json'), 'utf8')).questions ?? undefined, undefined);
});

test('cancel: a test written then removed no longer stops the cancel', () => {
  const root = tddProject();
  gate(root, 'task', 'start', 'add');
  classify(root, 'no-rule', '--existing', 'nothing', '--accept', 'the sum shows');
  hookWrite(root, 'src/core/add.test.ts');
  writeFileSync(join(root, 'src/core/add.test.ts'), 'test');
  assert.match(gate(root, 'task', 'cancel', 'not needed').stderr, /undo those changes/, 'the test is still there');
  rmSync(join(root, 'src/core/add.test.ts'));
  assert.equal(gate(root, 'task', 'cancel', 'not needed').status, 0);
});

test('done writes the journal, the map and the catalog, and asks for a decision when the structure changes', () => {
  const root = tddProject();
  const cfg = JSON.parse(readFileSync(join(root, 'quality.config.json'), 'utf8'));
  writeFileSync(join(root, 'quality.config.json'), JSON.stringify({ ...cfg, checks: ['rules', 'map', 'catalog'], docs: { lang: 'fr' }, map: { depth: 2 }, tests: { ...cfg.tests, coverage: undefined } }));
  assert.equal(gate(root, 'map').status, 1, 'no map yet');
  assert.equal(gate(root, 'map', '--write').status, 0);
  assert.equal(gate(root, 'map').status, 0);
  assert.match(readFileSync(join(root, 'AGENTS.md'), 'utf8'), /quality-gate task start/);
  gate(root, 'task', 'start', 'Additionner deux nombres');
  classify(root, 'no-rule', '--existing', 'rien', '--accept', 'la somme s’affiche');
  hookWrite(root, 'src/core/add.test.ts');
  gate(root, 'task', 'red');
  mkdirSync(join(root, 'src/math'), { recursive: true });
  hookWrite(root, 'src/core/add.ts');
  writeFileSync(join(root, 'src/core/add.ts'), "import { version } from './index';\nexport const add = (a: number, b: number) => a + b + version - 1;\n");
  hookWrite(root, 'src/math/sum.ts');
  writeFileSync(join(root, 'src/math/sum.ts'), "import { add } from '../core/add';\nexport const sum = (xs: number[]) => xs.reduce(add, 0);\n");
  gate(root, 'task', 'green');
  const r = gate(root, 'task', 'done', '--refactored', 'rien');
  assert.equal(r.status, 2);
  assert.match(r.stderr, /changes the structure \(new module src\/math\)/);
  assert.equal(gate(root, 'decision', 'Un module math séparé').status, 0);
  const done = gate(root, 'task', 'done', '--refactored', 'rien');
  assert.equal(done.status, 0, done.stderr);
  const journal = done.stdout.match(/Journal:\s+(\S+)/)[1];
  assert.match(readFileSync(join(root, journal), 'utf8'), /Critère d’acceptation \(client\)\*\* : la somme s’affiche[\s\S]*001-un-module-math-separe\.md/);
  const arch = readFileSync(join(root, 'docs/architecture.md'), 'utf8');
  assert.match(arch, /src\/math<br\/>1 fichier\b/);
  assert.match(arch, /m1 --> m0/);
  assert.match(arch, /Un module math séparé/);
  assert.equal(gate(root, 'map').status, 0, 'done refreshed the map');
  assert.equal(gate(root, 'catalog').status, 0, 'done refreshed the catalog');
});

test('a red that only means the tests cannot run is refused', () => {
  const root = tddProject();
  const cfg = JSON.parse(readFileSync(join(root, 'quality.config.json'), 'utf8'));
  writeFileSync(join(root, 'quality.config.json'), JSON.stringify({ ...cfg, tests: { ...cfg.tests, ready: 'node -e "process.exit(3)"' } }));
  gate(root, 'task', 'start', 'add');
  classify(root, 'no-rule', '--existing', 'nothing', '--accept', 'the sum shows');
  hookWrite(root, 'src/core/add.test.ts');
  const r = gate(root, 'task', 'red');
  assert.equal(r.status, 2);
  assert.match(r.stderr, /cannot run here/);
  assert.match(hookWrite(root, 'src/core/add.ts').stderr, /step "red"/);
});

test('live: steps and written lines reach the client, and only the client answers', async () => {
  const { createServer } = await import('node:http');
  const { spawn } = await import('node:child_process');
  const events = [];
  const answers = [];
  const remarks = [];
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      if (req.headers.authorization !== 'Bearer agent-token') return res.writeHead(401).end();
      if (req.method === 'POST' && req.url === '/live/events') { events.push(JSON.parse(body)); return res.writeHead(200).end('{}'); }
      if (req.method === 'GET' && req.url.startsWith('/live/answers')) return res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ answers }));
      if (req.method === 'GET' && req.url.startsWith('/live/remarks')) return res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ remarks }));
      res.writeHead(404).end();
    });
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const env = { ...ENV, QUALITY_GATE_LIVE_URL: `http://127.0.0.1:${server.address().port}`, QUALITY_GATE_LIVE_TOKEN: 'agent-token' };
  const run = (root, args, input) => new Promise((ok) => {
    const p = spawn(process.execPath, [CLI, ...args], { cwd: root, env });
    let stdout = '', stderr = '';
    p.stdout.on('data', (d) => { stdout += d; });
    p.stderr.on('data', (d) => { stderr += d; });
    p.on('close', (status) => ok({ status, stdout, stderr }));
    p.stdin.end(input ?? '');
  });
  try {
    const root = tddProject();
    spawnSync('git', ['add', 'src/core/index.ts'], { cwd: root });
    spawnSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '-m', 'index'], { cwd: root });
    spawnSync('git', ['remote', 'add', 'origin', 'git@github.com:acme/shop.git'], { cwd: root });
    await run(root, ['task', 'start', 'add']);
    await run(root, ['task', 'classify', 'no-rule', '--existing', 'nothing', '--accept', 'the sum shows', '--example', '1 and 2 show 3']);
    await run(root, ['task', 'ask', 'round the sum?']);
    const self = await run(root, ['task', 'answer', '1', 'yes']);
    assert.equal(self.status, 2);
    assert.match(self.stderr, /only the client answers/);
    const task = JSON.parse(readFileSync(join(root, '.quality/task.json'), 'utf8')).id;
    assert.match(task, /^\d{4}-.+-[0-9a-f]{6}$/, 'a task id parallel sessions cannot share');
    // The gate asked the client to confirm the acceptance (#1) and to give an example (#2); the agent asked #3.
    answers.push({ task, n: 1, answer: 'oui', by: 'Naris', at: new Date().toISOString() });
    answers.push({ task, n: 2, answer: 'oui', by: 'Naris', at: new Date().toISOString() });
    answers.push({ task, n: 3, answer: 'no, exact', by: 'Naris', at: new Date().toISOString() });
    const waited = await run(root, ['task', 'wait', '1']);
    assert.equal(waited.status, 0, waited.stderr);
    assert.match(waited.stdout, /round the sum\? → no, exact/);
    writeFileSync(join(root, 'src/core/add.test.ts'), "import { add } from './add';\n");
    await run(root, ['hook', 'after-edit'], JSON.stringify({ tool_input: { file_path: join(root, 'src/core/add.test.ts') } }));
    assert.deepEqual(events.map((e) => e.type), ['start', 'classify', 'ask', 'ask', 'ask', 'write']);
    assert.deepEqual(events.filter((e) => e.type === 'ask').map((e) => e.data.kind), ['accept', 'example', undefined]);
    assert.equal(events.filter((e) => e.type === 'ask')[1].data.proposal, '1 and 2 show 3', 'the live view shows the example to validate');
    assert.ok(events.every((e) => e.task === task && e.request === 'add'));
    assert.deepEqual(events[5].diff, [{ t: '+', n: 1, text: "import { add } from './add';" }]);
    assert.ok(events[5].agent.where, 'says where the agent runs');
    assert.ok(events.every((e) => e.repo === 'acme/shop'), 'one token serves every repository: each event names its own');
    writeFileSync(join(root, 'src/core/index.ts'), 'export const version = 2;\n');
    await run(root, ['hook', 'after-edit'], JSON.stringify({ tool_input: { file_path: join(root, 'src/core/index.ts') } }));
    assert.deepEqual(events[6].diff, [{ t: '-', n: 1, text: 'export const version = 1;' }, { t: '+', n: 1, text: 'export const version = 2;' }]);
    const files = Object.fromEntries(events[6].files.map((f) => [f.file, f]));
    assert.deepEqual(files['src/core/index.ts'], { file: 'src/core/index.ts', status: 'M', add: 1, del: 1 });
    assert.deepEqual(files['src/core/add.test.ts'], { file: 'src/core/add.test.ts', status: 'A', add: 1, del: 0 });
    assert.equal(events[5].data.test, true);
    assert.equal(events[1].data.accept, 'the sum shows');

    // The client comments lines of the code: the next write hands it to the model, which cannot stop before replying.
    remarks.push({ task, n: 1, file: 'src/core/index.ts', from: 1, to: 1, text: 'why 2?', by: 'Naris', at: new Date().toISOString() });
    const told = await run(root, ['hook', 'after-edit'], JSON.stringify({ tool_input: { file_path: join(root, 'src/core/index.ts') } }));
    assert.match(JSON.parse(told.stdout).hookSpecificOutput.additionalContext, /#1 src\/core\/index\.ts:1: why 2\?/);
    const again = await run(root, ['hook', 'after-edit'], JSON.stringify({ tool_input: { file_path: join(root, 'src/core/index.ts') } }));
    assert.equal(again.stdout.trim(), '', 'a remark is handed over once');
    const stop = await run(root, ['hook', 'stop'], '{}');
    assert.equal(JSON.parse(stop.stdout).decision, 'block');
    assert.match((await run(root, ['task', 'done'])).stderr, /remarks on your code/);
    assert.equal((await run(root, ['task', 'reply', '1', 'the version after the release'])).status, 0);
    assert.deepEqual(events.at(-1), { ...events.at(-1), type: 'remark-reply', text: 'the version after the release', data: { n: 1 } });
    assert.equal((await run(root, ['hook', 'stop'], '{}')).stdout.trim(), '', 'replied: the model may stop');
    assert.equal((await run(root, ['task', 'cancel', 'not needed after all'])).status, 0);
    assert.equal(events.at(-1).type, 'cancel', 'the live view shows the request dropped, not delivered');
    assert.equal(events.at(-1).text, 'not needed after all');
  } finally {
    server.close();
  }
});

test('new: a project with the domain, the apps asked for, the harness and its docs', () => {
  const parent = mkdtempSync(join(tmpdir(), 'qg-new-'));
  const r = spawnSync(process.execPath, [CLI, 'new', 'shop', '--name', 'Ma Boutique', '--api', '--no-web', '--lang', 'fr', '--live', 'https://live.example', '--yes', '--no-install'], { cwd: parent, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const root = join(parent, 'shop');
  const read = (f) => readFileSync(join(root, f), 'utf8');
  const cfg = JSON.parse(read('quality.config.json'));
  assert.deepEqual(cfg.tests.core, ['packages/domain/src', 'apps/api/src']);
  assert.match(cfg.tests.command, /--filter @ma-boutique\/domain --filter @ma-boutique\/api test/);
  assert.equal(cfg.live.url, 'https://live.example');
  assert.equal(cfg.docs.lang, 'fr');
  assert.ok(cfg.checks.includes('map') && cfg.checks.includes('tests'));
  assert.match(read('.claude/settings.json'), /quality-gate hook before-edit/);
  assert.match(read('CLAUDE.md'), /Démarche imposée/);
  assert.match(read('.claude/skills/bilan/SKILL.md'), /quality-gate review --json/, 'the review skill ships with the project');
  assert.match(read('docs/decisions/0001-stack.md'), /apps\/api \(NestJS\)/);
  assert.equal(JSON.parse(read('apps/api/package.json')).dependencies['@ma-boutique/domain'], 'workspace:*');
  assert.throws(() => read('apps/web/package.json'), 'no web app when not asked');
  assert.deepEqual(cfg.architecture.contexts, ['exemple']);
  assert.ok(cfg.checks.includes('architecture') && cfg.fast.includes('architecture'));
  for (const f of ['packages/domain/src/exemple/index.ts', 'packages/domain/src/exemple/glossary.md', 'apps/api/src/exemple/application/.gitkeep', 'apps/api/src/exemple/http/.gitkeep']) assert.ok(existsSync(join(root, f)), f);
  const arch = gate(root, 'architecture');
  assert.equal(arch.status, 0, arch.stderr);
  const en = spawnSync(process.execPath, [CLI, 'new', 'shop-en', '--lang', 'fr', '--domain-lang', 'en', '--context', 'Billing', '--yes', '--no-install'], { cwd: parent, encoding: 'utf8' });
  assert.equal(en.status, 0, en.stderr);
  const enCfg = JSON.parse(readFileSync(join(parent, 'shop-en/quality.config.json'), 'utf8'));
  assert.equal(enCfg.architecture.lang, 'en');
  assert.deepEqual(enCfg.architecture.contexts, ['billing']);
  const again = spawnSync(process.execPath, [CLI, 'new', 'shop', '--yes', '--no-install'], { cwd: parent, encoding: 'utf8' });
  assert.equal(again.status, 2, 'never writes into a folder that is not empty');
});

test('review: what the period delivered, from the journal, the lock, the decisions, git and the baselines', () => {
  const journal = (day, title, n) => [`# ${title}`, '', `_${day}_`, '', '**Critère d’acceptation (client)** : 21 jours en novembre', '', '**Type** : new-rule', '', '## Questions au client', '', ...Array.from({ length: n }, (_, i) => `- Question ${i + 1} ? → oui`), '', '## Tests', '', '- src/a.test.ts', '', '## Code', '', '- src/a.ts', ''].join('\n');
  const root = project({
    'quality.config.json': JSON.stringify({ sources: ['src'], docs: { dir: 'docs', lang: 'fr' } }),
    'quality/baseline.json': JSON.stringify({ 'a.ts::complexity::f': 14, 'b.ts::complexity::g': 12 }),
    'docs/journal/2026-11-01-ancienne.md': journal('2026-11-01', 'Ancienne tâche', 0),
    'src/a.ts': 'export const a = 1;\n',
  });
  sh(root, 'init', '-q', '-b', 'main');
  sh(root, 'add', '-A');
  const old = '2026-11-01T10:00:00';
  spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'old'], { cwd: root, env: { ...ENV, GIT_AUTHOR_DATE: old, GIT_COMMITTER_DATE: old } });
  writeFileSync(join(root, 'docs/journal/2026-11-30-jours.md'), journal('2026-11-30', 'Jours ouvrés', 2));
  mkdirSync(join(root, 'docs/decisions'), { recursive: true });
  writeFileSync(join(root, 'docs/decisions/001-csv.md'), '# 001. Export en CSV\n\n_2026-11-30_\n');
  writeFileSync(join(root, 'quality/baseline.json'), JSON.stringify({ 'a.ts::complexity::f': 14 }));
  writeFileSync(join(root, 'src/a.test.ts'), 'test\n');
  writeFileSync(join(root, 'quality/rules.lock.json'), JSON.stringify({ 'src/x/rules/r.rule.test.ts': { validatedBy: 'Naris', on: '2026-11-30', sha256: 'x' } }));
  commit(root, 'today');
  const d = JSON.parse(gate(root, 'review', '--since', '2026-11-30', '--json').stdout);
  assert.deepEqual(d.tasks.map((t) => [t.title, t.acceptance, t.questions.length]), [['Jours ouvrés', '21 jours en novembre', 2]]);
  assert.deepEqual(d.rulesValidated.map((r) => r.by), ['Naris']);
  assert.deepEqual(d.decisions.map((x) => x.title), ['001. Export en CSV']);
  assert.equal(d.commits.length, 1);
  assert.equal(d.work.testFiles, 1);
  assert.deepEqual(d.debt, [{ name: 'baseline.json', before: 2, now: 1 }]);
  writeFileSync(join(root, 'docs/journal/2026-11-30-feries.md'), '# Jours fériés\n\n_2026-11-30_\n\n**Abandonnée par le client** : on garde les jours fériés\n');
  const md = gate(root, 'review', '--since', '2026-11-30', '--write').stdout;
  assert.match(md, /Tâches livrées \(1\)/);
  assert.match(md, /Demandes abandonnées par le client \(1\)\n\n- \*\*Jours fériés\*\* : on garde les jours fériés/);
  assert.match(md, /# Bilan depuis le 2026-11-30/);
  assert.match(md, /baseline\.json : 2 → 1/);
  assert.ok(existsSync(join(root, 'docs/reviews/2026-11-30.md')));
  assert.equal(gate(root, 'skills').status, 0);
  assert.match(readFileSync(join(root, '.claude/skills/bilan/SKILL.md'), 'utf8'), /quality-gate review --json/);
});

// ---- Architecture by business context (DDD) ----
const ARCH = {
  domain: 'packages/domain/src', domainPackage: '@acme/domain', apps: ['apps/api/src', { path: 'apps/web/src', layers: [] }],
  contexts: ['billing', 'accounting'], entries: ['assistant'], database: ['pg', 'db/pool'],
};
const GLOSSARIES = { 'packages/domain/src/billing/glossary.md': '# Billing\n\n- **Invoice**: what the customer owes.\n', 'packages/domain/src/accounting/glossary.md': '# Accounting\n\n- **Entry**: a balanced line set.\n' };
function archProject(files, arch = ARCH) {
  return project({ 'quality.config.json': JSON.stringify({ sources: ['packages', 'apps'], checks: ['architecture'], architecture: arch }), ...GLOSSARIES, ...files });
}
const archFails = (root, pattern) => { const r = gate(root, 'architecture'); assert.equal(r.status, 1, r.stdout); assert.match(r.stderr, pattern); };

test('a project laid out by context, layer by layer, passes the architecture check', () => {
  const root = archProject({
    'packages/domain/src/billing/index.ts': "export { Invoice } from './model/invoice';\n",
    'packages/domain/src/billing/model/invoice.ts': 'export interface Invoice { total: Total }\nexport interface Total { ttc: number }\n',
    'packages/domain/src/accounting/index.ts': "import type { Invoice } from '../billing';\nexport const book = (i: Invoice) => i.total.ttc;\n",
    'apps/api/src/billing/http/invoices.controller.ts': "import { IssueInvoice } from '../application/issue-invoice';\nexport class InvoicesController { constructor(private u: IssueInvoice) {} }\n",
    'apps/api/src/billing/application/issue-invoice.ts': "import type { Invoice } from '@acme/domain';\nexport class IssueInvoice { run(i: Invoice) { return i; } }\n",
    'apps/api/src/billing/infrastructure/pg-invoices.ts': "import { pool } from '../../platform/db/pool';\nexport class PgInvoices { q = pool; }\n",
    'apps/api/src/platform/db/pool.ts': "import pg from 'pg';\nexport const pool = new pg.Pool();\n",
    'apps/api/src/main.ts': "import { InvoicesController } from './billing/http/invoices.controller';\nexport const app = [InvoicesController];\n",
    'apps/web/src/billing/invoice-page.tsx': 'export const InvoicePage = () => null;\n',
  });
  const r = gate(root, 'architecture');
  assert.equal(r.status, 0, r.stderr);
});

test('the domain is pure: it imports no package and nothing outside the domain', () => {
  const root = archProject({ 'packages/domain/src/billing/model/invoice.ts': "import { pool } from 'pg';\nexport const x = pool;\n" });
  archFails(root, /rule 1: the domain is pure.*pg/);
});

test('another context is entered only through its index', () => {
  const root = archProject({
    'packages/domain/src/billing/model/invoice.ts': 'export interface Invoice { n: number }\n',
    'packages/domain/src/accounting/model/entry.ts': "import type { Invoice } from '../../billing/model/invoice';\nexport interface Entry { from: Invoice }\n",
  });
  archFails(root, /rule 2: the context billing is entered only through its index\.ts/);
});

test('a controller that queries the database through the project pool is refused', () => {
  const root = archProject({
    'apps/api/src/platform/db/pool.ts': 'export const pool = {};\n',
    'apps/api/src/billing/http/invoices.controller.ts': "import { pool } from '../../platform/db/pool';\nexport class InvoicesController { q = pool; }\n",
  });
  archFails(root, /invoices\.controller\.ts: rule 7: only infrastructure\/ touches the database/);
});

test('http calls only application and application never uses infrastructure', () => {
  const root = archProject({
    'apps/api/src/billing/infrastructure/pg-invoices.ts': 'export class PgInvoices {}\n',
    'apps/api/src/billing/http/invoices.controller.ts': "import { PgInvoices } from '../infrastructure/pg-invoices';\nexport class InvoicesController { r = PgInvoices; }\n",
    'apps/api/src/billing/application/issue-invoice.ts': "import { PgInvoices } from '../infrastructure/pg-invoices';\nexport class IssueInvoice { r = PgInvoices; }\n",
  });
  archFails(root, /rule 5: http\/ calls only application\//);
  archFails(root, /rule 6: application\/ uses the domain and its ports, never infrastructure\//);
});

test('an API context calls another only through its use cases, from an adapter', () => {
  const files = { 'apps/api/src/accounting/application/book-sale.ts': 'export class BookSale {}\n' };
  const ok = archProject({ ...files, 'apps/api/src/billing/infrastructure/ledger.ts': "import { BookSale } from '../../accounting/application/book-sale';\nexport class Ledger { u = BookSale; }\n" });
  assert.equal(gate(ok, 'architecture').status, 0);
  const bad = archProject({ ...files, 'apps/api/src/billing/application/issue-invoice.ts': "import { BookSale } from '../../accounting/application/book-sale';\nexport class IssueInvoice { u = BookSale; }\n" });
  archFails(bad, /rule 8: a context calls accounting only through its use cases/);
});

test('two contexts that import each other form a cycle', () => {
  const root = archProject({
    'packages/domain/src/billing/index.ts': "import { book } from '../accounting';\nexport const issue = () => book;\n",
    'packages/domain/src/accounting/index.ts': "import { issue } from '../billing';\nexport const book = () => issue;\n",
  });
  archFails(root, /rule 3: no cycle between contexts: accounting → billing → accounting/);
});

test('shared depends on no context', () => {
  const root = archProject({
    'packages/domain/src/billing/index.ts': 'export const issue = 1;\n',
    'packages/domain/src/shared/money.ts': "import { issue } from '../billing';\nexport const m = issue;\n",
  });
  archFails(root, /rule 4: shared\/ depends on no context/);
});

test('a file outside a known context or layer is refused, and told where to go', () => {
  const unknown = archProject({ 'packages/domain/src/invoicing/model/x.ts': 'export const x = 1;\n' });
  archFails(unknown, /rule 9: .*"invoicing" is not a known context \(billing, accounting\)/);
  const flat = archProject({ 'packages/domain/src/money.ts': 'export const x = 1;\n' });
  archFails(flat, /rule 9: packages\/domain\/src\/money\.ts: the root of the domain holds only index\.ts/);
  const layer = archProject({ 'apps/api/src/billing/services/x.ts': 'export const x = 1;\n' });
  archFails(layer, /"services" is not a layer of the context billing\. Put it in apps\/api\/src\/<context>\/\{application,infrastructure,http\}\//);
});

test('each context has a glossary, validated like a rule', () => {
  const root = project({ 'quality.config.json': JSON.stringify({ sources: ['packages'], checks: ['architecture', 'rules'], architecture: ARCH }), 'packages/domain/src/billing/glossary.md': '# Billing\n' });
  archFails(root, /rule 10: the context accounting has no glossary/);
  assert.match(gate(root, 'rules').stdout, /Waiting for validation \(1\)\n {2}- Billing/);
  assert.equal(gate(root, 'validate', 'packages/domain/src/billing/glossary.md', '--by', 'Ana').status, 0);
  writeFileSync(join(root, 'packages/domain/src/billing/glossary.md'), '# Billing\n\n- **Invoice**: changed.\n');
  assert.match(gate(root, 'rules').stderr, /glossary\.md changed after it was validated/);
});

test('one exported type per file, named after the file; a second only when the first uses it', () => {
  const ok = archProject({ 'packages/domain/src/billing/events/invoice-issued.ts': 'export interface InvoiceIssued { totals: IssuedTotals }\nexport interface IssuedTotals { ttc: number }\n' });
  assert.equal(gate(ok, 'architecture').status, 0, gate(ok, 'architecture').stderr);
  const two = archProject({ 'packages/domain/src/billing/events/events.ts': 'export interface InvoiceIssued { n: number }\nexport interface InvoicePaid { n: number }\n' });
  archFails(two, /rule 11: .*events\.ts exports InvoiceIssued, InvoicePaid: one type per file, named after the file \(Events\)/);
  const unrelated = archProject({ 'packages/domain/src/billing/model/invoice.ts': 'export class Invoice { n = 1 }\nexport interface Customer { name: string }\n' });
  archFails(unrelated, /rule 11: .*exports Customer next to Invoice, which does not use it/);
});

test('today\'s architecture debt is frozen by init, new debt still fails', () => {
  const root = archProject({ 'apps/api/src/billing/http/a.controller.ts': "import { Pool } from 'pg';\nexport const a = Pool;\n" });
  assert.equal(gate(root, 'architecture', '--init').status, 0);
  assert.equal(gate(root, 'architecture').status, 0);
  writeFileSync(join(root, 'apps/api/src/billing/http/b.controller.ts'), "import { Pool } from 'pg';\nexport const b = Pool;\n");
  archFails(root, /b\.controller\.ts: rule 7/);
});

test('the edit hook refuses a new file outside the contexts and says where it goes', () => {
  const root = archProject({});
  const r = spawnSync(process.execPath, [CLI, 'hook', 'before-edit'], { cwd: root, encoding: 'utf8', env: ENV, input: JSON.stringify({ tool_input: { file_path: join(root, 'packages/domain/src/billing/helpers/x.ts') } }) });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /"helpers" is not a layer of the context billing\. Put it in packages\/domain\/src\/<context>\/\{model,events,ports\}\//);
});

test('task start shows the glossary of the context the request is about', () => {
  const root = archProject({});
  const r = gate(root, 'task', 'start', 'send the invoice by e-mail');
  assert.match(r.stdout, /Context billing: use its words \(packages\/domain\/src\/billing\/glossary\.md\)\.\n# Billing/);
  assert.doesNotMatch(r.stdout, /Context accounting/);
});

test('the map shows the business contexts and the arrows between them', () => {
  const root = archProject({
    'packages/domain/src/billing/index.ts': 'export const issue = 1;\n',
    'packages/domain/src/accounting/index.ts': "import { issue } from '../billing';\nexport const book = issue;\n",
  });
  assert.equal(gate(root, 'map', '--write').status, 0);
  const text = readFileSync(join(root, 'docs/architecture.md'), 'utf8');
  assert.match(text, /## Business contexts and their dependencies[\s\S]*c_billing\["billing<br\/>1 file"\][\s\S]*c_accounting --> c_billing/);
});

test('a refactor without a test passes the commit-msg hook when its message says why', () => {
  const root = repo({ 'src/domain/a.ts': 'export const a = 1;\n', '.githooks/commit-msg': '#!/bin/sh\n' });
  writeFileSync(join(root, 'src/domain/a.ts'), 'export const a: number = 1;\n');
  sh(root, 'add', '-A');
  writeFileSync(join(root, 'msg'), 'Type it\n');
  assert.equal(gate(root, 'tests', '--message-file', 'msg').status, 1);
  writeFileSync(join(root, 'msg'), 'Type it\n\nNo-test-change: type annotation only\n');
  assert.equal(gate(root, 'tests', '--message-file', 'msg').status, 0);
  assert.match(gate(root, 'check', '--fast').stdout, /checked with the commit message/, 'the pre-commit leaves it to commit-msg');
});

test('a cycle between contexts through a file not yet placed is still a cycle', () => {
  const root = archProject({
    'packages/domain/src/billing/index.ts': "import { rate } from '../vat';\nexport const issue = rate;\n",
    'packages/domain/src/vat.ts': "import { book } from './accounting';\nexport const rate = book;\n",
    'packages/domain/src/accounting/index.ts': "import { issue } from '../billing';\nexport const book = () => issue;\n",
  });
  archFails(root, /rule 3: no cycle between contexts: accounting → billing → accounting/);
});

test('two contexts of the API that both import the domain package are not a cycle: its root index only re-exports', () => {
  const root = archProject({
    'packages/domain/src/index.ts': "export * from './billing';\nexport * from './accounting';\n",
    'packages/domain/src/billing/index.ts': 'export const issue = 1;\n',
    'packages/domain/src/accounting/index.ts': 'export const book = 2;\n',
    'apps/api/src/billing/application/list-invoices.ts': "import { issue } from '@acme/domain';\nexport const list = issue;\n",
    'apps/api/src/accounting/infrastructure/booked-sale.ts': "import { book } from '@acme/domain';\nexport const sale = book;\n",
  });
  const r = gate(root, 'architecture');
  assert.equal(r.status, 0, r.stderr);
});

test('the lint baseline follows a renamed file and a file split in the same commit, with the same values', async () => {
  const { followMoves } = await import(new URL('../src/checks/lint.mjs', import.meta.url).href);
  const baseline = { 'a.ts::complexity::f': 15, 'b.ts::max-lines::g': 80, 'c.ts::complexity::h': 13 };
  const found = new Map([['moved/a.ts::complexity::f', {}], ['parts/g.ts::max-lines::g', {}], ['c.ts::complexity::h', {}]]);
  const changes = { renames: new Map([['a.ts', 'moved/a.ts']]), left: new Set(['moved/a.ts', 'b.ts']), added: new Set(['moved/a.ts', 'parts/g.ts']) };
  assert.deepEqual(followMoves(baseline, found, changes), { 'moved/a.ts::complexity::f': 15, 'parts/g.ts::max-lines::g': 80, 'c.ts::complexity::h': 13 });
  const untouched = { renames: new Map(), left: new Set(), added: new Set(['parts/g.ts']) };
  assert.deepEqual(followMoves(baseline, found, untouched), baseline, 'a file still in place keeps its own entries');
});

test('known clones follow a renamed file and a file split in the same commit, with the same count', async () => {
  const { followMoves } = await import(new URL('../src/checks/dup.mjs', import.meta.url).href);
  const known = { 'a.ts <> z.ts': 2, 'b.ts <> z.ts': 1, 'c.ts <> d.ts': 1 };
  const found = new Map([['moved/a.ts <> z.ts', 2], ['parts/b1.ts <> z.ts', 1], ['c.ts <> d.ts', 1]]);
  const changes = { renames: new Map([['a.ts', 'moved/a.ts']]), left: new Set(['moved/a.ts', 'b.ts']), added: new Set(['moved/a.ts', 'parts/b1.ts']) };
  assert.deepEqual(followMoves(known, found, changes), { 'moved/a.ts <> z.ts': 2, 'parts/b1.ts <> z.ts': 1, 'c.ts <> d.ts': 1 });
  const untouched = { renames: new Map(), left: new Set(), added: new Set(['parts/b1.ts']) };
  assert.deepEqual(followMoves(known, found, untouched), known, 'a file still in place keeps its own pairs');
});

test('a known clone handed by jscpd to another pair once a file moved stays known, the total never grows', async () => {
  const { followReattributions } = await import(new URL('../src/checks/dup.mjs', import.meta.url).href);
  const known = { 'a.ts <> j.ts': 1, 'k.ts <> x.ts': 2 };
  // a.ts's block now meets the moved m/s.ts before j.ts; the copy in k.ts is new.
  const found = new Map([['a.ts <> m/s.ts', 1], ['k.ts <> x.ts', 2], ['k.ts <> m/s.ts', 1]]);
  const changes = { left: new Set(['m/s.ts']), added: new Set(['m/s.ts']) };
  assert.deepEqual(followReattributions(known, found, changes), { 'a.ts <> m/s.ts': 1, 'k.ts <> x.ts': 2 });
  const untouched = { left: new Set(), added: new Set() };
  assert.deepEqual(followReattributions(known, found, untouched), known, 'without a touched file, nothing is handed over');
});

test('known debt follows a part extracted from a file that stays (modified, its part in a new file)', async () => {
  const lint = await import(new URL('../src/checks/lint.mjs', import.meta.url).href);
  const dup = await import(new URL('../src/checks/dup.mjs', import.meta.url).href);
  const { followSplits } = await import(new URL('../src/ratchet.mjs', import.meta.url).href);
  const changes = { renames: new Map(), left: new Set(['service.ts']), added: new Set(['infra/read.ts']) };
  const baseline = { 'service.ts::max-lines-per-function::read': 120, 'service.ts::complexity::write': 20 };
  const found = new Map([['infra/read.ts::max-lines-per-function::read', {}], ['service.ts::complexity::write', {}]]);
  assert.deepEqual(lint.followMoves(baseline, found, changes), { 'infra/read.ts::max-lines-per-function::read': 120, 'service.ts::complexity::write': 20 });
  const fixed = new Map([['service.ts::complexity::write', {}], ['infra/other.ts::max-lines-per-function::other', {}]]);
  assert.deepEqual(lint.followMoves(baseline, fixed, changes), baseline, 'a fixed item is not carried to an unrelated new one');
  assert.deepEqual(dup.followMoves({ 'service.ts <> z.ts': 1 }, new Map([['infra/read.ts <> z.ts', 1]]), changes), { 'infra/read.ts <> z.ts': 1 });
  const known = followSplits(new Set(['name iso @ service.ts']), new Map([['name iso @ infra/read.ts', '']]), changes);
  assert.deepEqual([...known], ['name iso @ infra/read.ts']);
});

const branchy = (n) => `export function route(x: number) {\n${Array.from({ length: n }, (_, i) => `  if (x === ${i}) return ${i};`).join('\n')}\n  return -1;\n}\n`;

test('lint with oxlint: today\'s complexity is recorded under the same keys as ESLint, and it may only shrink', () => {
  const root = project({
    'quality.config.json': JSON.stringify({ sources: ['src'], checks: ['lint'], lint: { engine: 'oxlint' } }),
    '.oxlintrc.json': JSON.stringify({ categories: { correctness: 'off' }, rules: { complexity: ['error', 3], 'max-lines': ['error', { max: 3, skipBlankLines: true }] } }),
    'src/a.ts': branchy(4),
  });
  assert.equal(gate(root, 'lint', '--init').status, 0);
  assert.deepEqual(JSON.parse(readFileSync(join(root, 'quality/baseline.json'), 'utf8')), { 'src/a.ts::complexity::route': 5, 'src/a.ts::max-lines::': 7 });
  writeFileSync(join(root, 'src/a.ts'), branchy(5));
  const r = gate(root, 'lint');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /src\/a\.ts:1 grew from 5 to 6/);
});

test('patterns: a structural rule of the project (ast-grep) fails where the code breaks it, outside the files it allows', () => {
  const rule = ['id: only-verify-makes-checked', 'language: TypeScript', 'severity: error', 'message: Only verify may produce a Checked.', 'rule:', '  pattern: $X as Checked', 'ignores: ["src/checked.ts"]', ''].join('\n');
  const root = project({
    'quality.config.json': JSON.stringify({ sources: ['src'], checks: ['patterns'] }),
    'sgconfig.yml': 'ruleDirs: [rules]\n',
    'rules/checked.yml': rule,
    'src/checked.ts': 'export type Checked = { ok: true };\nexport const verify = (e: unknown) => e as Checked;\n',
  });
  assert.equal(gate(root, 'patterns').status, 0);
  writeFileSync(join(root, 'src/forged.ts'), "import type { Checked } from './checked';\nexport const forged = {} as Checked;\n");
  const r = gate(root, 'patterns');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /src\/forged\.ts:2 Only verify may produce a Checked\./);
});

const priced = (name, extra = '') => `export function ${name}(items: { price: number; qty: number; vat: number }[]) {
  let total = 0;
  for (const item of items) {
    if (item.qty <= 0) continue;
    const net = item.price * item.qty;
    const tax = Math.round(net * item.vat) / 100;
    total += net + tax;${extra}
  }
  return total;
}
`;

test('dup: a copied block and a copy changed a little both fail, unless known', () => {
  const root = project({ 'quality.config.json': JSON.stringify({ sources: ['src'], checks: ['dup'] }), 'src/a.ts': priced('totalOf') });
  assert.equal(gate(root, 'dup', '--init').status, 0);
  writeFileSync(join(root, 'src/b.ts'), priced('totalOf'));
  const copied = gate(root, 'dup');
  assert.equal(copied.status, 1);
  assert.match(copied.stderr, /new copy: src\/a\.ts:\d+ = src\/b\.ts:\d+/);
  writeFileSync(join(root, 'src/b.ts'), priced('sumOf', '\n    if (total > 1000) break;'));
  const similar = gate(root, 'dup');
  assert.equal(similar.status, 1);
  assert.match(similar.stderr, /new similar copy: src\/a\.ts:\d+ ~ src\/b\.ts:\d+/);
});

const service = (cls, method, v) => `export class ${cls} {
  lister() { return []; }
  ${method}(${v}: { price: number; qty: number }[]) {
    let total = 0;
    for (const line of ${v}) if (line.qty > 0) total += Math.round(line.price * line.qty * 1.2);
    return total;
  }
}
`;

test('reuse: a class method copied into another class under another name fails; the same method name in two classes does not', () => {
  const root = project({ 'quality.config.json': JSON.stringify({ sources: ['src'], checks: ['reuse'] }), 'src/orders.ts': service('Orders', 'totalWithVat', 'lines') });
  writeFileSync(join(root, 'src/carts.ts'), 'export class Carts {\n  lister() { return [1]; }\n}\n');
  assert.equal(gate(root, 'reuse').status, 0, 'two services that both list things are fine');
  writeFileSync(join(root, 'src/invoices.ts'), service('Invoices', 'amountDue', 'items'));
  const r = gate(root, 'reuse');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /same code under 2 names: Orders\.totalWithVat \(src\/orders\.ts:3\), Invoices\.amountDue \(src\/invoices\.ts:3\)|same code under 2 names: Invoices\.amountDue \(src\/invoices\.ts:3\), Orders\.totalWithVat \(src\/orders\.ts:3\)/);
});

const afterShell = (root) => spawnSync(process.execPath, [CLI, 'hook', 'after-shell'], { cwd: root, encoding: 'utf8', env: ENV, input: JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'sed -i …' } }) });

test('after-shell hook: a file written by a shell command goes through the same checks as an edit, once', () => {
  const root = project({ 'quality.config.json': JSON.stringify({ sources: ['src'], checks: ['reuse'] }), 'src/a.ts': 'export const double = (n: number) => n * 2;\n' });
  const git = (...a) => spawnSync('git', a, { cwd: root, encoding: 'utf8' });
  git('init', '-q'); git('add', '-A'); git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'base');
  assert.equal(afterShell(root).status, 0, 'nothing changed: nothing to check');
  writeFileSync(join(root, 'src/b.ts'), 'export const double = (x: number) => x + x;\n');
  const r = afterShell(root);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /written by a shell command: src\/b\.ts[\s\S]*`double` is defined in 2 files/);
  writeFileSync(join(root, 'notes.md'), 'not code\n');
  assert.equal(afterShell(root).status, 2, 'the problem stays until it is fixed');
  rmSync(join(root, 'src/b.ts'));
  assert.equal(afterShell(root).status, 0);
});

test('after-shell hook: core code written by a shell command before the red is refused right away', () => {
  const root = tddProject();
  gate(root, 'task', 'start', 'add');
  classify(root, 'no-rule', '--existing', 'nothing', '--accept', 'the sum shows');
  hookWrite(root, 'src/core/add.test.ts');
  writeFileSync(join(root, 'src/core/add.ts'), 'export const add = (a: number, b: number) => a + b;\n');
  const r = afterShell(root);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /src\/core\/add\.ts changed outside the editor[\s\S]*step "red"[\s\S]*git checkout -- /);
});

const costlyProject = (code) => project({
  'quality.config.json': JSON.stringify({ sources: ['src'], checks: ['loops'] }),
  'src/a.ts': code,
});

test('loops: a linear search or a second loop inside a loop fails as O(n·m), a Set or a Map built first passes', () => {
  const search = gate(costlyProject('export const both = (a: string[], b: string[]) => a.filter((x) => b.includes(x));\n'), 'loops');
  assert.equal(search.status, 1);
  assert.match(search.stderr, /src\/a\.ts:1 .*b\.includes.* O\(n·m\)/);
  const nested = gate(costlyProject('export function pairs(a: number[], b: number[]) {\n  let n = 0;\n  for (const x of a) for (const y of b) if (x === y) n++;\n  return n;\n}\n'), 'loops');
  assert.equal(nested.status, 1);
  assert.match(nested.stderr, /src\/a\.ts:3 .*for \(const y of b\)/);
  const indexed = gate(costlyProject('export const both = (a: string[], b: string[]) => { const inB = new Set(b); return a.filter((x) => inB.has(x)); };\n'), 'loops');
  assert.equal(indexed.status, 0, indexed.stderr);
  const fixed = gate(costlyProject("export const kinds = (a: string[]) => a.filter((x) => ['a', 'b'].includes(x));\n"), 'loops');
  assert.equal(fixed.status, 0, 'a search in a literal list is constant time');
});

test('loops: a database query awaited in a loop fails as N+1, an await in a loop fails as sequential, Promise.all passes', () => {
  const nPlusOne = gate(costlyProject('export async function names(pool: any, ids: string[]) {\n  const out = [];\n  for (const id of ids) out.push(await pool.query("select 1", [id]));\n  return out;\n}\n'), 'loops');
  assert.equal(nPlusOne.status, 1);
  assert.match(nPlusOne.stderr, /src\/a\.ts:3 .*pool\.query.*N\+1/);
  const sequential = gate(costlyProject('export async function send(ids: string[], notify: (id: string) => Promise<void>) {\n  for (const id of ids) await notify(id);\n}\n'), 'loops');
  assert.equal(sequential.status, 1);
  assert.match(sequential.stderr, /src\/a\.ts:2 .*await notify.*one after the other/);
  const together = gate(costlyProject('export const send = (ids: string[], notify: (id: string) => Promise<void>) => Promise.all(ids.map((id) => notify(id)));\n'), 'loops');
  assert.equal(together.status, 0, together.stderr);
});

test('loops: today\'s costly loops are frozen by init, a new one still fails', () => {
  const root = costlyProject('export const both = (a: string[], b: string[]) => a.filter((x) => b.includes(x));\n');
  assert.equal(gate(root, 'loops', '--init').status, 0);
  assert.equal(gate(root, 'loops').status, 0);
  writeFileSync(join(root, 'src/a.ts'), 'export const both = (a: string[], b: string[]) => a.filter((x) => b.includes(x));\nexport const any = (a: string[], b: string[]) => a.some((x) => b.indexOf(x) >= 0);\n');
  const r = gate(root, 'loops');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /src\/a\.ts:2 .*b\.indexOf/);
  assert.doesNotMatch(r.stderr, /b\.includes/);
});

test('loops: loops.paths limits the check to the code that handles the input, small lists on screens are left out', () => {
  const root = project({
    'quality.config.json': JSON.stringify({ sources: ['src'], checks: ['loops'], loops: { paths: ['src/api'] } }),
    'src/screen/list.ts': 'export const both = (a: string[], b: string[]) => a.filter((x) => b.includes(x));\n',
    'src/api/join.ts': 'export const both = (a: string[], b: string[]) => a.filter((x) => b.includes(x));\n',
  });
  const r = gate(root, 'loops');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /src\/api\/join\.ts:1/);
  assert.doesNotMatch(r.stderr, /screen/);
});

test('after-shell hook: code pulled from the remote during a task was not written by the task, a local commit still was', () => {
  const root = tddProject();
  const git = (cwd, ...a) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd, encoding: 'utf8' });
  const remote = mkdtempSync(join(tmpdir(), 'qg-remote-'));
  git(remote, 'init', '-q', '--bare', '-b', 'main');
  git(root, 'remote', 'add', 'origin', remote);
  git(root, 'push', '-q', 'origin', 'HEAD:main');
  git(root, 'branch', '-q', '--set-upstream-to=origin/main');
  gate(root, 'task', 'start', 'add');
  classify(root, 'no-rule', '--existing', 'nothing', '--accept', 'the sum shows');
  const other = mkdtempSync(join(tmpdir(), 'qg-other-'));
  git(other, 'clone', '-q', remote, '.');
  mkdirSync(join(other, 'src/core'), { recursive: true });
  writeFileSync(join(other, 'src/core/mul.ts'), 'export const mul = (a: number, b: number) => a * b;\n');
  git(other, 'add', '-A'); git(other, 'commit', '-qm', 'mul'); git(other, 'push', '-q', 'origin', 'HEAD:main');
  const p = git(root, 'pull', '-q', '--no-rebase', 'origin', 'main'); assert.equal(p.status, 0, p.stderr);
  assert.ok(existsSync(join(root, 'src/core/mul.ts')), 'pulled');
  const pulled = afterShell(root);
  assert.equal(pulled.status, 0, pulled.stderr);
  writeFileSync(join(root, 'src/core/add.ts'), 'export const add = (a: number, b: number) => a + b;\n');
  git(root, 'add', '-A'); git(root, 'commit', '-qm', 'add');
  const committed = afterShell(root);
  assert.equal(committed.status, 2);
  assert.match(committed.stderr, /src\/core\/add\.ts changed outside the editor/);
});

test('size: files, modules and dependencies pulled from the remote during a task do not count as its own', () => {
  const root = tddProject();
  const git = (cwd, ...a) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd, encoding: 'utf8' });
  const remote = mkdtempSync(join(tmpdir(), 'qg-remote-'));
  git(remote, 'init', '-q', '--bare', '-b', 'main');
  git(root, 'remote', 'add', 'origin', remote);
  git(root, 'push', '-q', 'origin', 'HEAD:main');
  gate(root, 'task', 'start', 'rename nothing');
  classify(root, 'no-rule', '--existing', 'nothing', '--accept', 'nothing changes');
  const other = mkdtempSync(join(tmpdir(), 'qg-other-'));
  git(other, 'clone', '-q', remote, '.');
  for (const m of ['billing', 'stock', 'users', 'mail']) { mkdirSync(join(other, 'src', m), { recursive: true }); writeFileSync(join(other, 'src', m, 'index.ts'), `export const ${m} = 1;\n`); }
  writeFileSync(join(other, 'package.json'), JSON.stringify({ dependencies: { 'left-pad': '1.3.0' } }));
  git(other, 'add', '-A'); git(other, 'commit', '-qm', 'four modules'); git(other, 'push', '-q', 'origin', 'HEAD:main');
  const p = git(root, 'pull', '-q', '--no-rebase', 'origin', 'main'); assert.equal(p.status, 0, p.stderr);
  const done = gate(root, 'task', 'done', '--refactored', 'nothing to refactor');
  assert.doesNotMatch(done.stderr, /too big/);
  assert.equal(done.status, 0, done.stderr);
});

test('classify: the agent proposes the first example, the client validates it in one word or corrects it', () => {
  const root = tddProject();
  gate(root, 'task', 'start', 'add');
  const missing = gate(root, 'task', 'classify', 'no-rule', '--existing', 'nothing', '--accept', 'the sum shows');
  assert.notEqual(missing.status, 0);
  assert.match(missing.stderr, /--example/);
  gate(root, 'task', 'classify', 'no-rule', '--existing', 'nothing', '--accept', 'the sum shows', '--example', '1 and 2 show 3');
  const example = taskJson(root).questions.find((q) => q.kind === 'example');
  assert.match(example.question, /1 and 2 show 3/);
  gate(root, 'task', 'answer', String(taskJson(root).questions.find((q) => q.kind === 'accept').n), 'yes');
  gate(root, 'task', 'answer', String(example.n), 'oui');
  assert.match(gate(root, 'task', 'status').stdout, /Example: 1 and 2 show 3/, 'validated: the proposal is the first test');
  const corrected = tddProject();
  gate(corrected, 'task', 'start', 'add');
  classify(corrected, 'no-rule', '--existing', 'nothing', '--accept', 'the sum shows', '--example', '1 and 2 show 3');
  const q = taskJson(corrected).questions.find((x) => x.kind === 'example');
  assert.equal(q.answer, 'yes');
  const again = tddProject();
  gate(again, 'task', 'start', 'add');
  gate(again, 'task', 'classify', 'no-rule', '--existing', 'nothing', '--accept', 'the sum shows', '--example', '1 and 2 show 3');
  for (const x of taskJson(again).questions) gate(again, 'task', 'answer', String(x.n), x.kind === 'accept' ? 'yes' : '2 and 2 show 4');
  assert.match(gate(again, 'task', 'status').stdout, /Example: 2 and 2 show 4/, 'corrected: the client\'s words are the first test');
});

test('live: a question open on the live view keeps the agent waiting for it in the background, which wakes it on the answer', async () => {
  const { createServer } = await import('node:http');
  const { spawn } = await import('node:child_process');
  const answers = [];
  const server = createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      if (req.method === 'GET' && req.url.startsWith('/live/answers')) return res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ answers }));
      if (req.method === 'GET' && req.url.startsWith('/live/remarks')) return res.writeHead(200, { 'content-type': 'application/json' }).end('{"remarks":[]}');
      res.writeHead(200).end('{}');
    });
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const env = { ...ENV, QUALITY_GATE_LIVE_URL: `http://127.0.0.1:${server.address().port}`, QUALITY_GATE_LIVE_TOKEN: 'agent-token' };
  const run = (root, args, input) => new Promise((ok) => {
    const p = spawn(process.execPath, [CLI, ...args], { cwd: root, env });
    let stdout = '', stderr = '';
    p.stdout.on('data', (d) => { stdout += d; });
    p.stderr.on('data', (d) => { stderr += d; });
    p.on('close', (status) => ok({ status, stdout, stderr }));
    p.stdin.end(input ?? '');
  });
  try {
    const root = tddProject();
    await run(root, ['task', 'start', 'add']);
    await run(root, ['task', 'classify', 'no-rule', '--existing', 'nothing', '--accept', 'the sum shows', '--example', '1 and 2 show 3']);
    const stop = await run(root, ['hook', 'stop'], '{}');
    assert.equal(JSON.parse(stop.stdout).decision, 'block', 'no one would bring the agent back on the answer');
    assert.match(JSON.parse(stop.stdout).reason, /in the background[\s\S]*npx quality-gate task wait/);
    const waiting = run(root, ['task', 'wait', '5']);
    await new Promise((ok) => setTimeout(ok, 1500));
    assert.equal((await run(root, ['hook', 'stop'], '{}')).stdout.trim(), '', 'a wait runs: the agent may stop, the answer will wake it');
    const task = JSON.parse(readFileSync(join(root, '.quality/task.json'), 'utf8')).id;
    answers.push({ task, n: 1, answer: 'oui', by: 'Naris', at: new Date().toISOString() }, { task, n: 2, answer: 'oui', by: 'Naris', at: new Date().toISOString() });
    const woke = await waiting;
    assert.equal(woke.status, 0, woke.stderr);
    assert.match(woke.stdout, /The client answered/);
    assert.equal((await run(root, ['hook', 'stop'], '{}')).stdout.trim(), '', 'answered: nothing to wait for');
  } finally {
    server.close();
  }
});

/** The gate run from a Claude Code session's shell: Claude Code sets these in each command it runs. */
const inSession = (root, session, ...args) => spawnSync(process.execPath, [CLI, ...args], { cwd: root, encoding: 'utf8', env: { ...ENV, CLAUDECODE: '1', CLAUDE_CODE_SESSION_ID: session } });
const hookOf = (root, session, which) => spawnSync(process.execPath, [CLI, 'hook', which], { cwd: root, encoding: 'utf8', env: ENV, input: JSON.stringify({ session_id: session, hook_event_name: 'SessionStart' }) });

test('harness: in a Claude Code session whose hooks never ran in the project, a task is refused, so the steps cannot be skipped unseen', () => {
  const root = tddProject();
  const refused = inSession(root, 'opened-elsewhere', 'task', 'start', 'add two numbers');
  assert.equal(refused.status, 2);
  assert.match(refused.stderr, /hooks[\s\S]*not running in this session/);
  assert.ok(!existsSync(join(root, '.quality/task.json')), 'nothing was started');
  hookOf(root, 'opened-here', 'session-start');
  assert.equal(inSession(root, 'opened-here', 'task', 'start', 'add two numbers').status, 0, 'the hooks of this project ran in this session');
  const other = inSession(root, 'opened-elsewhere', 'task', 'red');
  assert.equal(other.status, 2, 'another session without the hooks cannot move the task on');
  assert.match(other.stderr, /not running in this session/);
});

test('harness: the client sees on the live view that the hooks are off in the agent\'s session', async () => {
  const { createServer } = await import('node:http');
  const events = [];
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      if (req.method === 'POST' && req.url === '/live/events') events.push(JSON.parse(body));
      if (req.method === 'GET') return res.writeHead(200, { 'content-type': 'application/json' }).end('{"answers":[],"remarks":[]}');
      res.writeHead(200).end('{}');
    });
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const { spawn } = await import('node:child_process');
  const env = (session) => ({ ...ENV, CLAUDECODE: '1', CLAUDE_CODE_SESSION_ID: session, QUALITY_GATE_LIVE_URL: `http://127.0.0.1:${server.address().port}`, QUALITY_GATE_LIVE_TOKEN: 'agent-token' });
  const run = (root, session, args) => new Promise((ok) => {
    const p = spawn(process.execPath, [CLI, ...args], { cwd: root, env: env(session) });
    p.stdin.end('');
    p.on('close', ok);
  });
  try {
    const root = tddProject();
    await run(root, 'opened-elsewhere', ['task', 'start', 'add two numbers']);
    const refusedStart = events.filter((e) => e.type === 'hooks-off');
    assert.equal(refusedStart.length, 1, 'a start refused still shows, under the request');
    assert.equal(refusedStart[0].request, 'add two numbers');
    hookOf(root, 'opened-here', 'session-start');
    await run(root, 'opened-here', ['task', 'start', 'add two numbers']);
    const started = events.find((e) => e.type === 'start').task;
    await run(root, 'opened-elsewhere', ['task', 'red']);
    const onTask = events.filter((e) => e.type === 'hooks-off').at(-1);
    assert.equal(onTask.task, started, 'an open task shows that a session without the hooks tried to move it on');
    assert.match(onTask.text, /not running in this session/);
  } finally { server.close(); }
});

/** A session opened in a parent folder of several repositories, with the hooks installed for every folder (`hooks --user`). */
function parentOf(root) {
  const home = mkdtempSync(join(tmpdir(), 'qg-home-'));
  const env = { ...ENV, HOME: home, USERPROFILE: home };
  const parent = dirname(root);
  const anywhere = (which, input) => spawnSync(process.execPath, [CLI, 'hook', which, '--anywhere'], { cwd: parent, encoding: 'utf8', env: { ...env, CLAUDE_PROJECT_DIR: parent }, input: JSON.stringify({ session_id: 'parent', cwd: parent, ...input }) });
  return { home, env, parent, anywhere };
}

test('harness: hooks --user installs the hooks for every folder, once, keeping the other settings', () => {
  const { home, env } = parentOf(tddProject());
  mkdirSync(join(home, '.claude'), { recursive: true });
  writeFileSync(join(home, '.claude/settings.json'), JSON.stringify({ model: 'opus', hooks: { Stop: [{ hooks: [{ type: 'command', command: 'say done' }] }] } }));
  const install = () => spawnSync(process.execPath, [CLI, 'hooks', '--user'], { cwd: home, encoding: 'utf8', env });
  assert.equal(install().status, 0);
  assert.equal(install().status, 0, 'a second install changes nothing');
  const settings = JSON.parse(readFileSync(join(home, '.claude/settings.json'), 'utf8'));
  assert.equal(settings.model, 'opus');
  const commands = Object.values(settings.hooks).flat().flatMap((m) => m.hooks.map((h) => h.command));
  assert.ok(commands.includes('say done'));
  for (const which of ['session-start', 'before-edit', 'after-edit', 'after-shell', 'stop']) assert.equal(commands.filter((c) => c === `quality-gate hook ${which} --anywhere`).length, 1, which);
});

test('harness: in a session opened in a parent folder, the hooks installed for every folder find the project of the file written', () => {
  const root = tddProject();
  const { env, anywhere } = parentOf(root);
  const write = anywhere('before-edit', { tool_input: { file_path: join(root, 'src/core/add.ts') } });
  assert.equal(write.status, 2, 'the project of the file decides');
  assert.match(write.stderr, /No task started/);
  assert.equal(anywhere('before-edit', { tool_input: { file_path: join(tmpdir(), 'notes.md') } }).status, 0, 'a file in no project is left alone');
  anywhere('session-start', {});
  const start = spawnSync(process.execPath, [CLI, 'task', 'start', 'add two numbers'], { cwd: root, encoding: 'utf8', env: { ...env, CLAUDECODE: '1', CLAUDE_CODE_SESSION_ID: 'parent' } });
  assert.equal(start.status, 0, `the hooks run in this session for every folder: ${start.stderr}`);
});

test('harness: in a session opened in the project itself, the hooks for every folder leave it to the project\'s own hooks', () => {
  const root = tddProject();
  const { env } = parentOf(root);
  mkdirSync(join(root, '.claude'), { recursive: true });
  writeFileSync(join(root, '.claude/settings.json'), JSON.stringify({ hooks: { PreToolUse: [{ matcher: 'Edit', hooks: [{ type: 'command', command: 'npx --no-install quality-gate hook before-edit' }] }] } }));
  const r = spawnSync(process.execPath, [CLI, 'hook', 'before-edit', '--anywhere'], { cwd: root, encoding: 'utf8', env: { ...env, CLAUDE_PROJECT_DIR: root }, input: JSON.stringify({ session_id: 's', cwd: root, tool_input: { file_path: join(root, 'src/core/add.ts') } }) });
  assert.equal(r.status, 0, 'not checked twice');
});

test('harness: what no hook saw being written is named at done and in the journal, what a hook saw is not', () => {
  const root = tddProject();
  gate(root, 'task', 'start', 'add two numbers');
  classify(root, 'no-rule', '--existing', 'nothing', '--accept', 'the sum shows');
  writeFileSync(join(root, 'src/core/add.test.ts'), "import { add } from './add';\n");
  afterShell(root);
  gate(root, 'task', 'red');
  writeFileSync(join(root, 'src/core/add.ts'), 'export const add = (a: number, b: number) => a + b;\n');
  gate(root, 'task', 'green');
  const done = gate(root, 'task', 'done', '--refactored', 'one pure function');
  assert.equal(done.status, 0, done.stderr);
  assert.match(done.stdout, /No hook saw: src\/core\/add\.ts\n/);
  const journal = readdirSync(join(root, 'docs/journal')).map((f) => readFileSync(join(root, 'docs/journal', f), 'utf8')).join('');
  assert.match(journal, /## Written where no hook saw it\n\n- src\/core\/add\.ts\n\n/);
});

/** A project with a ui module already committed, so a task that writes in it changes no structure. */
function uiProject() {
  const root = tddProject();
  mkdirSync(join(root, 'src/ui'), { recursive: true });
  writeFileSync(join(root, 'src/ui/index.tsx'), 'export const ui = 0;\n');
  spawnSync('git', ['add', '-A'], { cwd: root });
  spawnSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'ui'], { cwd: root });
  return root;
}

test('harness: files written in parallel, each seen by its hook, are not named as unseen at done', async () => {
  const { spawn } = await import('node:child_process');
  const root = uiProject();
  gate(root, 'task', 'start', 'split the ui');
  classify(root, 'no-rule', '--existing', 'the ui', '--accept', 'the ui looks the same');
  const files = Array.from({ length: 12 }, (_, i) => `src/ui/part${i}.tsx`);
  mkdirSync(join(root, 'src/ui'), { recursive: true });
  for (const [i, f] of files.entries()) writeFileSync(join(root, f), `export const part${i} = ${i};\n`);
  // Claude Code runs the hooks of parallel edits at the same time.
  await Promise.all(files.map((f) => new Promise((ok) => {
    const p = spawn(process.execPath, [CLI, 'hook', 'after-edit'], { cwd: root, env: ENV });
    p.on('close', ok);
    p.stdin.end(JSON.stringify({ session_id: 's', tool_input: { file_path: join(root, f) } }));
  })));
  const done = gate(root, 'task', 'done', '--refactored', 'nothing');
  assert.equal(done.status, 0, done.stderr);
  assert.doesNotMatch(done.stdout, /No hook saw/);
});

test('harness: the files the gate writes itself (the map, the catalog) are not named as unseen', () => {
  const root = uiProject();
  writeFileSync(join(root, 'quality.config.json'), JSON.stringify({ sources: ['src'], checks: ['rules', 'catalog', 'map'], tests: { core: ['src/core'], command: 'node run-tests.mjs' } }));
  spawnSync('git', ['add', '-A'], { cwd: root });
  spawnSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'config'], { cwd: root });
  gate(root, 'task', 'start', 'add a screen');
  classify(root, 'no-rule', '--existing', 'nothing', '--accept', 'the screen shows');
  mkdirSync(join(root, 'src/ui'), { recursive: true });
  writeFileSync(join(root, 'src/ui/screen.tsx'), 'export const screen = 1;\n');
  spawnSync(process.execPath, [CLI, 'hook', 'after-edit'], { cwd: root, env: ENV, input: JSON.stringify({ session_id: 's', tool_input: { file_path: join(root, 'src/ui/screen.tsx') } }) });
  const done = gate(root, 'task', 'done', '--refactored', 'nothing');
  assert.equal(done.status, 0, done.stderr);
  assert.doesNotMatch(done.stdout, /No hook saw/);
});

test('harness: in a session opened in a parent folder, a shell command run from elsewhere still has its writes seen in the project with an open task', () => {
  const root = uiProject();
  const { env, anywhere } = parentOf(root);
  const inTask = (...args) => spawnSync(process.execPath, [CLI, 'task', ...args], { cwd: root, encoding: 'utf8', env: { ...env, CLAUDECODE: '1', CLAUDE_CODE_SESSION_ID: 'parent' } });
  anywhere('session-start', {});
  assert.equal(inTask('start', 'move a component').status, 0);
  for (const q of [1, 2]) inTask('answer', String(q), 'yes');
  inTask('classify', 'no-rule', '--existing', 'the ui', '--accept', 'the ui looks the same', '--example', 'same screen');
  for (const q of [1, 2]) inTask('answer', String(q), 'yes');
  // `cd proj && python3 move.py`: the hook is told the session's folder, the parent, not the project.
  writeFileSync(join(root, 'src/ui/card.tsx'), 'export const card = 1;\n');
  anywhere('after-shell', { tool_name: 'Bash', tool_input: { command: `cd ${root} && python3 move.py` } });
  const done = inTask('done', '--refactored', 'nothing');
  assert.equal(done.status, 0, done.stderr);
  assert.doesNotMatch(done.stdout, /No hook saw/);
});

/** A task gone through red and green once: add.ts exists and its test has one case. */
function greenTask() {
  const root = tddProject();
  gate(root, 'task', 'start', 'add two numbers');
  classify(root, 'no-rule', '--existing', 'nothing', '--accept', 'the sum shows');
  hookWrite(root, 'src/core/add.test.ts');
  writeFileSync(join(root, 'src/core/add.test.ts'), "test('1 and 2 make 3', () => {});\n");
  gate(root, 'task', 'red');
  hookWrite(root, 'src/core/add.ts');
  writeFileSync(join(root, 'src/core/add.ts'), 'export const add = (a: number, b: number) => a + b;\n');
  assert.equal(gate(root, 'task', 'green').status, 0);
  return root;
}

test('TDD: after green, a new test case never seen red cannot pass as a refactor of the tests', () => {
  const root = greenTask();
  // Code first, during the refactor, then its test: the test never failed. Each write goes through its hooks.
  const edit = (file, text) => {
    hookWrite(root, file);
    writeFileSync(join(root, file), text);
    spawnSync(process.execPath, [CLI, 'hook', 'after-edit'], { cwd: root, encoding: 'utf8', env: ENV, input: JSON.stringify({ tool_input: { file_path: join(root, file) } }) });
  };
  edit('src/core/add.ts', 'export const add = (a: number, b: number) => a + b;\nexport const twice = (a: number) => add(a, a);\n');
  edit('src/core/add.test.ts', "test('1 and 2 make 3', () => {});\ntest('twice 2 makes 4', () => {});\n");
  const green = gate(root, 'task', 'green');
  assert.equal(green.status, 2, 'a new case asks for behaviour');
  assert.match(green.stderr, /new test[\s\S]*task red[\s\S]*task guard/);
});

test('TDD: after green, tests reworded with no new case are a refactor of the tests', () => {
  const root = greenTask();
  hookWrite(root, 'src/core/add.test.ts');
  writeFileSync(join(root, 'src/core/add.test.ts'), "test('one and two make three', () => {});\n");
  const green = gate(root, 'task', 'green');
  assert.equal(green.status, 0, green.stderr);
});

test('harness: a step refused with no task open is shown under a readable title, never under its command line', async () => {
  const { createServer } = await import('node:http');
  const events = [];
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      if (req.method === 'POST' && req.url === '/live/events') events.push(JSON.parse(body));
      if (req.method === 'GET') return res.writeHead(200, { 'content-type': 'application/json' }).end('{"answers":[],"remarks":[]}');
      res.writeHead(200).end('{}');
    });
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const { spawn } = await import('node:child_process');
  const run = (root, args) => new Promise((ok) => {
    const p = spawn(process.execPath, [CLI, ...args], { cwd: root, env: { ...ENV, CLAUDECODE: '1', CLAUDE_CODE_SESSION_ID: 'off', QUALITY_GATE_LIVE_URL: `http://127.0.0.1:${server.address().port}`, QUALITY_GATE_LIVE_TOKEN: 'agent-token' } });
    p.stdin.end('');
    p.on('close', ok);
  });
  try {
    const root = tddProject();
    await run(root, ['task', 'classify', 'no-rule', '--existing', 'CarteOption', '--accept', 'it shows', '--example', 'same screen']);
    await run(root, ['task', 'start', 'Move CarteOption to its file', '--accept', 'same screen']);
    const titles = events.filter((e) => e.type === 'hooks-off').map((e) => e.request);
    assert.deepEqual(titles, [undefined, 'Move CarteOption to its file']);
  } finally { server.close(); }
});

test('live: the end of a task is sent again until the live view takes it, and the agent is told when it never does', async () => {
  const { createServer } = await import('node:http');
  const { spawn } = await import('node:child_process');
  const events = [];
  let failing = 0;
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      if (req.method === 'POST' && req.url === '/live/events') {
        const e = JSON.parse(body);
        if (e.type === 'cancel' && failing-- > 0) return res.writeHead(503).end();
        events.push(e);
        return res.writeHead(200).end('{}');
      }
      res.writeHead(200, { 'content-type': 'application/json' }).end('{"answers":[],"remarks":[]}');
    });
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const env = { ...ENV, QUALITY_GATE_LIVE_URL: `http://127.0.0.1:${server.address().port}`, QUALITY_GATE_LIVE_TOKEN: 'agent-token', QUALITY_GATE_LIVE_RETRY_MS: '10' };
  const run = (root, args) => new Promise((ok) => {
    const p = spawn(process.execPath, [CLI, ...args], { cwd: root, env });
    let stdout = '', stderr = '';
    p.stdout.on('data', (d) => { stdout += d; });
    p.stderr.on('data', (d) => { stderr += d; });
    p.on('close', (status) => ok({ status, stdout, stderr }));
    p.stdin.end('');
  });
  try {
    const root = tddProject();
    await run(root, ['task', 'start', 'add']);
    failing = 2;
    const closed = await run(root, ['task', 'cancel', 'not needed']);
    assert.equal(closed.status, 0, closed.stderr);
    assert.equal(events.at(-1).type, 'cancel', 'a server busy for a moment still gets the end of the task');
    await run(root, ['task', 'start', 'sub']);
    failing = 100;
    const lost = await run(root, ['task', 'cancel', 'not needed either']);
    assert.equal(lost.status, 0, 'the work is closed, whatever the live view');
    assert.match(lost.stderr, /live view did not get the end of this task/);
  } finally {
    server.close();
  }
});
