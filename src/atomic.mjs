import { renameSync, writeFileSync } from 'node:fs';

/**
 * Writes a file aside, then renames it in place: hooks of parallel edits run at the same time, and one of them must
 * never read a file another is half-way through writing.
 */
export function writeAtomic(file, text) {
  const aside = `${file}.${process.pid}.tmp`;
  writeFileSync(aside, text);
  renameSync(aside, file);
}
