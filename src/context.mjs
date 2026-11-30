/**
 * `quality-gate context "<request>"`: what already exists on a subject, before writing anything — the first
 * step of the senior's routine. Searches existing helpers (with their doc line), knowledge entries and
 * validated rules, by words of the request (accents and case ignored, word starts matched: "facture" finds
 * "factures", "facturer").
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { declarations } from './code-index.mjs';
import { loadKnowledge } from './checks/knowledge.mjs';
import { readLock, ruleFiles } from './checks/rules.mjs';

const fold = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
/** "ajouterJours" → "ajouter jours"; "date-du-jour.ts" → "date du jour ts" */
const words = (s) => fold(s.replace(/([a-z])([A-Z])/g, '$1 $2')).split(/[^a-z0-9]+/).filter((w) => w.length >= 3);
const stem = (w) => w.slice(0, Math.max(4, Math.min(w.length, 6)));
const STOP = new Set(['les', 'des', 'une', 'pour', 'avec', 'dans', 'sur', 'qui', 'que', 'est', 'par', 'the', 'and', 'for', 'with', 'from', 'add', 'ajouter', 'faire', 'nouveau', 'nouvelle']);

function scorer(query) {
  const q = [...new Set(words(query).filter((w) => !STOP.has(w)).map(stem))];
  return (text) => {
    const ws = words(text);
    return q.reduce((n, s) => n + (ws.some((w) => w.startsWith(s)) ? 1 : 0), 0);
  };
}

export default async function context(cfg, request, { limit = 12 } = {}) {
  if (!request) throw new Error('Usage: quality-gate context "<what you are about to build or change>"');
  const score = scorer(request);
  // Ties: shared packages before apps, functions before types (what to import comes first).
  const rank = (r) => r.score * 4 + (r.file?.startsWith('packages/') ? 2 : 0) + (r.kind === 'function' ? 1 : 0);
  const top = (rows) => rows.filter((r) => r.score > 0).sort((a, b) => rank(b) - rank(a)).slice(0, limit);

  const lock = readLock(cfg);
  const rules = top(ruleFiles(cfg).flatMap((file) => {
    const text = readFileSync(join(cfg.root, file), 'utf8');
    return [...text.matchAll(/(?:rule|knowledge)\(\s*'((?:[^'\\]|\\.)*)'/g)].map((m) => ({ file, title: m[1], score: score(`${m[1]} ${file}`) * 2 }));
  }));
  const knowledge = top((await loadKnowledge(cfg)).map((k) => ({ ...k, score: score(`${k.title} ${k.why} ${k.home.join(' ')}`) * 2 })));
  const helpers = top(declarations(cfg)
    .filter((d) => d.exported && (d.kind === 'function' || d.kind === 'value' || d.kind === 'type'))
    .map((d) => ({ ...d, score: score(`${d.name} ${d.doc} ${d.file}`) })));

  const out = [`What already exists for: "${request}"`, ''];
  out.push(`Rules (${rules.length}) — a change here is validated by a human before the code:`);
  for (const r of rules) out.push(`  - ${r.title}  [${r.file}, ${lock[r.file] ? `validated by ${lock[r.file].validatedBy}` : 'not validated yet'}]`);
  out.push('', `Knowledge (${knowledge.length}) — use its home, never rewrite it:`);
  for (const k of knowledge) out.push(`  - ${k.title} → ${k.home.join(', ')}`);
  out.push('', `Code (${helpers.length}) — import before writing:`);
  for (const d of helpers) out.push(`  - ${d.name} (${d.kind}) ${d.file}:${d.line}${d.doc ? ` — ${d.doc}` : ''}`);
  if (!rules.length && !knowledge.length && !helpers.length) out.push('', 'Nothing found: say so in your plan ("nothing existing"), then decide where the new code lives.');
  console.log(out.join('\n'));
  return true;
}
