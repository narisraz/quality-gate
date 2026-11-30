/**
 * The ratchet shared by the reuse and knowledge checks: debt found once is recorded in a JSON file
 * (one id per item) and may only disappear. A new id fails the check.
 *
 *   --shrink  drop the ids that are gone from the file (the only way the file changes after creation)
 *   --init    create the file from what is found today; refused if the file already exists
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, relative } from 'node:path';

export function ratchet(path, found, args = process.argv) {
  if (args.includes('--init')) {
    if (existsSync(path)) throw new Error(`${path} exists: a baseline is created once, then it can only shrink (--shrink).`);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, JSON.stringify([...found.keys()].sort(), null, 2) + '\n');
    console.log(`Baseline created: ${found.size} known items in ${relative(process.cwd(), path)}.`);
  }
  const known = new Set(existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : []);
  const fresh = [...found].filter(([id]) => !known.has(id));
  const gone = [...known].filter((id) => !found.has(id));
  if (args.includes('--shrink') && gone.length) {
    writeFileSync(path, JSON.stringify([...known].filter((id) => found.has(id)).sort(), null, 2) + '\n');
    console.log(`Baseline: ${known.size} → ${known.size - gone.length} known items in ${relative(process.cwd(), path)}.`);
  } else if (gone.length) console.log(`${gone.length} known items were fixed: run with --shrink to lock the gain in.`);
  return { fresh: fresh.map(([, why]) => why), known: known.size - gone.length };
}
