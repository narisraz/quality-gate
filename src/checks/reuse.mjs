/**
 * Reuse checks on the parsed code, with a ratchet (known-reuse.json):
 *  - one name, one definition: a top-level function name may be defined in one file only.
 *    Short copies (one-liners such as `capitalize`) are invisible to jscpd; this sees them.
 *  - same shape: two functions or class methods with the same structure once names, literals and types are blanked out
 *    are the same code under different names.
 * Fix: move the function to its home (a shared package) and import it.
 */
import { declarations } from '../code-index.mjs';
import { ratchet } from '../ratchet.mjs';

const groupBy = (items, key) => items.reduce((m, x) => m.set(key(x), [...(m.get(key(x)) ?? []), x]), new Map());
const where = (d) => `${d.file}:${d.line}`;

export default function reuse(cfg, { args } = {}) {
  const { sameNameAllowed, minShapeSize } = cfg.reuse;
  const all = declarations(cfg);
  const functions = all.filter((d) => d.kind === 'function');
  const withShape = all.filter((d) => d.kind === 'function' || d.kind === 'method');
  const found = new Map();
  let sameName = 0;
  let sameShape = 0;
  for (const [name, defs] of groupBy(functions, (d) => d.name)) {
    if (sameNameAllowed.includes(name) || new Set(defs.map((d) => d.file)).size < 2) continue;
    sameName += 1;
    const versions = new Set(defs.map((d) => d.shape.hash)).size;
    for (const d of defs) found.set(`name ${name} @ ${d.file}`, `\`${name}\` is defined in ${defs.length} files (${versions} different versions): ${defs.map(where).join(', ')}`);
  }
  for (const defs of groupBy(withShape.filter((d) => d.shape.size >= minShapeSize), (d) => d.shape.hash).values()) {
    if (defs.length < 2) continue;
    sameShape += 1;
    for (const d of defs) found.set(`shape ${d.name} @ ${d.file}`, `same code under ${defs.length} names: ${defs.map((x) => `${x.name} (${where(x)})`).join(', ')}`);
  }
  const { fresh, known } = ratchet(cfg.statePath('known-reuse.json'), found, args);
  if (fresh.length) {
    console.error(`✗ Reuse: this code already exists. Import it from its home instead of writing it again.\n${[...new Set(fresh)].map((p) => `  ${p}`).join('\n')}`);
    return false;
  }
  console.log(`Reuse: ${functions.length} functions and ${withShape.length - functions.length} methods, ${sameName} names defined twice or more, ${sameShape} shapes repeated (${known} known items, none new).`);
  return true;
}
