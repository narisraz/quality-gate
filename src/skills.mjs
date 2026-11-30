/**
 * Claude Code skills the project ships, so any session knows them without being told: written in
 * `.claude/skills/<name>/SKILL.md` by `quality-gate new` and by `quality-gate skills`.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const REVIEW = {
  fr: {
    path: '.claude/skills/bilan/SKILL.md',
    text: `---
name: bilan
description: Bilan de la journée (ou depuis une date) pour le client, en présentation. À utiliser quand on demande le bilan, la revue de fin de journée ou de sprint, ou « qu'est-ce qu'on a livré ».
---

# Bilan pour le client

1. Lancer \`npx quality-gate review --json\` (aujourd'hui par défaut ; \`--since AAAA-MM-JJ\` pour une autre période).
2. N'utiliser que ces données : ne jamais estimer ni inventer un chiffre. Une partie vide se dit telle quelle (« aucune décision aujourd'hui »).
3. Faire une présentation courte, une idée par diapo :
   - le projet et la période ;
   - une diapo par tâche livrée : la demande, le critère du client, les questions posées et ses réponses, les tests écrits (une tâche avec \`cancelled\` est une demande abandonnée : la citer avec sa raison, pas comme livrée) ;
   - les règles métier validées, et celles qui attendent sa validation ;
   - les décisions prises ;
   - la qualité : la dette connue avant → après, le score de mutation ;
   - la suite : ce qui attend le client.
   Si l'outil de présentations (Artifact, type diapos) est disponible, l'utiliser ; sinon \`npx quality-gate review --write\` écrit le bilan dans docs/reviews/.
4. Montrer le bilan au client et lui demander ce qu'il veut changer pour la suite.
`,
  },
  en: {
    path: '.claude/skills/review/SKILL.md',
    text: `---
name: review
description: The review of the day (or since a date) for the client, as a presentation. Use it when asked for the review, the end-of-day or sprint review, or "what did we deliver".
---

# Review for the client

1. Run \`npx quality-gate review --json\` (today by default; \`--since YYYY-MM-DD\` for another period).
2. Use only that data: never estimate or invent a figure. An empty part is said as it is ("no decision today").
3. Make a short presentation, one idea per slide:
   - the project and the period;
   - one slide per delivered task: the request, the client's criterion, the questions asked and their answers, the tests written (a task with \`cancelled\` was dropped: name it with its reason, not as delivered);
   - the business rules validated, and those waiting for the client;
   - the decisions taken;
   - quality: known debt before → after, the mutation score;
   - next: what waits for the client.
   If a presentation tool (Artifact, slides type) is available, use it; otherwise \`npx quality-gate review --write\` writes the review in docs/reviews/.
4. Show the review to the client and ask what they want changed next.
`,
  },
};

/** The skills of a project in a language, as { path: text }. */
export const skillFiles = (lang) => {
  const s = REVIEW[lang] ?? REVIEW.en;
  return { [s.path]: s.text };
};

export default function skills(cfg) {
  for (const [path, text] of Object.entries(skillFiles(cfg.docs?.lang))) {
    mkdirSync(dirname(join(cfg.root, path)), { recursive: true });
    writeFileSync(join(cfg.root, path), text);
    console.log(`Wrote ${path}: commit it, every Claude Code session of the project will know it.`);
  }
  return true;
}
