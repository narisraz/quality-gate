/**
 * Index of the source code, read with the TypeScript parser (not as text):
 * top-level declarations of every source file, with the "shape" of each function.
 * Shared by the reuse checks, the knowledge check and the catalog.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { writeAtomic } from './atomic.mjs';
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

const PARSED = new Map();

/**
 * The file read and parsed once per process: the checks that run together (check, the edit hook) share the trees.
 * `text` is given when the caller already holds the content; a changed content is parsed again.
 */
export function parseFile(root, file, text = readFileSync(join(root, file), 'utf8')) {
  const key = join(root, file);
  const hit = PARSED.get(key);
  if (hit?.text === text) return hit.sf;
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  PARSED.set(key, { text, sf });
  return sf;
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

/** One entry per top-level declaration, and per method of a class (name `Class.method`): { file, line, name, kind: 'function'|'value'|'type'|'class'|'method', exported, shape?, doc } */
export function declarations(cfg, files = sourceFiles(cfg)) {
  return [...indexed(cfg, 'declarations', files, (file, text) => fileDeclarations(cfg.root, file, text)).values()].flat();
}

/**
 * What a check reads from each file (`compute(file, text)`, a JSON value), kept between runs in .quality/index.json
 * (git-ignored) by the content of the file: the edit hook runs after every write, and only the files changed since
 * are read again. Returns a Map file → value. A new version of the gate starts a new index.
 */
export function indexed(cfg, kind, files, compute) {
  const index = loadIndex(cfg.root);
  const section = (index.kinds[kind] ??= {});
  const out = new Map();
  let changed = false;
  for (const file of files) {
    const text = readFileSync(join(cfg.root, file), 'utf8');
    const sha = createHash('sha1').update(text).digest('hex');
    if (section[file]?.sha !== sha) { section[file] = { sha, value: compute(file, text) }; changed = true; }
    out.set(file, section[file].value);
  }
  if (changed) saveIndex(cfg.root, index);
  return out;
}

const VERSION = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
const indexFile = (root) => join(root, '.quality', 'index.json');
const INDEXES = new Map();
function loadIndex(root) {
  if (!INDEXES.has(root)) {
    let saved = null;
    try { saved = JSON.parse(readFileSync(indexFile(root), 'utf8')); } catch { /* none yet */ }
    INDEXES.set(root, saved?.version === VERSION && saved.kinds ? saved : { version: VERSION, kinds: {} });
  }
  return INDEXES.get(root);
}
function saveIndex(root, index) {
  for (const section of Object.values(index.kinds)) for (const file of Object.keys(section)) if (!existsSync(join(root, file))) delete section[file];
  try {
    mkdirSync(join(root, '.quality'), { recursive: true });
    if (!existsSync(join(root, '.quality', '.gitignore'))) writeFileSync(join(root, '.quality', '.gitignore'), '*\n');
    writeAtomic(indexFile(root), JSON.stringify(index));
  } catch { /* a read-only checkout: no index, the next run reads the files again */ }
}

function fileDeclarations(root, file, text) {
  const all = [];
  const sf = parseFile(root, file, text);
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
    } else if (ts.isClassDeclaration(st) && st.name) {
      add(st, st.name.text, 'class');
      // Methods count for the shape: a method copied into another class is the same code. Not for the name: two
      // services may both have `list`.
      for (const m of st.members) if (ts.isMethodDeclaration(m) && m.body && ts.isIdentifier(m.name)) add(m, `${st.name.text}.${m.name.text}`, 'method', m);
    }
    else if ((ts.isInterfaceDeclaration(st) || ts.isTypeAliasDeclaration(st))) add(st, st.name.text, 'type');
  }
  return all;
}
