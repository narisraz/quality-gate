/** Every check by name, loaded on demand. Each module's default export takes (cfg, flags) and returns true when it passes. */
export const CHECKS = {
  rules: () => import('./rules.mjs'),
  lint: () => import('./lint.mjs'),
  deps: () => import('./deps.mjs'),
  architecture: () => import('./architecture.mjs'),
  dup: () => import('./dup.mjs'),
  reuse: () => import('./reuse.mjs'),
  knowledge: () => import('./knowledge.mjs'),
  catalog: () => import('./catalog.mjs'),
  tests: () => import('./tests.mjs'),
  constants: () => import('./constants.mjs'),
  readable: () => import('./readable.mjs'),
  patterns: () => import('./patterns.mjs'),
  loops: () => import('./loops.mjs'),
  map: () => import('../map.mjs'),
};

/**
 * Runs checks in this process and returns the message of each one that fails (its errors, else its output),
 * instead of printing them: the edit hook hands them to the model. One process, so the parsed files are shared.
 */
export async function runQuiet(cfg, names) {
  const failed = [];
  for (const name of names) {
    const out = [];
    const err = [];
    const { log, error } = console;
    console.log = (...a) => out.push(a.join(' '));
    console.error = (...a) => err.push(a.join(' '));
    let ok;
    try {
      ok = await (await CHECKS[name]()).default(cfg, { args: [], quiet: true });
    } catch (e) {
      ok = false;
      err.push(`✗ ${e.message}`);
    } finally {
      Object.assign(console, { log, error });
    }
    if (!ok) failed.push((err.join('\n') || out.join('\n')).trim());
  }
  return failed;
}
