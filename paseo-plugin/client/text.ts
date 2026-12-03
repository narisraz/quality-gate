import type { Question } from "../shared/live";

const KINDS: Record<string, string> = {
  example: "Exemple, premier test",
  accept: "Critère d'acceptation",
  plan: "Découpage",
};

/** What kind of validation the agent waits for, in the client's words. */
export function kindLabel(q: Question): string {
  return (q.kind && KINDS[q.kind]) ?? "Question";
}

/** A "oui" is enough when the agent proposes something to validate: an example, a criterion, a split. */
export function acceptsYes(q: Question): boolean {
  return Boolean(q.proposal) || q.kind === "accept" || q.kind === "plan";
}

/** The part to read: the proposal, else the words quoted in the question, else the question itself. */
export function essential(q: Question): string {
  if (q.proposal) return q.proposal;
  const open = q.question.indexOf("«");
  const close = q.question.indexOf("»", open);
  if (open >= 0 && close > open) return q.question.slice(open + 1, close).trim();
  return q.question;
}

/** "il y a 4 min", "il y a 2 h", "il y a 3 j": short enough to stay on one line. */
export function ago(at: string, now: number): string {
  const minutes = Math.max(0, Math.floor((now - Date.parse(at)) / 60_000));
  if (minutes < 1) return "à l'instant";
  if (minutes < 60) return `il y a ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `il y a ${hours} h`;
  return `il y a ${Math.floor(hours / 24)} j`;
}

/** The repository's short name: "narisraz/kitra" reads "kitra". */
export function repoName(q: Question): string {
  return q.repo?.split("/").pop() ?? "Sans dépôt";
}

/** The questions grouped by repository, in the order they come. */
export function byRepo(questions: Question[]): { repo: string; questions: Question[] }[] {
  const groups = new Map<string, Question[]>();
  for (const q of questions) groups.set(repoName(q), [...(groups.get(repoName(q)) ?? []), q]);
  return [...groups].map(([repo, list]) => ({ repo, questions: list }));
}

/** French punctuation keeps its space unbreakable, so a "?" never starts a line alone. */
export function nbsp(text: string): string {
  return text.replace(/ ([?!:;»])/g, " $1").replace(/« /g, "« ");
}
