import type { Question } from "../shared/live";

export interface Notice {
  title: string;
  body: string;
  key: string;
  open: { type: "screen"; screenId: string; params: Record<string, string> };
}

const keyOf = (q: Question) => `${q.task}#${q.n}`;

/**
 * The questions to announce: those not seen at the previous look. The first look only remembers, so a
 * daemon restart does not ring for every question already waiting.
 */
export function createWatcher() {
  let seen: Set<string> | null = null;
  return (questions: Question[]): Notice[] => {
    const keys = new Set(questions.map(keyOf));
    const fresh = seen === null ? [] : questions.filter((q) => !seen!.has(keyOf(q)));
    seen = keys;
    return fresh.map((q) => ({
      title: q.repo ? `${q.repo} : ${q.request}` : q.request,
      body: q.proposal ?? q.question,
      key: keyOf(q).slice(-128),
      open: { type: "screen", screenId: "validations", params: { task: q.task, n: String(q.n) } },
    }));
  };
}
