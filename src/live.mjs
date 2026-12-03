/**
 * Live follow-up, pair-programming style: the task steps and each file written (its diff, and every file the task changed) are sent to a server the client
 * watches (equipe-agents /suivi), and the client's answers to `task ask` come back from it. With live on, the agent
 * cannot answer its own questions.
 *
 *   QUALITY_GATE_LIVE_URL    the server (or "live": { "url" } in quality.config.json)
 *   QUALITY_GATE_LIVE_TOKEN  an agent token on that server (never committed); one token serves all your repositories,
 *                            each task carries its repository ("repo" in quality.config.json, else the origin remote)
 *
 * Sending never blocks the work: a short timeout, and a failure is ignored.
 */
import { existsSync, readFileSync } from 'node:fs';
import { hostname, platform } from 'node:os';
import { join } from 'node:path';
import { git } from './tdd.mjs';

const TIMEOUT_MS = 1500;
const MAX_LINES = 400;
/** The whole file for the side-by-side view (every line as context). */
export const FULL = { context: 100_000, max: 4000 };
const MAX_FILES = 200;

export function liveOf(cfg) {
  const url = process.env.QUALITY_GATE_LIVE_URL ?? cfg.live?.url;
  const token = process.env.QUALITY_GATE_LIVE_TOKEN;
  return url && token ? { url: url.replace(/\/$/, ''), token } : null;
}

const headers = (live) => ({ authorization: `Bearer ${live.token}`, 'content-type': 'application/json' });

/** A task's id on the live view: its start time and a random suffix, so parallel sessions never mix. */
export const taskId = (task) => task.id ?? task.startedAt;

/** Where the agent runs (a cloud session, a Mac, or the machine's name) and on which branch: told apart on the live view. */
export function agentOf(cfg) {
  const where = process.env.CLAUDE_CODE_REMOTE ? 'cloud' : platform() === 'darwin' ? 'Mac' : hostname();
  const b = git(cfg, 'rev-parse', '--abbrev-ref', 'HEAD');
  return { where, ...(b.status === 0 ? { branch: b.stdout.trim() } : {}) };
}

/** The repository (owner/name): "repo" in quality.config.json, else the origin remote. One token then serves every repository. */
export function repoOf(cfg) {
  if (cfg.repo) return cfg.repo;
  const r = git(cfg, 'remote', 'get-url', 'origin');
  const m = r.status === 0 ? r.stdout.trim().match(/([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/) : null;
  return m ? `${m[1]}/${m[2]}` : undefined;
}

/** The end of a task (done, cancel): sent again while the live view is busy, or the task would show running forever. */
const FINAL = new Set(['done', 'cancel']);
const FINAL_TRIES = 4;
const FINAL_TIMEOUT_MS = 8000;

/** Sends one event of the task; never throws. Returns whether the live view took it. */
export async function emit(cfg, task, event) {
  const live = liveOf(cfg);
  if (!live || !task) return true;
  const final = FINAL.has(event.type);
  const pause = Number(process.env.QUALITY_GATE_LIVE_RETRY_MS ?? 2000);
  for (let i = 0; i < (final ? FINAL_TRIES : 1); i++) {
    if (i) await new Promise((ok) => setTimeout(ok, pause * i));
    try {
      const r = await fetch(`${live.url}/live/events`, {
        method: 'POST',
        headers: headers(live),
        body: JSON.stringify({ task: taskId(task), request: task.request, agent: agentOf(cfg), ...(repoOf(cfg) ? { repo: repoOf(cfg) } : {}), ...event }),
        signal: AbortSignal.timeout(final ? FINAL_TIMEOUT_MS : TIMEOUT_MS),
      });
      if (r.ok) return true;
    } catch { /* the live view is a convenience: the work goes on */ }
  }
  if (final) console.error(`The live view did not get the end of this task: it will show it running until the client closes it there (${live.url}/suivi, "Clore").`);
  return false;
}

/** The client's answers to this task's questions, or null when they cannot be read. */
export async function fetchAnswers(cfg, task) {
  const live = liveOf(cfg);
  if (!live || !task) return null;
  try {
    const r = await fetch(`${live.url}/live/answers?task=${encodeURIComponent(taskId(task))}`, { headers: headers(live), signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!r.ok) return null;
    return (await r.json()).answers ?? [];
  } catch { return null; }
}

/** The client's remarks on lines of this task's code (with the reply already sent), or null when they cannot be read. */
export async function fetchRemarks(cfg, task) {
  const live = liveOf(cfg);
  if (!live || !task) return null;
  try {
    const r = await fetch(`${live.url}/live/remarks?task=${encodeURIComponent(taskId(task))}`, { headers: headers(live), signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!r.ok) return null;
    return (await r.json()).remarks ?? [];
  } catch { return null; }
}

/** Every file the task changed since it started: added, modified or deleted, with lines added and removed. */
export function changedFiles(cfg, base) {
  if (!base) return [];
  const status = new Map(git(cfg, 'diff', '--name-status', '--no-renames', base).stdout.split('\n').filter(Boolean).map((l) => { const [s, f] = l.split('\t'); return [f, s[0]]; }));
  const out = git(cfg, 'diff', '--numstat', '--no-renames', base).stdout.split('\n').filter(Boolean).map((l) => {
    const [add, del, file] = l.split('\t');
    return { file, status: status.get(file) ?? 'M', add: Number(add) || 0, del: Number(del) || 0 };
  });
  for (const file of git(cfg, 'ls-files', '--others', '--exclude-standard').stdout.split('\n').filter(Boolean)) {
    const text = readFileSync(join(cfg.root, file), 'utf8');
    out.push({ file, status: 'A', add: text ? text.replace(/\n$/, '').split('\n').length : 0, del: 0 });
  }
  return out.filter((f) => !f.file.startsWith('.quality/')).sort((a, b) => a.file.localeCompare(b.file)).slice(0, MAX_FILES);
}

/** The diff of one file since the task started: added, removed and context lines (capped: a live view, not a diff tool). */
export function fileDiff(cfg, base, file, { context = 3, max = MAX_LINES } = {}) {
  const path = join(cfg.root, file);
  const tracked = base && git(cfg, 'cat-file', '-e', `${base}:${file}`).status === 0;
  if (!tracked) {
    if (!existsSync(path)) return [];
    return readFileSync(path, 'utf8').replace(/\n$/, '').split('\n').slice(0, max).map((text, i) => ({ t: '+', n: i + 1, text }));
  }
  const lines = [];
  let oldN = 0;
  let newN = 0;
  for (const l of git(cfg, 'diff', `-U${context}`, '--no-color', base, '--', file).stdout.split('\n')) {
    const h = l.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)/);
    if (h) { if (lines.length) lines.push({ t: '…' }); oldN = Number(h[1]); newN = Number(h[2]); continue; }
    if (!oldN && !newN) continue;
    if (l.startsWith('+')) lines.push({ t: '+', n: newN++, text: l.slice(1) });
    else if (l.startsWith('-')) lines.push({ t: '-', n: oldN++, text: l.slice(1) });
    else if (l.startsWith(' ')) lines.push({ t: ' ', n: newN++, o: oldN++, text: l.slice(1) });
    if (lines.length >= max) break;
  }
  if (!lines.length && context > 3 && existsSync(path)) return readFileSync(path, 'utf8').replace(/\n$/, '').split('\n').slice(0, max).map((text, i) => ({ t: ' ', n: i + 1, o: i + 1, text }));
  return lines;
}
