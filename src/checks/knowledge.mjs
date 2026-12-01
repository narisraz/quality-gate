/**
 * Knowledge registry check: a forbidden pattern of an entry found outside the entry's home fails, except the
 * debt recorded in known-knowledge.json (ratchet). Comments are ignored, so explaining a rule in a comment is fine.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';
import { indexed, sourceFiles } from '../code-index.mjs';
import { ratchet } from '../ratchet.mjs';

export async function loadKnowledge(cfg) {
  const dir = join(cfg.root, cfg.knowledge);
  if (!existsSync(dir)) return [];
  return Promise.all(readdirSync(dir).filter((f) => f.endsWith('.knowledge.mjs')).sort()
    .map(async (f) => ({ file: join(cfg.knowledge, f), ...(await import(pathToFileURL(join(dir, f)).href)).default })));
}

/** Where the comments of a file are: [start, end] offsets. */
function commentRanges(text) {
  const scanner = ts.createScanner(ts.ScriptTarget.Latest, false, ts.LanguageVariant.JSX, text);
  const ranges = [];
  for (let k = scanner.scan(); k !== ts.SyntaxKind.EndOfFileToken; k = scanner.scan()) {
    if (k === ts.SyntaxKind.SingleLineCommentTrivia || k === ts.SyntaxKind.MultiLineCommentTrivia) ranges.push([scanner.getTokenStart(), scanner.getTokenEnd()]);
  }
  return ranges;
}

/** The text with those ranges replaced by spaces (line numbers kept). */
function blank(text, ranges) {
  const parts = [];
  let at = 0;
  for (const [a, b] of ranges) { parts.push(text.slice(at, a), text.slice(a, b).replace(/[^\n]/g, ' ')); at = b; }
  parts.push(text.slice(at));
  return parts.join('');
}

export default async function knowledge(cfg, { args } = {}) {
  const entries = await loadKnowledge(cfg);
  const files = [...indexed(cfg, 'comments', sourceFiles(cfg), (_, text) => commentRanges(text))].map(([f, ranges]) => ({ f, code: blank(readFileSync(join(cfg.root, f), 'utf8'), ranges) }));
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
