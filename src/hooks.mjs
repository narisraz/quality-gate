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
import { routine } from './routine.mjs';
import { beforeWrite, isTestFile, readTask, step, syncAnswers } from './task.mjs';
import { changedFiles, emit, fileDiff } from './live.mjs';

export default async function hook(cfg, which) {
  if (which === 'session-start') {
    console.log(`${routine(cfg)}\n\nCurrent task step: ${step(cfg).name}. ${step(cfg).next}`);
    return true;
  }
  if (which === 'before-edit') {
    let file = '';
    try { file = JSON.parse(readFileSync(0, 'utf8'))?.tool_input?.file_path ?? ''; } catch { /* no input */ }
    if (!file) return true;
    await syncAnswers(cfg);
    const refused = beforeWrite(cfg, resolve(cfg.root, file));
    if (!refused) return true;
    await emit(cfg, readTask(cfg), { type: 'refused', file: relative(cfg.root, resolve(cfg.root, file)), text: refused });
    process.stderr.write(`quality-gate refused this write: ${refused}\n`);
    process.exit(2);
  }
  if (which === 'after-edit') {
    let file = '';
    try { file = JSON.parse(readFileSync(0, 'utf8'))?.tool_input?.file_path ?? ''; } catch { /* no input */ }
    const task = readTask(cfg);
    if (file && task) {
      const rel = relative(cfg.root, resolve(cfg.root, file));
      if (!rel.startsWith('..') && !rel.startsWith('.quality/')) await emit(cfg, task, { type: 'write', file: rel, step: step(cfg, task).name, diff: fileDiff(cfg, task.base, rel), files: changedFiles(cfg, task.base), data: { test: isTestFile(cfg, rel) } });
    }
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
