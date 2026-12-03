import type { PluginServerContext } from "@getpaseo/plugin/server";
import { configFromEnv, createLiveClient, LiveError } from "./server/live";
import { createWatcher } from "./server/watch";
import { answerRpc, pendingRpc, taskCodeRpc } from "./shared/live";

const POLL_MS = 30_000;

export default function contribute(server: PluginServerContext) {
  const config = configFromEnv(process.env);
  const missing = () => new LiveError("Set QUALITY_GATE_HUMAN_TOKEN in the daemon environment.");
  const live = config ? createLiveClient(config, fetch) : null;

  server.handle(pendingRpc, async () => {
    if (!live) throw missing();
    return { questions: await live.pending() };
  });
  server.handle(answerRpc, async ({ task, n, answer }) => {
    if (!live) throw missing();
    await live.answer(task, n, answer);
    return { ok: true as const };
  });
  server.handle(taskCodeRpc, async ({ task }) => {
    if (!live) throw missing();
    return live.code(task);
  });

  // A notification on the phone for each new question, so the client answers without watching a page.
  const watch = createWatcher();
  const look = async () => {
    if (!live) return;
    try {
      for (const notice of watch(await live.pending())) await server.notifications.send(notice);
    } catch (error) {
      console.error(`[quality-gate] ${error instanceof Error ? error.message : String(error)}`);
    }
  };
  void look();
  const timer = setInterval(look, POLL_MS);
  return () => clearInterval(timer);
}
