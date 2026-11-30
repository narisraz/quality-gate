import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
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
const gate = (root, ...args) => spawnSync(process.execPath, [CLI, ...args], { cwd: root, encoding: 'utf8' });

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
  assert.equal(spawnSync(process.execPath, [CLI, 'check', '--fast'], { cwd: root, encoding: 'utf8' }).status, 1, 'staged change without a test');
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
