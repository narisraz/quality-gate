# Start a new project

```sh
npm create @narisraz mon-projet      # or: npx @narisraz/quality-gate new mon-projet
```

A few questions (name, web app, API, language of the docs, GitHub repo, live follow-up server), then a pnpm
monorepo with everything from the first commit:

- `packages/domain`, the only home of the business rules (pure: dependency-cruiser refuses a framework, database
  or network there), `rules/` for the rules a human validates, `knowledge/` for the registry; `apps/web`
  (Vite + React) and `apps/api` (NestJS) when asked for, importing the domain's public entry only;
- the gate: `quality.config.json` with every check on (tests, constants, readable and map included), ESLint limits,
  duplication, mutation testing, the pre-commit hook, the GitHub Actions workflow, baselines at zero;
- the harness: `.claude/settings.json` hooks, `CLAUDE.md` and `AGENTS.md` with the senior's routine;
- the documentation: `docs/architecture.md`, `docs/journal/`, and the first decision record (the stack);
- the live follow-up URL, when given (the same `QUALITY_GATE_LIVE_TOKEN` serves every project, never committed).

It installs, records the empty baselines, writes the map and makes the first commit; `pnpm verify` passes at once.
`--yes` skips the questions (`--name`, `--web`/`--no-web`, `--api`, `--lang fr|en`, `--repo`, `--live`, `--no-install`).
