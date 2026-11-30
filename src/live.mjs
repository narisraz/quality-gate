/**
 * Live follow-up, pair-programming style: the task steps and each file written are sent to a server the client
 * watches (equipe-agents /suivi), and the client's answers to `task ask` come back from it. With live on, the agent
 * cannot answer its own questions.
 *
 *   QUALITY_GATE_LIVE_URL    the server (or "live": { "url" } in quality.config.json)
 *   QUALITY_GATE_LIVE_TOKEN  an agent token of the project on that server (never committed)
 *
 * Sending never blocks the work: a short timeout, and a failure is ignored.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { addedLines } from './tdd.mjs';

const TIMEOUT_MS = 1500;
const MAX_LINES = 400;

export function liveOf(cfg) {
  const url = process.env.QUALITY_GATE_LIVE_URL ?? cfg.live?.url;
  const token = process.env.QUALITY_GATE_LIVE_TOKEN;
  return url && token ? { url: url.replace(/\/$/, ''), token } : null;
}

const headers = (live) => ({ authorization: `Bearer ${live.token}`, 'content-type': 'application/json' });

/** Sends one event of the task; never throws. */
export async function emit(cfg, task, event) {
  const live = liveOf(cfg);
  if (!live || !task) return;
  try {
    await fetch(`${live.url}/live/events`, {
      method: 'POST',
      headers: headers(live),
      body: JSON.stringify({ task: task.startedAt, request: task.request, ...event }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch { /* the live view is a convenience: the work goes on */ }
}

/** The client's answers to this task's questions, or null when they cannot be read. */
export async function fetchAnswers(cfg, task) {
  const live = liveOf(cfg);
  if (!live || !task) return null;
  try {
    const r = await fetch(`${live.url}/live/answers?task=${encodeURIComponent(task.startedAt)}`, { headers: headers(live), signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!r.ok) return null;
    return (await r.json()).answers ?? [];
  } catch { return null; }
}

/** The lines of a file added since the task started, with their text (capped: a live view, not a diff tool). */
export function addedLinesWithText(cfg, base, file) {
  const path = join(cfg.root, file);
  if (!existsSync(path)) return [];
  const text = readFileSync(path, 'utf8').split('\n');
  return addedLines(cfg, base, file).filter((n) => n <= text.length).slice(0, MAX_LINES).map((n) => ({ n, text: text[n - 1] }));
}
