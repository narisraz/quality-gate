# quality-gate

Code is now written fast, mostly by AI. Nobody can read all of it, so trust has to come from checks a machine
runs every time, and from one human step: validating the business rules. `quality-gate` is that set of checks,
behind one command you put in front of every commit and every deploy.

```sh
pnpm add -D @narisraz/quality-gate eslint
pnpm exec quality-gate check
pnpm exec quality-gate check --fast
```

`check` runs everything and exits 1 to block the commit or the deploy; `--fast` is the pre-commit subset, a few seconds.

## On an existing project

```sh
pnpm exec quality-gate init
```

`init` records today's debt once and writes the catalog.

Every check is then a ratchet: the debt may only shrink, and new code cannot be worse than existing code.
Nothing needs fixing on day one.

## Where to go next

| Page | What it covers |
| --- | --- |
| [Start a new project](new-project.md) | `npm create @narisraz`, everything from the first commit |
| [Checks](checks.md) | each check, ratchets, where to run them |
| [Business rules](rules.md) | rules a human validates before the code |
| [Knowledge registry](knowledge.md) | one home for each piece of knowledge |
| [The routine](routine.md) | the senior's steps, from `task start` to `task done` |
| [Claude Code hooks](harness.md) | how the routine is enforced while the agent writes |
| [Live view](live.md) | follow the agent and answer from your screen |
| [Documentation and review](documentation.md) | journal, map, decisions, review of the day |
| [Configuration](configuration.md) | every key of `quality.config.json` |
