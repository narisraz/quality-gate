import type { ChangedFile, DiffLine, Question, TaskCode } from "../shared/live";

/** Where the plugin reads the client's questions: the equipe-agents server and its human token. */
export interface LiveConfig {
  url: string;
  token: string;
}

export type Fetch = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

export const DEFAULT_URL = "https://equipe-agents.fly.dev";

/** Reads the configuration from the daemon's environment: the token never reaches the clients. */
export function configFromEnv(env: Record<string, string | undefined>): LiveConfig | null {
  const token = env.QUALITY_GATE_HUMAN_TOKEN?.trim();
  if (!token) return null;
  return { url: (env.QUALITY_GATE_LIVE_URL?.trim() || DEFAULT_URL).replace(/\/+$/, ""), token };
}

interface LiveEvent {
  type: string;
  file?: string;
  agent?: { where?: string; branch?: string };
  diff?: DiffLine[];
  files?: ChangedFile[];
}

/** The code of a task, from its events: the files it changed (last list sent) and the last diff of each file written. */
export function codeOf(events: LiveEvent[]): TaskCode {
  const code: TaskCode = { files: [], diffs: {} };
  for (const e of events) {
    if (e.agent?.branch) code.branch = e.agent.branch;
    if (e.agent?.where) code.where = e.agent.where;
    if (e.type !== "write") continue;
    if (e.files) code.files = e.files;
    if (e.file && e.diff) code.diffs[e.file] = e.diff;
  }
  return code;
}

/** Oldest first, so the list reads in the order the agents asked. */
export function sortQuestions(questions: Question[]): Question[] {
  return [...questions].sort((a, b) => a.at.localeCompare(b.at));
}

export class LiveError extends Error {}

export function createLiveClient(config: LiveConfig, fetch: Fetch) {
  const headers = { authorization: `Bearer ${config.token}`, "content-type": "application/json" };
  async function call(path: string, init?: { method: string; body: string }) {
    const r = await fetch(`${config.url}${path}`, { ...init, headers });
    const body = (await r.json().catch(() => ({}))) as Record<string, unknown>;
    if (!r.ok) throw new LiveError(typeof body.error === "string" ? body.error : `equipe-agents answered ${r.status}`);
    return body;
  }
  return {
    async pending(): Promise<Question[]> {
      const body = await call("/api/live/tasks");
      return sortQuestions((body.questions as Question[] | undefined) ?? []);
    },
    async answer(task: string, n: number, answer: string): Promise<void> {
      await call("/api/live/answers", { method: "POST", body: JSON.stringify({ task, n, answer }) });
    },
    async code(task: string): Promise<TaskCode> {
      const body = await call(`/api/live/task?task=${encodeURIComponent(task)}`);
      return codeOf((body.events as LiveEvent[] | undefined) ?? []);
    },
  };
}
export type LiveClient = ReturnType<typeof createLiveClient>;
