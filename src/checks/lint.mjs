/**
 * ESLint with a ratchet. Existing debt is listed in baseline.json (file, rule, function → current value):
 * it may stay or shrink, never grow, and no new violation is accepted. Limits live in the project's ESLint config.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, relative } from 'node:path';
import ts from 'typescript';
import { parseFile } from '../code-index.mjs';
import { run } from '../tools.mjs';
import { stagedChanges } from '../ratchet.mjs';

/**
 * Baseline keys ("file::rule::name") moved along the staged changes: a renamed file keeps its entries,
 * and an entry gone from a split file follows the same rule and name found in a file the commit adds.
 */
export function followMoves(baseline, found, { renames, left, added }) {
  const next = {};
  for (const [key, allowed] of Object.entries(baseline)) {
    const [file, ...rest] = key.split('::');
    next[[renames.get(file) ?? file, ...rest].join('::')] = allowed;
  }
  for (const key of Object.keys(next)) {
    const [file, ...rest] = key.split('::');
    if (found.has(key) || !left.has(file)) continue;
    const what = rest.join('::');
    const heir = [...found.keys()].find((k) => !(k in next) && added.has(k.split('::')[0]) && k.split('::').slice(1).join('::') === what);
    if (heir) { next[heir] = next[key]; delete next[key]; }
  }
  return next;
}

/**
 * Every error of the linter the project chose (`lint.engine`: eslint, or oxlint and its .oxlintrc.json, the same rules
 * many times faster), as { file, line, rule, name, value, message }: "Function 'Chiffres' has a complexity of 38."
 * gives name Chiffres and value 38. Both engines give the same keys, so a project can switch without a new baseline.
 */
function errors(cfg) {
  if (cfg.lint.engine === 'oxlint') {
    return JSON.parse(run('oxlint', ['--format', 'json', ...cfg.sources], { root: cfg.root })).diagnostics
      .filter((d) => d.severity === 'error')
      .map((d) => {
        const v = /\((\d+)\)|of (\d+)\./.exec(d.message);
        return { file: d.filename, line: d.labels?.[0]?.span?.line ?? 1, rule: ruleOf(d.code), name: /[`']([^`']+)[`']/.exec(d.message)?.[1] ?? methodAt(cfg.root, d.filename, d.labels?.[0]?.span?.line), value: Number(v?.[1] ?? v?.[2]), message: d.message };
      });
  }
  return JSON.parse(run('eslint', ['.', '-f', 'json'], { root: cfg.root })).flatMap((f) => f.messages.filter((x) => x.severity === 2).map((m) => ({
    file: relative(cfg.root, f.filePath), line: m.line, rule: m.ruleId, name: /'([^']+)'/.exec(m.message)?.[1] ?? '', value: Number(/(\d+)\)?\. Maximum/.exec(m.message)?.[1]), message: m.message,
  })));
}

/**
 * oxlint leaves the method out of some messages ("Function has too many parameters") where ESLint names it
 * ("Method 'prevenir' has…"): the name of the method whose head is on that line, so the keys stay the same.
 */
function methodAt(root, file, line) {
  if (!line) return '';
  const sf = parseFile(root, file);
  const lineOf = (pos) => sf.getLineAndCharacterOfPosition(pos).line + 1;
  let name = '';
  const visit = (n) => {
    if (ts.isMethodDeclaration(n) && ts.isIdentifier(n.name) && lineOf(n.name.getStart(sf)) <= line && line <= lineOf(n.parameters.end)) name = n.name.text;
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return name;
}

/** oxlint's "eslint(complexity)" is ESLint's "complexity", "typescript(x)" is "@typescript-eslint/x", "react(x)" is "react/x". */
function ruleOf(code) {
  const [, plugin, rule] = /^([\w-]+)\((.+)\)$/.exec(code) ?? [null, null, code];
  if (!plugin || plugin === 'eslint') return rule;
  return `${plugin === 'typescript' ? '@typescript-eslint' : plugin}/${rule}`;
}

export default function lint(cfg, { shrink, args = [] } = {}) {
  const BASELINE = cfg.statePath('baseline.json');
  const init = args.includes('--init');
  if (init && existsSync(BASELINE)) throw new Error(`${cfg.stateRel('baseline.json')} exists: a baseline is created once, then it can only shrink (--shrink).`);
  const found = new Map();
  const hard = [];
  for (const m of errors(cfg)) {
    const where = `${m.file}:${m.line}`;
    if (!Number.isFinite(m.value)) hard.push(`${where} ${m.rule}: ${m.message}`);
    else found.set(`${m.file}::${m.rule}::${m.name}`, { value: m.value, where, message: m.message });
  }
  if (init) {
    if (hard.length) {
      console.error(`✗ These rules have no measurable value, so they cannot be baselined: fix them or turn them off first.\n${hard.map((p) => `  ${p}`).join('\n')}`);
      return false;
    }
    mkdirSync(dirname(BASELINE), { recursive: true });
    writeFileSync(BASELINE, JSON.stringify(Object.fromEntries([...found].map(([k, v]) => [k, v.value]).sort()), null, 2) + '\n');
    console.log(`Baseline created: ${found.size} known items in ${cfg.stateRel('baseline.json')}.`);
  }
  const recorded = existsSync(BASELINE) ? JSON.parse(readFileSync(BASELINE, 'utf8')) : {};
  const baseline = Object.keys(recorded).length ? followMoves(recorded, found, stagedChanges(cfg.root)) : recorded;
  if (Object.keys(baseline).some((k) => !(k in recorded))) {
    writeFileSync(BASELINE, JSON.stringify(Object.fromEntries(Object.entries(baseline).sort()), null, 2) + '\n');
    console.log(`Baseline: entries follow the moved or split files in ${cfg.stateRel('baseline.json')} (stage the file).`);
  }
  const problems = [...hard];
  for (const [key, { value, where, message }] of found) {
    const allowed = baseline[key];
    if (allowed === undefined) problems.push(`${where} new: ${message}`);
    else if (value > allowed) problems.push(`${where} grew from ${allowed} to ${value}: ${message}`);
  }
  if (shrink) {
    const next = {};
    for (const [key, allowed] of Object.entries(baseline)) {
      const now = found.get(key)?.value;
      if (now !== undefined) next[key] = Math.min(now, allowed);
    }
    writeFileSync(BASELINE, JSON.stringify(next, null, 2) + '\n');
    console.log(`Baseline: ${Object.keys(baseline).length} → ${Object.keys(next).length} entries.`);
  }
  const paid = Object.keys(baseline).filter((k) => (found.get(k)?.value ?? 0) < baseline[k]);
  if (paid.length) console.log(`${paid.length} baseline entries improved: run with --shrink to lock the gain in.`);
  if (problems.length) {
    console.error(`✗ Code health limits (ESLint config):\n${problems.map((p) => `  ${p}`).join('\n')}`);
    return false;
  }
  console.log(`Code health: no new debt (${Object.keys(baseline).length} known items in baseline).`);
  return true;
}
