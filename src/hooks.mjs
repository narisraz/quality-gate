/**
 * Claude Code hooks (`.claude/settings.json` of the project), so the model knows what to do while it codes:
 *
 *   quality-gate hook session-start   prints the senior's routine into the session's context
 *   quality-gate hook before-edit     before each file written: refuses a write that skips a step of the task (task.mjs)
 *   quality-gate hook after-edit      after each file written: runs the fast structural checks and, on a problem,
 *                                     exits 2 so Claude Code hands the message back to the model right away; hands
 *                                     the model the client's new remarks on the code (live view)
 *   quality-gate hook after-shell     after each shell command (Bash): what it wrote goes through the same gate as an edit
 *                                     (a shell write skips the edit hooks); exits 2 on a problem
 *   quality-gate hook stop            (Stop) keeps the model from stopping while a remark of the client has no reply
 */
import { readFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { routine } from './routine.mjs';
import { afterShell, beforeWrite, openQuestions, openRemarks, readTask, remarkLine, sendWrite, step, syncAnswers, syncRemarks, waiting, writeChecks } from './task.mjs';
import { emit, liveOf } from './live.mjs';
import { recordHook } from './harness.mjs';

/** What Claude Code hands the hook on stdin (the session, the tool and its input), or {}. */
export function hookInput() {
  if (process.stdin.isTTY) return {};
  try { return JSON.parse(readFileSync(0, 'utf8')) ?? {}; } catch { return {}; }
}

export default async function hook(cfg, which, input = hookInput()) {
  recordHook(cfg, input);
  if (which === 'session-start') {
    console.log(`${routine(cfg)}\n\nCurrent task step: ${step(cfg).name}. ${step(cfg).next}`);
    return true;
  }
  if (which === 'before-edit') {
    const file = input.tool_input?.file_path ?? '';
    if (!file) return true;
    await syncAnswers(cfg);
    const refused = beforeWrite(cfg, resolve(cfg.root, file));
    if (!refused) return true;
    await emit(cfg, readTask(cfg), { type: 'refused', file: relative(cfg.root, resolve(cfg.root, file)), text: refused });
    process.stderr.write(`quality-gate refused this write: ${refused}\n`);
    process.exit(2);
  }
  if (which === 'after-edit') {
    const file = input.tool_input?.file_path ?? '';
    const task = readTask(cfg);
    if (file && task) {
      const rel = relative(cfg.root, resolve(cfg.root, file));
      if (!rel.startsWith('..') && !rel.startsWith('.quality/')) await sendWrite(cfg, task, rel);
    }
    const fresh = task ? await syncRemarks(cfg, task) : [];
    const told = fresh.length ? `The client just commented your code on the live view:\n${fresh.map((r) => `  ${remarkLine(r)}`).join('\n')}\nRead those lines, change the code if they ask, then answer each: npx quality-gate task reply <n> "<…>"` : '';
    const tell = () => { if (told) console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: told } })); return true; };
    if (file && !/\.(tsx?|mjs|cjs|jsx?)$/.test(file)) return tell();
    const failed = await writeChecks(cfg);
    if (!failed.length) return tell();
    const where = file ? ` after writing ${relative(cfg.root, file)}` : '';
    process.stderr.write(`quality-gate${where}:\n${failed.join('\n')}\nFix it now (import the existing code, or move the knowledge to its home) before going on.\n${told ? `\n${told}\n` : ''}`);
    process.exit(2);
  }
  if (which === 'after-shell') {
    const { refusals, checks, files } = await afterShell(cfg);
    if (refusals.length) {
      process.stderr.write(`quality-gate after a shell command:\n${refusals.join('\n')}\nUndo it (git checkout -- <file>), then write it again once the step allows it.\n`);
      process.exit(2);
    }
    if (!checks.length) return true;
    process.stderr.write(`quality-gate, files written by a shell command: ${files.join(', ') || 'see below'}\n${checks.join('\n')}\nFix it now (import the existing code, or move the knowledge to its home) before going on.\n`);
    process.exit(2);
  }
  if (which === 'stop') {
    const task = readTask(cfg);
    if (!task) return true;
    await syncRemarks(cfg, task);
    const open = openRemarks(task);
    if (!open.length) {
      // A question open on the live view: nothing brings the agent back on the answer unless a wait runs.
      await syncAnswers(cfg, task);
      const asked = openQuestions(task);
      if (!liveOf(cfg) || !asked.length || waiting(cfg)) return true;
      console.log(JSON.stringify({ decision: 'block', reason: `The client has not answered yet on the live view:\n${asked.map((q) => `  #${q.n} ${q.question}`).join('\n')}\nNothing brings you back when they answer unless a wait runs: start it in the background (a background shell command, with a long timeout), then you may stop: npx quality-gate task wait 120\nIt ends as soon as they answer, which wakes you with their answer. Tell the client in one line what you are waiting for.` }));
      return true;
    }
    console.log(JSON.stringify({ decision: 'block', reason: `The client commented your code on the live view and is waiting for your reply:\n${open.map((r) => `  ${remarkLine(r)}`).join('\n')}\nRead those lines, change the code if they ask, then answer each: npx quality-gate task reply <n> "<…>"` }));
    return true;
  }
  throw new Error('Usage: quality-gate hook session-start | before-edit | after-edit | after-shell | stop');
}
