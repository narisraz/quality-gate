/**
 * Costly loops: the shapes of code whose cost grows faster than its input, found in the parsed code.
 *
 *   search   a linear search (`includes`, `indexOf`, `find`, `filter`, `some`…) inside a loop: O(n·m)
 *   nested   a loop over a list inside another loop: O(n·m)
 *   n+1      a database query awaited inside a loop: one round trip per item
 *   await    any other `await` inside a loop: the calls run one after the other instead of together
 *
 * A loop is a `for`, `while` or `do` statement, or the callback of an array method (`map`, `forEach`, `filter`…).
 * A search in a literal list or for a literal string is constant time and not counted, nor a `for` with a
 * literal bound, nor a list that comes with the item (a field of the loop variable). What counts as a database call is `loops.db`, a regular expression on the called expression.
 * `loops.paths` limits the check to the code that handles the input (an API, the domain), not the small lists of
 * a screen. Existing debt is recorded in known-loops.json (ratchet).
 */
import ts from 'typescript';
import { indexed, parseFile, sourceFiles } from '../code-index.mjs';
import { ratchet } from '../ratchet.mjs';

/** Array methods whose callback runs once per item. */
const ITERATE = new Set(['map', 'forEach', 'filter', 'reduce', 'reduceRight', 'some', 'every', 'flatMap', 'find', 'findIndex', 'findLast', 'findLastIndex']);
/** Methods that walk a list to answer one question. */
const SEARCH = new Set(['includes', 'indexOf', 'lastIndexOf', 'find', 'findIndex', 'findLast', 'findLastIndex', 'filter', 'some', 'every']);

const isFunction = (n) => ts.isArrowFunction(n) || ts.isFunctionExpression(n) || ts.isFunctionDeclaration(n) || ts.isMethodDeclaration(n) || ts.isConstructorDeclaration(n) || ts.isGetAccessor(n) || ts.isSetAccessor(n);
const isLiteral = (n) => n && (ts.isArrayLiteralExpression(n) || ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n) || ts.isTemplateExpression(n));
const unwrap = (n) => (ts.isParenthesizedExpression(n) || ts.isNonNullExpression(n) || ts.isAsExpression(n) ? unwrap(n.expression) : n);

/** `a.b.includes(…)` → the method name, or null when the call is not a method call. */
const methodOf = (call) => (ts.isPropertyAccessExpression(call.expression) ? call.expression.name.text : null);

/** A `for (let i = 0; i < 3; i++)`: a fixed number of turns, not a walk over a list. */
const fixedFor = (n) => ts.isForStatement(n) && n.condition && ts.isBinaryExpression(n.condition) && ts.isNumericLiteral(unwrap(n.condition.right));

const isLoopStatement = (n) => ts.isForOfStatement(n) || ts.isForInStatement(n) || ts.isWhileStatement(n) || ts.isDoStatement(n) || (ts.isForStatement(n) && !fixedFor(n));

/** The callback of `list.map(…)`, `list.forEach(…)`… : a loop body. */
const isLoopCallback = (fn) => {
  const call = fn.parent;
  return ts.isCallExpression(call) && call.arguments[0] === fn && ITERATE.has(methodOf(call));
};

/** A name for the function that holds the code, stable when lines move. */
function nameOf(fn) {
  if (fn.name && (ts.isIdentifier(fn.name) || ts.isPrivateIdentifier(fn.name))) {
    const cls = ts.isClassLike(fn.parent) && fn.parent.name ? `${fn.parent.name.text}.` : '';
    return cls + fn.name.text;
  }
  if (ts.isConstructorDeclaration(fn)) return `${fn.parent.name?.text ?? 'class'}.constructor`;
  const holder = fn.parent;
  if (ts.isVariableDeclaration(holder) && ts.isIdentifier(holder.name)) return holder.name.text;
  if ((ts.isPropertyAssignment(holder) || ts.isPropertyDeclaration(holder)) && holder.name && !ts.isComputedPropertyName(holder.name)) return holder.name.getText();
  return null;
}

/** The header of a loop statement, as written: `for (const y of b)`. */
const header = (loop, sf) => sf.text.slice(loop.getStart(sf), loop.statement.getStart(sf)).replace(/\s+/g, ' ').replace(/\s*\{?\s*$/, '').trim();
/** The variable an expression starts from: `r.rows.filter(…)` → `r`; null for `this…` or a literal. */
function rootOf(n) {
  n = unwrap(n);
  if (ts.isIdentifier(n)) return n.text;
  if (ts.isPropertyAccessExpression(n) || ts.isElementAccessExpression(n) || ts.isCallExpression(n)) return rootOf(n.expression);
  if (ts.isBinaryExpression(n)) return rootOf(n.left);
  return null;
}

/** Every name a loop body binds (its variables, the parameters of its callbacks): what changes with each item. */
function boundIn(node, into) {
  const names = new Set(into);
  const bind = (b) => {
    if (ts.isIdentifier(b)) names.add(b.text);
    else if (ts.isObjectBindingPattern(b) || ts.isArrayBindingPattern(b)) for (const e of b.elements) if (!ts.isOmittedExpression(e)) bind(e.name);
  };
  const walk = (n) => {
    if (ts.isVariableDeclaration(n) || ts.isParameter(n)) bind(n.name);
    ts.forEachChild(n, walk);
  };
  walk(node);
  return names;
}

const short = (text) => (text.length > 60 ? `${text.slice(0, 57)}…` : text).replace(/\s+/g, ' ');

export function costlyLoops(cfg, file, text) {
  const db = new RegExp(cfg.loops.db, 'i');
  const sf = parseFile(cfg.root, file, text);
  const found = new Map();
  const add = (kind, where, node, what, why) => {
    const base = `${kind} ${where}: ${what} @ ${file}`;
    let id = base;
    for (let i = 2; found.has(id); i++) id = `${kind} ${where}: ${what} #${i} @ ${file}`;
    found.set(id, `${file}:${sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1} ${why}`);
  };
  /** `loops`: loops around the node in this function and the ones it is the callback of; `own`: loop statements of this function only. */
  const visit = (n, loops, own, where, bound) => {
    /** A list that comes with the item (a field of the loop variable): walking it is not a second loop over the input. */
    const ofItem = (expr) => bound.has(rootOf(expr));
    if (isFunction(n)) {
      const callback = isLoopCallback(n);
      const name = nameOf(n) ?? where;
      const inner = callback ? boundIn(n, bound) : new Set();
      ts.forEachChild(n, (c) => visit(c, callback ? loops + 1 : 0, 0, name, inner));
      return;
    }
    if (ts.isCallExpression(n) && loops > 0) {
      const method = methodOf(n);
      const target = method && n.expression.expression;
      if (method && SEARCH.has(method) && !isLiteral(unwrap(target)) && !isLiteral(n.arguments[0]) && !ofItem(target)) {
        const what = short(n.expression.getText(sf));
        add('search', where, n, what, `${what}(…) inside a loop: a linear search per item, O(n·m). Build a Set or a Map once, before the loop.`);
      } else if (method && ITERATE.has(method) && !isLiteral(unwrap(target)) && !ofItem(target)) {
        const what = short(n.expression.getText(sf));
        add('nested', where, n, what, `${what}(…) inside a loop: a loop per item, O(n·m). Index the inner list by key (a Map) once, before the loop.`);
      }
    }
    if (isLoopStatement(n) && loops > 0 && !((ts.isForOfStatement(n) || ts.isForInStatement(n)) && (isLiteral(unwrap(n.expression)) || ofItem(n.expression)))) {
      const what = short(header(n, sf));
      add('nested', where, n, what, `${what} inside a loop: a loop per item, O(n·m). Index the inner list by key (a Map) once, before the loop.`);
    }
    if (ts.isAwaitExpression(n) && own > 0) {
      const awaited = unwrap(n.expression);
      const callee = ts.isCallExpression(awaited) ? short(awaited.expression.getText(sf)) : null;
      if (callee && db.test(callee)) add('n+1', where, n, callee, `await ${callee}(…) inside a loop: one database query per item (N+1). Fetch them all in one query (\`= any($1)\`, a join), then work in memory.`);
      else {
        const what = callee ?? short(awaited.getText(sf));
        add('await', where, n, what, `await ${what} inside a loop: the calls run one after the other. Start them together (Promise.all), or record why each must wait for the last.`);
      }
    }
    if (isLoopStatement(n) && !(ts.isForOfStatement(n) && n.awaitModifier)) {
      // The loop's own header runs once; its body runs once per turn.
      const inner = boundIn(n, bound);
      ts.forEachChild(n, (c) => (c === n.statement ? visit(c, loops + 1, own + 1, where, inner) : visit(c, loops, own, where, bound)));
      return;
    }
    ts.forEachChild(n, (c) => visit(c, loops, own, where, bound));
  };
  visit(sf, 0, 0, '(top)', new Set());
  return found;
}

export default async function loops(cfg, { args } = {}) {
  const found = new Map();
  const paths = cfg.loops.paths ?? cfg.sources;
  const files = sourceFiles(cfg).filter((f) => paths.some((p) => f.startsWith(p.endsWith('/') ? p : `${p}/`)));
  // The database expression is part of the index key: changing it in the config reads every file again.
  for (const items of indexed(cfg, `loops ${cfg.loops.db}`, files, (file, text) => [...costlyLoops(cfg, file, text)]).values()) for (const [id, why] of items) found.set(id, why);
  const { fresh, known } = ratchet(cfg.statePath('known-loops.json'), found, args);
  if (fresh.length) {
    console.error(`✗ Costly loops: this code grows faster than its input (O(n·m), a query or a wait per item).\n${fresh.map((p) => `  ${p}`).join('\n')}`);
    return false;
  }
  console.log(`Costly loops: ${files.length} files, ${known} known, none new.`);
  return true;
}
