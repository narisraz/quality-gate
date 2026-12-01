/**
 * Tests a human can read. Each test (`it`, `test`, and their `.each`, `.only`, `.skip` forms) is one behaviour,
 * named by a sentence that says it (at least `readable.minWords` words) and short (at most `readable.maxLines`
 * lines in its body): setup goes into named helpers with the words of the business. Existing debt is recorded in
 * known-unreadable-tests.json (ratchet).
 */
import ts from 'typescript';
import { indexed, parseFile, testFiles } from '../code-index.mjs';
import { ratchet } from '../ratchet.mjs';

const TEST_CALLS = new Set(['it', 'test']);

/** `it(…)`, `it.only(…)`, `it.each(…)(…)`: the name of the test function called, or null. */
function testCallee(expr) {
  if (ts.isCallExpression(expr)) return testCallee(expr.expression); // it.each(table)(…)
  if (ts.isPropertyAccessExpression(expr)) return testCallee(expr.expression);
  return ts.isIdentifier(expr) && TEST_CALLS.has(expr.text) ? expr.text : null;
}

/** Lines of a test body: what lies between its braces, or 1 for an expression body. */
function bodyLines(fn, sf) {
  if (!ts.isBlock(fn.body)) return 1;
  const line = (pos) => sf.getLineAndCharacterOfPosition(pos).line;
  return Math.max(1, line(fn.body.getEnd()) - line(fn.body.getStart(sf)) - 1);
}

/** Words of a test name, placeholders such as %d or $name left out. */
const words = (title) => title.replace(/%[a-z#%]|\$[\w.]+/gi, ' ').split(/\s+/).filter((w) => /\p{L}/u.test(w)).length;

export function unreadableTests(cfg, file, text) {
  const { maxLines, minWords } = cfg.readable;
  const sf = parseFile(cfg.root, file, text);
  const found = new Map();
  const visit = (n) => {
    if (ts.isCallExpression(n) && testCallee(n.expression)) {
      const [name, fn] = n.arguments;
      if (name && fn && (ts.isStringLiteral(name) || ts.isNoSubstitutionTemplateLiteral(name)) && (ts.isArrowFunction(fn) || ts.isFunctionExpression(fn))) {
        const at = `${file}:${sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1} "${name.text}"`;
        if (words(name.text) < minWords) found.set(`name: ${file} > ${name.text}`, `${at}: name it with a sentence that says the behaviour (${minWords} words or more)`);
        const lines = bodyLines(fn, sf);
        if (lines > maxLines) found.set(`long: ${file} > ${name.text}`, `${at}: ${lines} lines, at most ${maxLines}: one behaviour per test, setup in named helpers with the words of the business`);
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return found;
}

export default async function readable(cfg, { args } = {}) {
  const found = new Map();
  const files = testFiles(cfg);
  // The thresholds are part of the index key: changing them in the config reads every test again.
  const kind = `readable ${cfg.readable.maxLines} ${cfg.readable.minWords}`;
  for (const items of indexed(cfg, kind, files, (file, text) => [...unreadableTests(cfg, file, text)]).values()) for (const [id, why] of items) found.set(id, why);
  const { fresh, known } = ratchet(cfg.statePath('known-unreadable-tests.json'), found, args);
  if (fresh.length) {
    console.error(`✗ A test a human cannot read at a glance. Each test is one behaviour, named by a sentence, short;\n  setup and long inputs go into helpers named with the words of the business, expected amounts are explained.\n${fresh.map((p) => `  ${p}`).join('\n')}`);
    return false;
  }
  console.log(`Readable tests: ${files.length} test files, ${known} known tests to rewrite, none new.`);
  return true;
}
