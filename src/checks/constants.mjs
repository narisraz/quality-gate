/**
 * Product knowledge does not appear silently. A top-level constant holding a bare value — a number other than
 * -1, 0, 1, 2, or a regular expression — is a piece of knowledge (a rate, a limit, a format). A new one must live
 * in the home file of a knowledge entry (`knowledge/`), so it is declared and validated; existing ones are recorded
 * in known-constants.json (ratchet). `constants.paths` limits the check to where product knowledge lives
 * (layout sizes in UI code are not product knowledge).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { sourceFiles } from '../code-index.mjs';
import { ratchet } from '../ratchet.mjs';
import { loadKnowledge } from './knowledge.mjs';

const TRIVIAL = new Set(['-1', '0', '1', '2']);

function bareValue(init, sf) {
  let n = init;
  while (n && (ts.isAsExpression(n) || ts.isParenthesizedExpression(n) || ts.isSatisfiesExpression?.(n))) n = n.expression;
  if (!n) return null;
  const text = n.getText(sf).replace(/_/g, '');
  if (ts.isRegularExpressionLiteral(n)) return text;
  if (ts.isNumericLiteral(n) || (ts.isPrefixUnaryExpression(n) && ts.isNumericLiteral(n.operand))) return TRIVIAL.has(text) ? null : text;
  if (ts.isBinaryExpression(n) && numericOnly(n)) return text; // 24 * 3600 * 1000
  return null;
}

const numericOnly = (n) => (ts.isParenthesizedExpression(n) ? numericOnly(n.expression)
  : ts.isBinaryExpression(n) ? numericOnly(n.left) && numericOnly(n.right) : ts.isNumericLiteral(n));

export default async function constants(cfg, { args } = {}) {
  const homes = new Set((await loadKnowledge(cfg)).flatMap((k) => k.home));
  const found = new Map();
  let total = 0;
  const paths = cfg.constants?.paths ?? cfg.sources;
  const inScope = (f) => paths.some((p) => f.startsWith(p.endsWith('/') ? p : `${p}/`));
  for (const file of sourceFiles(cfg).filter(inScope)) {
    const sf = ts.createSourceFile(file, readFileSync(join(cfg.root, file), 'utf8'), ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    for (const st of sf.statements) {
      if (!ts.isVariableStatement(st)) continue;
      for (const d of st.declarationList.declarations) {
        const value = d.initializer && ts.isIdentifier(d.name) ? bareValue(d.initializer, sf) : null;
        if (!value) continue;
        total += 1;
        if (homes.has(file)) continue;
        const line = sf.getLineAndCharacterOfPosition(d.getStart(sf)).line + 1;
        found.set(`const ${d.name.text} @ ${file}`, `${file}:${line} ${d.name.text} = ${value}`);
      }
    }
  }
  const { fresh, known } = ratchet(cfg.statePath('known-constants.json'), found, args);
  if (fresh.length) {
    console.error(`✗ New product constant outside a declared home. If it is product knowledge (a rate, a limit, a format),\n  declare it in ${cfg.knowledge}/ with this file as its home and have it validated; otherwise import the existing one.\n${fresh.map((p) => `  ${p}`).join('\n')}`);
    return false;
  }
  console.log(`Constants: ${total} bare-value constants, ${known} known outside a declared home, none new.`);
  return true;
}
