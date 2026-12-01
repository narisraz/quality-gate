/**
 * The architecture of a project cut by business context (DDD), read from `architecture` in quality.config.json:
 *
 *   "architecture": {
 *     "lang": "fr",                                  language of the domain words (contexts, aggregates, use cases)
 *     "domain": "packages/domain/src",               <context>/{index.ts, model/, events/, ports/, glossary.md} + shared/
 *     "domainPackage": "@acme/domain",               how the apps import the domain
 *     "apps": ["apps/api/src", { "path": "apps/web/src", "layers": [] }],
 *                                                    <context>/{application/, infrastructure/, http/} + shared/, platform/
 *     "contexts": ["billing", "accounting"],
 *     "entries": ["assistant"],                      folders that drive several contexts, like platform/
 *     "database": ["pg", "db/pool"],                 imports that touch the database or an external service
 *     "domainAllows": []                             packages the domain may import (none by default: it is pure)
 *   }
 *
 * The structure words (shared, platform, model, application…) are always English; the domain words are the project's.
 * Each import of each file is checked against the validated rules (numbers as in the rules document).
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';
import ts from 'typescript';

export const DOMAIN_LAYERS = ['model', 'events', 'ports'];
export const API_LAYERS = ['application', 'infrastructure', 'http'];
const DEFAULT_DATABASE = ['pg', 'postgres', '@neondatabase/serverless', 'drizzle-orm', 'kysely', '@prisma/client', 'typeorm', 'mongodb', 'mongoose', 'redis', 'ioredis'];
const EXTENSIONS = ['.ts', '.tsx', '/index.ts', '/index.tsx'];

/** The `architecture` settings with their defaults, or null when the project has none. */
export function architectureOf(cfg) {
  const a = cfg.architecture;
  if (!a?.domain) return null;
  return {
    lang: a.lang ?? 'en',
    domain: a.domain.replace(/\/$/, ''),
    domainPackage: a.domainPackage ?? null,
    apps: (a.apps ?? []).map((x) => (typeof x === 'string' ? { path: x, layers: API_LAYERS } : { path: x.path, layers: x.layers ?? API_LAYERS })).map((x) => ({ ...x, path: x.path.replace(/\/$/, '') })),
    contexts: a.contexts ?? [],
    entries: a.entries ?? [],
    database: a.database ?? DEFAULT_DATABASE,
    domainAllows: a.domainAllows ?? [],
  };
}

const under = (root, file) => file === root || file.startsWith(`${root}/`);
const isIndex = (name) => /^index\.tsx?$/.test(name);

/**
 * Where a file sits: { root: 'domain' | app path, kind: 'context' | 'shared' | 'platform' | 'entry' | 'root', context, layer, index },
 * { problem } when it sits in no known place, or null when it is outside the architecture.
 */
export function placeOf(arch, file) {
  if (under(arch.domain, file)) return place(arch, file, 'domain', arch.domain, DOMAIN_LAYERS);
  const app = arch.apps.find((x) => under(x.path, file));
  return app ? place(arch, file, app.path, app.path, app.layers) : null;
}

function place(arch, file, root, base, layers) {
  const [first, second, ...rest] = file.slice(base.length + 1).split('/');
  if (second === undefined && root === 'domain' && !isIndex(first)) return { problem: `${file}: the root of the domain holds only index.ts. ${suggestion(arch, root, base, DOMAIN_LAYERS)}` };
  if (second === undefined) return { root, kind: 'root', index: isIndex(first) };
  if (first === 'shared') return { root, kind: 'shared' };
  if (root !== 'domain' && first === 'platform') return { root, kind: 'platform' };
  if (root !== 'domain' && arch.entries.includes(first)) return { root, kind: 'entry', context: first };
  const where = suggestion(arch, root, base, layers);
  if (!arch.contexts.includes(first)) return { problem: `${file}: "${first}" is not a known context (${arch.contexts.join(', ') || 'none yet'}). ${where} A new context goes in architecture.contexts, with its glossary.` };
  if (root === 'domain' && rest.length === 0 && isIndex(second)) return { root, kind: 'context', context: first, index: true };
  if (root === 'domain' && rest.length === 0 && second === 'glossary.md') return { root, kind: 'context', context: first, layer: 'glossary' };
  if (!layers.length) return { root, kind: 'context', context: first, index: rest.length === 0 && isIndex(second) };
  if (rest.length === 0 || !layers.includes(second)) return { problem: `${file}: "${second}" is not a layer of the context ${first}. ${where}` };
  return { root, kind: 'context', context: first, layer: second };
}

function suggestion(arch, root, base, layers) {
  const ctx = arch.contexts[0] ?? '<context>';
  if (root === 'domain') return `Put it in ${base}/<context>/{${layers.join(',')}}/ (e.g. ${base}/${ctx}/model/), its public face in ${base}/<context>/index.ts, or shared/ for the shared kernel.`;
  return `Put it in ${base}/<context>/${layers.length ? `{${layers.join(',')}}/` : ''} (e.g. ${base}/${ctx}/${layers[0] ?? ''}), shared/ or platform/.`;
}

/** The file an import names in the project (resolved), or null for a package. */
function resolveImport(arch, root, from, spec) {
  const bases = [];
  if (spec.startsWith('.')) bases.push(normalize(join(dirname(from), spec)));
  else if (arch.domainPackage && spec === arch.domainPackage) bases.push(`${arch.domain}/index`);
  else if (arch.domainPackage && spec.startsWith(`${arch.domainPackage}/`)) bases.push(`${arch.domain}/${spec.slice(arch.domainPackage.length + 1).replace(/^src\//, '')}`);
  else return null;
  const base = bases[0].replace(/\.(m?js|tsx?)$/, '');
  return EXTENSIONS.map((e) => base + e).find((f) => existsSync(join(root, f))) ?? `${base}.ts`;
}

const importsOf = (sf) => {
  const specs = [];
  const visit = (n) => {
    if ((ts.isImportDeclaration(n) || ts.isExportDeclaration(n)) && n.moduleSpecifier && ts.isStringLiteral(n.moduleSpecifier)) specs.push(n.moduleSpecifier.text);
    else if (ts.isCallExpression(n) && n.arguments.length === 1 && ts.isStringLiteral(n.arguments[0]) && (n.expression.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(n.expression) && n.expression.text === 'require'))) specs.push(n.arguments[0].text);
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return specs;
};

const parse = (root, file) => ts.createSourceFile(file, readFileSync(join(root, file), 'utf8'), ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);

const touches = (arch, spec, target) => arch.database.some((d) => spec === d || spec.startsWith(`${d}/`) || (target && (target.replace(/\.tsx?$/, '').endsWith(`/${d}`) || target.replace(/(\/index)?\.tsx?$/, '').endsWith(`/${d}`))));
const may = (p, layer) => p.kind === 'platform' || p.kind === 'root' || p.layer === layer;

/** Why an import breaks a rule, or null. `p` is where the importing file sits, `t` where the imported one does. */
function importProblem(arch, p, spec, target, t) {
  if (p.root === 'domain') {
    if (!target && !arch.domainAllows.some((a) => spec === a || spec.startsWith(`${a}/`))) return `rule 1: the domain is pure, it imports no package (${spec})`;
    if (target && !under(arch.domain, target)) return `rule 1: the domain imports nothing outside the domain (${spec})`;
  }
  if (touches(arch, spec, target) && !(p.root !== 'domain' && may(p, 'infrastructure'))) return `rule 7: only infrastructure/ touches the database or an external service (${spec})`;
  if (!t || t.problem) return null;
  if (p.kind === 'shared' && t.kind === 'context') return `rule 4: shared/ depends on no context (${spec} is in ${t.context})`;
  const otherContext = t.kind === 'context' && t.context !== p.context;
  if (t.root === 'domain' && otherContext && !t.index && t.layer !== 'glossary') return `rule 2: the context ${t.context} is entered only through its index.ts (${spec})`;
  if (t.root === 'domain' || p.root === 'domain' || t.root !== p.root) return null;
  const app = arch.apps.find((x) => x.path === p.root);
  if (!app.layers.length) return otherContext && !t.index ? `rule 2: the context ${t.context} is entered only through its index (${spec})` : null;
  if (otherContext && ['context', 'shared'].includes(p.kind) && !(p.layer === 'infrastructure' && t.layer === 'application')) return `rule 8: a context calls ${t.context} only through its use cases (application/), from an adapter in infrastructure/, or by an event (${spec})`;
  if (p.layer === 'http' && ['infrastructure'].includes(t.layer)) return `rule 5: http/ calls only application/ (${spec})`;
  if (p.layer === 'application' && ['infrastructure', 'http'].includes(t.layer)) return `rule 6: application/ uses the domain and its ports, never ${t.layer}/ (${spec})`;
  return null;
}

const pascal = (name) => name.replace(/\.tsx?$/, '').split(/[-_.]/).filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join('');
const isExported = (n) => (ts.getCombinedModifierFlags(n) & ts.ModifierFlags.Export) !== 0;

/** Type names a declaration uses in its signature (bodies left out). */
function signatureTypes(node) {
  const names = new Set();
  const visit = (n) => {
    if (ts.isBlock(n)) return;
    if (ts.isTypeReferenceNode(n) && ts.isIdentifier(n.typeName)) names.add(n.typeName.text);
    if (ts.isExpressionWithTypeArguments(n) && ts.isIdentifier(n.expression)) names.add(n.expression.text);
    ts.forEachChild(n, visit);
  };
  ts.forEachChild(node, visit);
  return names;
}

/** Rule 11: one exported type per file, named after the file; a second one only when the first uses it in its signature. */
function oneTypePerFile(file, sf) {
  const types = sf.statements.filter((s) => (ts.isClassDeclaration(s) || ts.isInterfaceDeclaration(s) || ts.isTypeAliasDeclaration(s) || ts.isEnumDeclaration(s)) && s.name && isExported(s));
  if (types.length < 2) return [];
  const expected = pascal(file.split('/').pop());
  const main = types.find((s) => s.name.text === expected);
  if (!main) return [`rule 11: ${file} exports ${types.map((s) => s.name.text).join(', ')}: one type per file, named after the file (${expected}), each other type in its own file`];
  const used = signatureTypes(main);
  return types.filter((s) => s !== main && !used.has(s.name.text)).map((s) => `rule 11: ${file} exports ${s.name.text} next to ${expected}, which does not use it in its signature: move it to its own file`);
}

/**
 * Every break of the rules, as a Map id → message (ids are stable, for the ratchet).
 * `files` are the project's source files (relative paths).
 */
export function violations(cfg, arch, files) {
  return scan(cfg, arch, files).found;
}

/** The contexts, how many files each has, and which context depends on which (for the map). */
export function contextGraph(cfg, arch, files) {
  const sizes = new Map(arch.contexts.map((c) => [c, 0]));
  for (const f of files) { const p = placeOf(arch, f); if (p?.kind === 'context' && sizes.has(p.context)) sizes.set(p.context, sizes.get(p.context) + 1); }
  return { contexts: [...sizes], edges: [...scan(cfg, arch, files).edges.keys()].sort().map((e) => e.split('\t')) };
}

function scan(cfg, arch, files) {
  const found = new Map();
  const edges = new Map();
  const imports = new Map();
  for (const file of files) {
    const p = placeOf(arch, file);
    if (!p) continue;
    const sf = parse(cfg.root, file);
    const targets = importsOf(sf).map((spec) => ({ spec, target: resolveImport(arch, cfg.root, file, spec) }));
    imports.set(file, targets);
    if (p.problem) { found.set(`place @ ${file}`, `rule 9: ${p.problem}`); continue; }
    for (const { spec, target } of targets) {
      const t = target ? placeOf(arch, target) : null;
      const why = importProblem(arch, p, spec, target, t);
      if (why) found.set(`import ${spec} @ ${file}`, `${file}: ${why}`);
    }
    if (p.kind === 'context' || p.kind === 'shared') for (const why of oneTypePerFile(file, sf)) found.set(`type ${why.split(' exports ')[1].split(/[ :]/)[0]} @ ${file}`, why);
  }
  // Context to context, directly or through files that belong to no context (not yet placed, root files).
  // The root index of the domain only re-exports every context: going through it says nothing of what is used.
  const barrel = `${arch.domain}/index.ts`;
  for (const [file, targets] of imports) {
    const p = placeOf(arch, file);
    if (p?.kind !== 'context') continue;
    const seen = new Set([file]);
    const walk = (list, via) => {
      for (const { spec, target } of list) {
        if (!target || seen.has(target) || target === barrel) continue;
        seen.add(target);
        const t = placeOf(arch, target);
        if (t?.kind === 'context' && t.context !== p.context) { if (!edges.has(`${p.context}\t${t.context}`)) edges.set(`${p.context}\t${t.context}`, `${file} → ${[...via, spec].join(' → ')}`); }
        else if (t && (t.problem || t.kind === 'root') && imports.has(target)) walk(imports.get(target), [...via, spec]);
      }
    };
    walk(targets, []);
  }
  for (const cycle of cycles(edges)) found.set(`cycle ${cycle.join(' > ')}`, `rule 3: no cycle between contexts: ${cycle.join(' → ')} (${cycle.slice(0, -1).map((c, i) => edges.get(`${c}\t${cycle[i + 1]}`)).join('; ')})`);
  for (const ctx of arch.contexts) if (!existsSync(join(cfg.root, arch.domain, ctx, 'glossary.md'))) found.set(`glossary @ ${ctx}`, `rule 10: the context ${ctx} has no glossary: write ${arch.domain}/${ctx}/glossary.md (its words, validated like a rule)`);
  return { found, edges };
}

/** Each cycle once, from its smallest context name: [a, b, a]. */
function cycles(edges) {
  const next = new Map();
  for (const key of edges.keys()) { const [a, b] = key.split('\t'); next.set(a, [...(next.get(a) ?? []), b]); }
  const out = new Map();
  const walk = (start, at, path) => {
    for (const n of next.get(at) ?? []) {
      if (n === start) out.set(path.join('>'), [...path, start]);
      else if (!path.includes(n) && n > start) walk(start, n, [...path, n]);
    }
  };
  for (const s of [...next.keys()].sort()) walk(s, s, [s]);
  return [...out.values()];
}

/** The terms a glossary defines: its headings and its bold words (`## Invoice`, `- **Invoice**: …`). */
const termsOf = (text) => [...text.matchAll(/^#{2,}\s+(.+)$|\*\*([^*]+)\*\*/gm)].map((m) => (m[1] ?? m[2]).trim().toLowerCase());

/** The glossaries of the contexts a request is about (it names the context or one of its terms), for task start. */
export function glossariesFor(cfg, arch, request) {
  const words = request.toLowerCase();
  return arch.contexts.map((context) => ({ context, file: `${arch.domain}/${context}/glossary.md` }))
    .filter(({ file }) => existsSync(join(cfg.root, file)))
    .map((g) => ({ ...g, text: readFileSync(join(cfg.root, g.file), 'utf8').trim() }))
    .filter(({ context, text }) => words.includes(context.toLowerCase()) || termsOf(text).some((t) => words.includes(t)));
}
