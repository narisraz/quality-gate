/**
 * Index of the source code, read with the TypeScript parser (not as text):
 * top-level declarations of every source file, with the "shape" of each function.
 * Shared by the reuse checks, the knowledge check and the catalog.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import ts from 'typescript';


const NOT_SOURCE = [/\.test\.tsx?$/, /\.spec\.tsx?$/, /\.d\.ts$/, /(^|\/)(test|tests|rules|generated|dist)\//];

/** Source files tracked by git (tests, rule files, generated code and declarations excluded). */
export function sourceFiles(cfg) {
  return listFiles(cfg).filter((f) => /\.tsx?$/.test(f) && !NOT_SOURCE.some((r) => r.test(f))).sort();
}

/** Test files tracked by git (what `tests.pattern` counts as a test), TypeScript or JavaScript. */
export function testFiles(cfg) {
  const pattern = new RegExp(cfg.tests?.pattern ?? '(\\.test\\.[cm]?[jt]sx?$)');
  return listFiles(cfg).filter((f) => /\.[cm]?[jt]sx?$/.test(f) && pattern.test(f) && !/\.d\.ts$/.test(f)).sort();
}

const IGNORED_DIRS = new Set(['node_modules', 'dist', '.stryker-tmp', '.pieces', 'reports', '.git']);

/** git ls-files where there is a git checkout; a plain walk on build hosts that ship the code without .git. */
function listFiles({ root: ROOT, sources }) {
  try {
    const out = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '--', ...sources], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    return out.split('\n').filter(Boolean);
  } catch {
    const files = [];
    const walk = (dir) => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        if (e.isDirectory()) { if (!IGNORED_DIRS.has(e.name)) walk(join(dir, e.name)); }
        else files.push(relative(ROOT, join(dir, e.name)));
      }
    };
    for (const top of sources) if (existsSync(join(ROOT, top))) walk(join(ROOT, top));
    return files;
  }
}

const isFunctionValue = (n) => n && (ts.isArrowFunction(n) || ts.isFunctionExpression(n));
const exported = (n) => (ts.getCombinedModifierFlags(n) & ts.ModifierFlags.Export) !== 0;

/**
 * Structure of a function with every name, literal and type annotation blanked out: two functions with
 * the same shape do the same thing, whatever their variables, constants and types are called.
 */
function shape(node) {
  const parts = [];
  let size = 0;
  const visit = (n) => {
    if (ts.isTypeNode(n)) return;
    size += 1;
    if (ts.isIdentifier(n) || ts.isPrivateIdentifier(n) || ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n) || ts.isNumericLiteral(n)) parts.push('v');
    else parts.push(ts.SyntaxKind[n.kind]);
    parts.push('(');
    ts.forEachChild(n, visit);
    parts.push(')');
  };
  visit(node);
  return { hash: createHash('sha1').update(parts.join(' ')).digest('hex').slice(0, 12), size };
}

function firstDocLine(node, sf) {
  const ranges = ts.getLeadingCommentRanges(sf.text, node.getFullStart()) ?? [];
  const doc = ranges.map((r) => sf.text.slice(r.pos, r.end)).filter((c) => c.startsWith('/**')).pop();
  return doc?.replace(/^\/\*\*|\*\/$/g, '').split('\n').map((l) => l.replace(/^\s*\*\s?/, '').trim()).find(Boolean) ?? '';
}

/** One entry per top-level declaration: { file, line, name, kind: 'function'|'value'|'type'|'class', exported, shape?, doc } */
export function declarations(cfg, files = sourceFiles(cfg)) {
  const ROOT = cfg.root;
  const all = [];
  for (const file of files) {
    const sf = ts.createSourceFile(file, readFileSync(join(ROOT, file), 'utf8'), ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    const add = (node, name, kind, body) => all.push({
      file, line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1, name, kind,
      exported: exported(node), shape: body ? shape(body) : undefined, doc: firstDocLine(node, sf),
      signature: kind === 'function' ? sf.text.slice(node.getStart(sf), (body?.body ?? body)?.getStart(sf) ?? node.end).replace(/\s+/g, ' ').trim() : undefined,
    });
    for (const st of sf.statements) {
      if (ts.isFunctionDeclaration(st) && st.name) add(st, st.name.text, 'function', st);
      else if (ts.isVariableStatement(st)) {
        for (const d of st.declarationList.declarations) {
          if (!ts.isIdentifier(d.name)) continue;
          if (isFunctionValue(d.initializer)) add(st, d.name.text, 'function', d.initializer);
          else add(st, d.name.text, 'value');
        }
      } else if (ts.isClassDeclaration(st) && st.name) add(st, st.name.text, 'class');
      else if ((ts.isInterfaceDeclaration(st) || ts.isTypeAliasDeclaration(st))) add(st, st.name.text, 'type');
    }
  }
  return all;
}
