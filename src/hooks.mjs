/**
 * Claude Code hooks (`.claude/settings.json` of the project), so the model knows what to do while it codes:
 *
 *   quality-gate hook session-start   prints the senior's routine into the session's context
 *   quality-gate hook before-edit     before each file written: refuses a write that skips a step of the task (task.mjs)
 *   quality-gate hook after-edit      after each file written: runs the fast structural checks and, on a problem,
 *                                     exits 2 so Claude Code hands the message back to the model right away
 */
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { beforeWrite, step } from './task.mjs';

const ROUTINE = (cfg) => `This project uses quality-gate and works the agile way: you are the developer, the person who
launched you is the client. Talk to them: ask when the need or its acceptance is unclear, show them each
small piece when it is done. A question for them: \`npx quality-gate task ask "<question>"\`, ask it, then record
their answer with \`npx quality-gate task answer <n> "<answer>"\`. Fast, reliable delivery in small tasks. Work like a senior developer, in this order:

1. Start the task: \`npx quality-gate task start "<the request in a few words>"\`. It lists what exists
   (validated rules, declared knowledge, existing code). Reuse it.
2. Classify it: \`npx quality-gate task classify <rule-change|new-rule|no-rule> --existing "<what you reuse>" --accept "<how the client checks it>"\`.
   A rule that changes or appears is written first and validated by the human BEFORE any code.
3. TDD, one small step at a time: write a failing test, prove it with \`npx quality-gate task red\`, write the
   MINIMUM production code that makes it pass, then \`npx quality-gate task green\`. More behaviour = a new
   failing test first. Never write production code that no test asks for: closing the task refuses added
   lines that no test runs${cfg.tests?.core?.length ? ` (core code: ${cfg.tests.core.join(', ')})` : ''}.
4. Refactor while green: bring duplicated knowledge to its home (${cfg.knowledge}/), import instead of copying.
   Product constants (rates, limits, formats) live in the home of a knowledge entry.
After each file you write, the fast checks run and tell you at once if you duplicated something.
Never raise a baseline to make a check pass: fix the code. Close the task with
\`npx quality-gate task done --refactored "<what you changed>"\`, show the client its summary, then commit.
These steps are enforced: a write that skips one is refused with what to do instead.`;

export default async function hook(cfg, which) {
  if (which === 'session-start') {
    console.log(`${ROUTINE(cfg)}\n\nCurrent task step: ${step(cfg).name}. ${step(cfg).next}`);
    return true;
  }
  if (which === 'before-edit') {
    let file = '';
    try { file = JSON.parse(readFileSync(0, 'utf8'))?.tool_input?.file_path ?? ''; } catch { /* no input */ }
    if (!file) return true;
    const refused = beforeWrite(cfg, resolve(cfg.root, file));
    if (!refused) return true;
    process.stderr.write(`quality-gate refused this write: ${refused}\n`);
    process.exit(2);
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
  throw new Error('Usage: quality-gate hook session-start | before-edit | after-edit');
}
