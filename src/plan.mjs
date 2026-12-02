/**
 * A vague request, or one that touches several features, is split into small stories before any code. The client
 * validates the split (order, wording, acceptance of each story) on their live view, or in the session; then each
 * story is a task of its own, started with `quality-gate task start --next`, delivered and shown before the next.
 *
 *   quality-gate task plan --story "<title>" --accept "<how the client checks it>" --example "<situation → result>" [--touches "<modules>"] --story …
 *
 * With an example per story, the client validates every acceptance and every first test at once, with the split:
 * no story asks them again when it starts.
 */
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const YES = /^\s*(yes|yep|ok|okay|oui|ouais|d'accord|d’accord|c'est (bien )?ça|c’est (bien )?ça|valid|✓)/i;

export const PLAN_QUESTION = {
  en: 'Here is how I would split your request into small deliveries, in this order. Validate it, change it, or ask for another split.',
  fr: 'Voici comment je découperais ta demande en petites livraisons, dans cet ordre. Valide-le, modifie-le, ou demande un autre découpage.',
};

/** `--story a --accept b --example e --touches c --story …` → [{ title, accept, example?, touches }]; throws on a story without its acceptance. */
export function parseStories(args) {
  const stories = [];
  let key = null;
  for (const a of args) {
    if (a.startsWith('--')) {
      key = a.slice(2);
      if (key === 'story') stories.push({ title: '', accept: '', touches: [] });
      else if (!['accept', 'example', 'touches'].includes(key)) throw new Error(`Unknown option --${key}.`);
      else if (!stories.length) throw new Error(`--${key} belongs to a story: put --story "<title>" first.`);
      continue;
    }
    const s = stories.at(-1);
    if (!s || !key) continue;
    if (key === 'story') s.title = `${s.title} ${a}`.trim();
    if (key === 'accept') s.accept = `${s.accept} ${a}`.trim();
    if (key === 'example') s.example = `${s.example ?? ''} ${a}`.trim();
    if (key === 'touches') s.touches.push(...a.split(',').map((m) => m.trim()).filter(Boolean));
  }
  if (stories.length < 2) throw new Error('A split has two stories or more: quality-gate task plan --story "<title>" --accept "<how the client checks it>" --example "<situation → result>" [--touches "<modules>"] --story …');
  const vague = stories.find((s) => !s.title || !s.accept);
  if (vague) throw new Error(`Each story says how the client will check it: --story "${vague.title || '<title>'}" --accept "<…>".`);
  return stories;
}

/** The client's answer to the split: { stories } validated (as proposed or as they changed it), { redo } another split asked, or null (no answer yet). */
export function planOutcome(task) {
  const q = (task?.questions ?? []).filter((x) => x.kind === 'plan').at(-1);
  if (!q || q.answer == null) return null;
  if (YES.test(q.answer)) return { stories: q.stories };
  try {
    const edited = JSON.parse(q.answer)?.stories;
    if (Array.isArray(edited) && edited.length) {
      const stories = edited.map((s) => ({ title: String(s?.title ?? '').trim(), accept: String(s?.accept ?? '').trim(), touches: Array.isArray(s?.touches) ? s.touches.map(String) : [], ...(s?.example ? { example: String(s.example) } : {}) }));
      if (stories.every((s) => s.title && s.accept)) return { stories };
    }
  } catch { /* not the page's JSON: the client's words */ }
  return { redo: q.answer };
}

const planFile = (cfg) => join(cfg.root, '.quality', 'plan.json');
export const readPlan = (cfg) => (existsSync(planFile(cfg)) ? JSON.parse(readFileSync(planFile(cfg), 'utf8')) : null);
export const savePlan = (cfg, plan) => writeFileSync(planFile(cfg), `${JSON.stringify(plan, null, 2)}\n`);

/** The next story not delivered yet, with its place in the split; null when all are delivered. */
export function nextStory(plan) {
  const i = plan?.stories.findIndex((s) => !s.done) ?? -1;
  return i < 0 ? null : { ...plan.stories[i], n: i + 1, of: plan.stories.length, parent: plan.request };
}

/** Marks the story of a closed task delivered; returns the next one (null when the split is delivered, and forgets it). */
export function storyDelivered(cfg, task) {
  const plan = readPlan(cfg);
  if (!plan || !task.story) return null;
  plan.stories[task.story.n - 1].done = new Date().toISOString();
  const next = nextStory(plan);
  if (next) savePlan(cfg, plan); else rmSync(planFile(cfg));
  return next;
}
