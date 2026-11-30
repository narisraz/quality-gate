# @narisraz/create

```sh
npm create @narisraz mon-projet
```

Asks a few questions, then writes a pnpm monorepo whose business rules live in `packages/domain`, with
[@narisraz/quality-gate](https://www.npmjs.com/package/@narisraz/quality-gate) already wired: Claude Code hooks
(the senior's routine, enforced TDD), CI, the map of the code, the journal and the first decision record.

Options (no questions with `--yes`): `--name <name>`, `--web` / `--no-web`, `--api`, `--lang fr|en`,
`--repo owner/name`, `--live <url>`, `--no-install`.
