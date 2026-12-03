import { describe, expect, it } from "vitest";
import { codeOf, configFromEnv, createLiveClient, type Fetch } from "../server/live";
import { createWatcher } from "../server/watch";
import type { Question } from "../shared/live";

const q = (task: string, n: number, at: string, extra: Partial<Question> = {}): Question => ({ task, request: `Request ${task}`, n, question: `Question ${n}`, at, ...extra });

function fakeFetch(routes: Record<string, { status?: number; body: unknown }>) {
  const calls: { url: string; method?: string; headers?: Record<string, string>; body?: string }[] = [];
  const fetch: Fetch = async (url, init) => {
    calls.push({ url, ...init });
    const route = routes[`${init?.method ?? "GET"} ${url}`];
    if (!route) throw new Error(`unexpected ${init?.method ?? "GET"} ${url}`);
    const status = route.status ?? 200;
    return { ok: status < 400, status, json: async () => route.body };
  };
  return { fetch, calls };
}

describe("configFromEnv", () => {
  it("needs the human token: without it the plugin is not configured", () => {
    expect(configFromEnv({})).toBeNull();
    expect(configFromEnv({ QUALITY_GATE_HUMAN_TOKEN: "  " })).toBeNull();
  });
  it("defaults to the online follow-up server and drops a trailing slash", () => {
    expect(configFromEnv({ QUALITY_GATE_HUMAN_TOKEN: "t" })).toEqual({ url: "https://equipe-agents.fly.dev", token: "t" });
    expect(configFromEnv({ QUALITY_GATE_HUMAN_TOKEN: "t", QUALITY_GATE_LIVE_URL: "http://localhost:8080/" })?.url).toBe("http://localhost:8080");
  });
});

describe("live client", () => {
  const config = { url: "https://live.test", token: "secret" };

  it("lists the waiting questions oldest first, with the human token", async () => {
    const { fetch, calls } = fakeFetch({ "GET https://live.test/api/live/tasks": { body: { questions: [q("b", 1, "2026-12-03T10:05:00Z"), q("a", 2, "2026-12-03T10:00:00Z")] } } });
    const questions = await createLiveClient(config, fetch).pending();
    expect(questions.map((x) => x.task)).toEqual(["a", "b"]);
    expect(calls[0].headers?.authorization).toBe("Bearer secret");
  });

  it("sends the client's answer to the question it answers", async () => {
    const { fetch, calls } = fakeFetch({ "POST https://live.test/api/live/answers": { body: { task: "a", n: 2 } } });
    await createLiveClient(config, fetch).answer("a", 2, "oui");
    expect(JSON.parse(calls[0].body ?? "")).toEqual({ task: "a", n: 2, answer: "oui" });
  });

  it("surfaces the server's refusal in its own words", async () => {
    const { fetch } = fakeFetch({ "POST https://live.test/api/live/answers": { status: 400, body: { error: "No such question." } } });
    await expect(createLiveClient(config, fetch).answer("a", 9, "oui")).rejects.toThrow("No such question.");
  });

  it("reads a task's code from its events", async () => {
    const { fetch } = fakeFetch({ "GET https://live.test/api/live/task?task=a%20b": { body: { events: [] } } });
    expect(await createLiveClient(config, fetch).code("a b")).toEqual({ files: [], diffs: {} });
  });
});

describe("codeOf", () => {
  it("keeps the last list of changed files and the last diff of each file written", () => {
    const code = codeOf([
      { type: "start", agent: { where: "cloud", branch: "claude/x" } },
      { type: "write", file: "a.ts", diff: [{ t: "+", n: 1, text: "one" }], files: [{ file: "a.ts", status: "A", add: 1, del: 0 }] },
      { type: "ask" },
      { type: "write", file: "a.ts", diff: [{ t: "+", n: 1, text: "two" }], files: [{ file: "a.ts", status: "A", add: 1, del: 0 }, { file: "b.ts", status: "M", add: 3, del: 1 }] },
    ]);
    expect(code.branch).toBe("claude/x");
    expect(code.where).toBe("cloud");
    expect(code.files.map((f) => f.file)).toEqual(["a.ts", "b.ts"]);
    expect(code.diffs["a.ts"]).toEqual([{ t: "+", n: 1, text: "two" }]);
  });
});

describe("watcher", () => {
  it("stays silent at the first look, then announces only the new questions", () => {
    const watch = createWatcher();
    expect(watch([q("a", 1, "t1")])).toEqual([]);
    const notices = watch([q("a", 1, "t1"), q("a", 2, "t2", { repo: "kitra", proposal: "An example" })]);
    expect(notices).toEqual([{ title: "kitra : Request a", body: "An example", key: "a#2", open: { type: "screen", screenId: "validations", params: { task: "a", n: "2" } } }]);
    expect(watch([q("a", 2, "t2")])).toEqual([]);
  });
});
