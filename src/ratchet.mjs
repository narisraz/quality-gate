/**
 * The ratchet shared by the reuse and knowledge checks: debt found once is recorded in a JSON file
 * (one id per item) and may only disappear. A new id fails the check.
 *
 *   --shrink  drop the ids that are gone from the file (the only way the file changes after creation)
 *   --init    create the file from what is found today; refused if the file already exists
 *
 * A file moved with git (staged rename) keeps its known debt: its ids follow it to the new path,
 * and the file is rewritten with the same number of ids. A move is not new debt, nor a fix.
 * A file split in the same commit (deleted, moved or kept, its parts in new files) keeps its debt the same way:
 * a known item gone from the old file follows the same item ("X @ …") found in one of the new files.
 * Only an item that disappears from its file and reappears, same name, in a file the commit adds, follows:
 * a fixed item is not carried over.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, posix, relative } from 'node:path';

/** The staged changes of the repository that holds `dir` (repository-relative paths). */
export function stagedChanges(dir) {
  const r = spawnSync('git', ['diff', '--cached', '-M', '--name-status', 'HEAD'], { cwd: dir, encoding: 'utf8' });
  const lines = r.status === 0 ? r.stdout.split('\n').filter(Boolean).map((l) => l.split('\t')) : [];
  return {
    renames: new Map(lines.filter((l) => l[0].startsWith('R')).map((l) => [l[1], l[2]])),
    /** Files that may have lost content: deleted, moved (new path), or modified (a part extracted to a new file). */
    left: new Set(lines.filter((l) => l[0] === 'D' || l[0].startsWith('R') || l[0] === 'M').map((l) => l.at(-1))),
    /** Files the commit creates: added, or the new path of a moved file. */
    added: new Set(lines.filter((l) => l[0] === 'A' || l[0].startsWith('R')).map((l) => l.at(-1))),
  };
}

/** The staged renames of the repository that holds `dir`, old path → new path (repository-relative). */
export const stagedRenames = (dir) => stagedChanges(dir).renames;

const splitId = (id) => { const i = id.lastIndexOf(' @ '); return i < 0 ? null : { what: id.slice(0, i), file: id.slice(i + 3) }; };

/** Known ids gone from a split file, each replaced by the same item found in a file the commit adds. */
export function followSplits(known, found, { left, added }) {
  const orphans = [...known].filter((id) => !found.has(id) && left.has(splitId(id)?.file));
  for (const id of orphans) {
    const { what } = splitId(id);
    const heir = [...found.keys()].find((f) => !known.has(f) && splitId(f)?.what === what && added.has(splitId(f).file));
    if (heir) { known.delete(id); known.add(heir); }
  }
  return known;
}

/** Where a relative import lands once the importer and the imported file have moved. */
function movedSpec(spec, file, renames) {
  if (!spec.startsWith('.')) return spec;
  const target = posix.normalize(posix.join(posix.dirname(file), spec));
  const ext = posix.extname(target);
  const source = [target, ...['.ts', '.tsx', '.mts'].map((e) => target.slice(0, target.length - ext.length) + e)].find((t) => renames.has(t));
  const moved = source ? renames.get(source).slice(0, -posix.extname(source).length) + ext : target;
  const rel = posix.relative(posix.dirname(renames.get(file) ?? file), moved);
  return rel.startsWith('.') ? rel : `./${rel}`;
}

/** An id with every path it names moved along its rename (paths end an id or are followed by `:`). */
export function followRenames(id, renames) {
  if (!renames.size) return id;
  const imp = /^import (\S+) @ (\S+)$/.exec(id);
  if (imp) return `import ${movedSpec(imp[1], imp[2], renames)} @ ${renames.get(imp[2]) ?? imp[2]}`;
  return id.replace(/(^|[\s@|])([^\s@|:]+)(?=$|[\s|:])/g, (m, before, path) => before + (renames.get(path) ?? path));
}

export function ratchet(path, found, args = process.argv) {
  if (args.includes('--init')) {
    if (existsSync(path)) throw new Error(`${path} exists: a baseline is created once, then it can only shrink (--shrink).`);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, JSON.stringify([...found.keys()].sort(), null, 2) + '\n');
    console.log(`Baseline created: ${found.size} known items in ${relative(process.cwd(), path)}.`);
  }
  const recorded = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : [];
  const changes = recorded.length ? stagedChanges(dirname(path)) : { renames: new Map(), left: new Set(), added: new Set() };
  const { renames } = changes;
  const known = followSplits(new Set(recorded.map((id) => followRenames(id, renames))), found, changes);
  if (recorded.some((id) => !known.has(id))) {
    writeFileSync(path, JSON.stringify([...known].sort(), null, 2) + '\n');
    console.log(`Baseline: known items follow the moved or split files in ${relative(process.cwd(), path)} (stage the file).`);
  }
  const fresh = [...found].filter(([id]) => !known.has(id));
  const gone = [...known].filter((id) => !found.has(id));
  if (args.includes('--shrink') && gone.length) {
    writeFileSync(path, JSON.stringify([...known].filter((id) => found.has(id)).sort(), null, 2) + '\n');
    console.log(`Baseline: ${known.size} → ${known.size - gone.length} known items in ${relative(process.cwd(), path)}.`);
  } else if (gone.length) console.log(`${gone.length} known items were fixed: run with --shrink to lock the gain in.`);
  return { fresh: fresh.map(([, why]) => why), known: known.size - gone.length };
}
