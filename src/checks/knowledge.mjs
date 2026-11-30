/**
 * Knowledge registry check: a forbidden pattern of an entry found outside the entry's home fails, except the
 * debt recorded in known-knowledge.json (ratchet). Comments are ignored, so explaining a rule in a comment is fine.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';
import { sourceFiles } from '../code-index.mjs';
import { ratchet } from '../ratchet.mjs';

export async function loadKnowledge(cfg) {
  const dir = join(cfg.root, cfg.knowledge);
  if (!existsSync(dir)) return [];
  return Promise.all(readdirSync(dir).filter((f) => f.endsWith('.knowledge.mjs')).sort()
    .map(async (f) => ({ file: join(cfg.knowledge, f), ...(await import(pathToFileURL(join(dir, f)).href)).default })));
}

/** The file's code with every comment replaced by spaces (line numbers kept). */
export function codeOnly(text) {
  const scanner = ts.createScanner(ts.ScriptTarget.Latest, false, ts.LanguageVariant.JSX, text);
  let out = text;
  for (let k = scanner.scan(); k !== ts.SyntaxKind.EndOfFileToken; k = scanner.scan()) {
    if (k === ts.SyntaxKind.SingleLineCommentTrivia || k === ts.SyntaxKind.MultiLineCommentTrivia) {
      const [a, b] = [scanner.getTokenStart(), scanner.getTokenEnd()];
      out = out.slice(0, a) + out.slice(a, b).replace(/[^\n]/g, ' ') + out.slice(b);
    }
  }
  return out;
}

export default async function knowledge(cfg, { args } = {}) {
  const entries = await loadKnowledge(cfg);
  const files = sourceFiles(cfg).map((f) => ({ f, code: codeOnly(readFileSync(join(cfg.root, f), 'utf8')) }));
  const found = new Map();
  for (const e of entries) {
    for (const { f, code } of files) {
      if (e.home.includes(f)) continue;
      for (const p of e.forbidden) {
        for (const m of code.matchAll(new RegExp(p.pattern, 'g'))) {
          const line = code.slice(0, m.index).split('\n').length;
          found.set(`${e.file} :: ${p.pattern} @ ${f}`, `${f}:${line} "${m[0]}": ${p.meaning}. Use ${e.home.join(' or ')} (${e.title}).`);
        }
      }
    }
  }
  const { fresh, known } = ratchet(cfg.statePath('known-knowledge.json'), found, args);
  if (fresh.length) {
    console.error(`✗ Knowledge outside its home (${cfg.knowledge}/):\n${fresh.map((p) => `  ${p}`).join('\n')}`);
    return false;
  }
  console.log(`Knowledge: ${entries.length} entries, ${known} known items outside their home, none new.`);
  return true;
}
