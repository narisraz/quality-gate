# Documentation and review

## As the work goes

- **Journal**: `task done` writes `docs/journal/<date>-<task>.md` (request, client acceptance, what was reused,
  questions and answers, tests, code, refactor, decisions), committed with the code.
- **Map of the code**: `quality-gate map --write` generates `docs/architecture.md` (modules and their imports as a
  mermaid diagram, validated rules, knowledge and homes, decisions) and the routine in `AGENTS.md`, so any agent or
  developer follows the same steps. As a check (`map` in `checks`), it fails when either is stale; `task done`
  refreshes them.
- **Decisions**: a task that adds a module or a dependency cannot close without a new record from
  `quality-gate decision "<title>"` (`docs/decisions/NNN-title.md`: context, choice, alternatives, consequences).

`"docs": { "dir": "docs", "lang": "fr" }` writes the headings in French; `"map": { "depth": 4 }` sets how deep a
folder counts as a module.

## Review of the day

`quality-gate review` says what the work delivered today (`--since YYYY-MM-DD` for another period): the tasks of the
journal with the client's criterion and questions, the rules validated, the decisions, the commits and files, the known
debt before and after, the mutation score. Every figure comes from a file or a commit. `--json` gives the data,
`--write` keeps it in `docs/reviews/`.

`quality-gate skills` writes the project's Claude Code skill `.claude/skills/bilan` (or `review` in English), also
written by `quality-gate new`: say "fais le bilan de la journée" and any session builds the presentation from that data.
