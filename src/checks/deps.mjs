/** Architecture: dependency-cruiser with the project's rules; known violations (known-violations.json) are tolerated. */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { runShown } from '../tools.mjs';

export default function deps(cfg) {
  if (!existsSync(join(cfg.root, cfg.deps.config))) {
    console.log(`Architecture: skipped (no ${cfg.deps.config}).`);
    return true;
  }
  const known = cfg.statePath('known-violations.json');
  const args = [...(cfg.deps.paths ?? cfg.sources), '--config', cfg.deps.config, ...(existsSync(known) ? ['--ignore-known', known] : [])];
  return runShown('dependency-cruiser', args, { root: cfg.root, bin: 'depcruise' }) === 0;
}
