/**
 * The checks of `task done`, run early: at each green, so the refactor fixes them while the code is fresh instead
 * of finding them all at the end. Never blocks green; done still decides.
 *
 *   - the refactor checks (lint limits, dependencies, copies, reuse, knowledge, constants, map): a few seconds;
 *   - with `tests.coverage.focus` (a coverage command with `{tests}`), the added core lines no test of this task runs.
 */
import { refactorProblems, uncoveredLines } from './tdd.mjs';

export function earlyProblems(cfg, task) {
  const problems = refactorProblems(cfg);
  let lines = [];
  try { lines = uncoveredLines(cfg, task, { focus: true }); } catch (e) { problems.push(e.message); }
  if (lines.length) problems.push(`Production code no test of this task runs (nobody asked for it): remove it, or write the failing test that asks for it.\n  ${lines.join('\n  ')}`);
  return problems;
}
