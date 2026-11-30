/** Runs a CLI that ships with a package, resolved from the project first, then from the gate itself. */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

export function binOf(pkg, bin, root) {
  for (const base of [join(root, 'package.json'), import.meta.url]) {
    // Packages with an "exports" map may hide their package.json from require.resolve: look for it directly.
    for (const dir of createRequire(base).resolve.paths(pkg) ?? []) {
      const manifest = join(dir, pkg, 'package.json');
      if (!existsSync(manifest)) continue;
      const { bin: bins } = JSON.parse(readFileSync(manifest, 'utf8'));
      const rel = typeof bins === 'string' ? bins : bins?.[bin ?? pkg];
      if (rel) return join(dirname(manifest), rel);
    }
  }
  throw new Error(`${pkg} is not installed: add it to the project's devDependencies.`);
}

/** Runs it and returns stdout; a non-zero exit still returns stdout when there is one (linters exit 1 on findings). */
export function run(pkg, args, { root, bin, quiet } = {}) {
  try {
    return execFileSync(process.execPath, [binOf(pkg, bin, root), ...args], { cwd: root, encoding: 'utf8', maxBuffer: 64 << 20, stdio: ['ignore', 'pipe', quiet ? 'ignore' : 'inherit'] });
  } catch (e) {
    if (e.stdout) return e.stdout;
    throw e;
  }
}

/** Same, with the output shown as it comes; returns the exit code. */
export function runShown(pkg, args, { root, bin, env } = {}) {
  const file = binOf(pkg, bin, root);
  try {
    execFileSync(process.execPath, [file, ...args], { cwd: root, stdio: 'inherit', env: { ...process.env, ...env } });
    return 0;
  } catch (e) {
    return e.status ?? 1;
  }
}
