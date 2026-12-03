import { describe, expect, it } from "vitest";
import { acceptsYes, ago, byRepo, essential, kindLabel } from "../client/text";
import type { Question } from "../shared/live";

const q = (extra: Partial<Question>): Question => ({ task: "t", request: "r", n: 1, question: "Q ?", at: "2026-12-03T10:00:00Z", ...extra });

describe("question texts", () => {
  it("names each kind of validation in the client's words", () => {
    expect(kindLabel(q({ kind: "example" }))).toBe("Exemple, premier test");
    expect(kindLabel(q({ kind: "accept" }))).toBe("Critère d'acceptation");
    expect(kindLabel(q({}))).toBe("Question");
  });
  it("offers a plain yes only when there is something to validate", () => {
    expect(acceptsYes(q({ kind: "example", proposal: "x" }))).toBe(true);
    expect(acceptsYes(q({ kind: "accept" }))).toBe(true);
    expect(acceptsYes(q({}))).toBe(false);
  });
  it("shows the proposal, else the quoted words, else the question", () => {
    expect(essential(q({ proposal: "L'exemple" }))).toBe("L'exemple");
    expect(essential(q({ question: "C'est bien comme ça que tu vérifieras que c'est fini ? « J'exporte » Réponds « oui », ou corrige-le." }))).toBe("J'exporte");
    expect(essential(q({ question: "Avant le match ?" }))).toBe("Avant le match ?");
  });
  it("says how long the question has waited in a few characters", () => {
    const now = Date.parse("2026-12-03T10:00:00Z");
    expect(ago("2026-12-03T09:56:00Z", now)).toBe("il y a 4 min");
    expect(ago("2026-12-03T07:00:00Z", now)).toBe("il y a 3 h");
    expect(ago("2026-12-01T10:00:00Z", now)).toBe("il y a 2 j");
  });
  it("groups the questions by repository short name", () => {
    expect(byRepo([q({ repo: "narisraz/kitra", n: 1 }), q({ repo: "narisraz/compta", n: 2 }), q({ repo: "narisraz/kitra", n: 3 })]).map((g) => [g.repo, g.questions.map((x) => x.n)])).toEqual([["kitra", [1, 3]], ["compta", [2]]]);
  });
});

import { nbsp } from "../client/text";
describe("nbsp", () => {
  it("never lets a question mark or a quote start a line alone", () => {
    expect(nbsp("Avant le match ? « oui »")).toBe("Avant le match ? « oui »");
  });
});
