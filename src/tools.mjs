/** Runs a CLI that ships with a package, resolved from the project or from the gate itself. */
import { execFileSync } from 'node:child_process';
import { existsSync, openSync, readFileSync, readSync, closeSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

const OWN = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).dependencies ?? {};

/** A tool the gate ships with (jscpd…) is the gate's own version, whatever the project installed; a peer (eslint…) is the project's. */
export function binOf(pkg, bin, root) {
  for (const base of pkg in OWN ? [import.meta.url, join(root, 'package.json')] : [join(root, 'package.json'), import.meta.url]) {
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

/** How to start a package's CLI: with node for a script, directly for a native binary (oxlint, ast-grep once installed). */
function command(file) {
  const fd = openSync(file, 'r');
  const head = Buffer.alloc(64);
  readSync(fd, head, 0, 64, 0);
  closeSync(fd);
  const script = /\.[cm]?js$/.test(file) || /^#!.*\bnode\b/.test(head.toString('latin1').split('\n')[0]);
  return script ? [process.execPath, [file]] : [file, []];
}

/** Runs it and returns stdout; a non-zero exit still returns stdout when there is one (linters exit 1 on findings). */
export function run(pkg, args, { root, bin, quiet } = {}) {
  try {
    const [exe, pre] = command(binOf(pkg, bin, root));
    return execFileSync(exe, [...pre, ...args], { cwd: root, encoding: 'utf8', maxBuffer: 64 << 20, stdio: ['ignore', 'pipe', quiet ? 'ignore' : 'inherit'] });
  } catch (e) {
    if (e.stdout) return e.stdout;
    throw e;
  }
}

/** Same, with the output shown as it comes; returns the exit code. */
export function runShown(pkg, args, { root, bin, env } = {}) {
  const [exe, pre] = command(binOf(pkg, bin, root));
  try {
    execFileSync(exe, [...pre, ...args], { cwd: root, stdio: 'inherit', env: { ...process.env, ...env } });
    return 0;
  } catch (e) {
    return e.status ?? 1;
  }
}
