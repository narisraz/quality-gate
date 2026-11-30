/**
 * Claude Code hooks (`.claude/settings.json` of the project), so the model knows what to do while it codes:
 *
 *   quality-gate hook session-start   prints the senior's routine into the session's context
 *   quality-gate hook after-edit      after each file written: runs the fast structural checks and, on a problem,
 *                                     exits 2 so Claude Code hands the message back to the model right away
 */
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { relative } from 'node:path';

const ROUTINE = (cfg) => `This project uses quality-gate. Work like a senior developer, in this order:

1. Look for what exists: run \`npx quality-gate context "<the request in a few words>"\` and read what it lists
   (validated rules, declared knowledge, existing code). Reuse; say "nothing existing" only if it is empty.
2. Classify the request: a change to an existing rule, a new rule, or no rule (a screen, a wording).
   A rule that changes or appears is shown to the human and validated BEFORE any code is written.
3. Write or update the test first${cfg.tests?.core?.length ? ` (changes to ${cfg.tests.core.join(', ')} need one)` : ''}, then the code.
4. Refactor: bring duplicated knowledge to its home (${cfg.knowledge}/), import instead of copying.
   Product constants (rates, limits, formats) live in the home of a knowledge entry.
After each file you write, the fast checks run and tell you at once if you duplicated something.
Never raise a baseline to make a check pass: fix the code.`;

export default async function hook(cfg, which) {
  if (which === 'session-start') {
    console.log(ROUTINE(cfg));
    return true;
  }
  if (which === 'after-edit') {
    let file = '';
    try { file = JSON.parse(readFileSync(0, 'utf8'))?.tool_input?.file_path ?? ''; } catch { /* no input */ }
    if (file && !/\.(tsx?|mjs|cjs|jsx?)$/.test(file)) return true;
    const checks = (cfg.hook ?? ['reuse', 'knowledge', 'constants']).filter((c) => cfg.checks.includes(c));
    const failed = [];
    for (const c of checks) {
      const r = spawnSync(process.execPath, [new URL('./cli.mjs', import.meta.url).pathname, c], { cwd: cfg.root, encoding: 'utf8' });
      if (r.status !== 0) failed.push(r.stderr.trim() || r.stdout.trim());
    }
    if (!failed.length) return true;
    const where = file ? ` after writing ${relative(cfg.root, file)}` : '';
    process.stderr.write(`quality-gate${where}:\n${failed.join('\n')}\nFix it now (import the existing code, or move the knowledge to its home) before going on.\n`);
    process.exit(2);
  }
  throw new Error('Usage: quality-gate hook session-start | after-edit');
}
