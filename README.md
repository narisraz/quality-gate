# quality-gate

Code is now written fast, mostly by AI. Nobody can read all of it, so trust has to come from checks a machine
runs every time, and from one human step: validating the business rules. `quality-gate` is that set of checks,
behind one command you put in front of every commit and every deploy.

```sh
pnpm add -D @narisraz/quality-gate eslint
pnpm exec quality-gate check          # everything; exit 1 blocks the commit or the deploy
pnpm exec quality-gate check --fast   # the pre-commit subset, a few seconds
```

## What it checks

| Check | Fails when |
| --- | --- |
| `rules` | a business rule a human validated changed, or a validation commit also touches other files |
| `lint` | a new file, function or branch goes over the limits of your ESLint config, or a known one grows |
| `deps` | a dependency breaks your `.dependency-cruiser.cjs` (layers, purity, cycles) |
| `dup` | a new copy-paste between two files appears (jscpd) |
| `reuse` | a function name is defined in a second file, or a function has the same shape as another one (names, literals and types blanked out) |
| `knowledge` | a tell-tale sign of a registered piece of knowledge (a tax rate, a date format…) appears outside its home file |
| `catalog` | `catalog.md`, the list of existing helpers an AI reads before writing one, is stale |
| `tests` (opt-in) | a commit changes core code (`tests.core`) without changing a test or a rule; a pure refactor says `No-test-change: <why>` in its message and is listed |
| `constants` (opt-in) | a new top-level constant with a bare value (a rate, a limit, a regex) appears outside the home of a declared knowledge entry |

On an existing project, `quality-gate init` records today's debt once (lint, duplication, reuse, knowledge) and
writes the catalog. Every check is then a **ratchet**: that debt sits in the project's state folder and may only
shrink (`--shrink` after fixing). New code cannot be worse than existing code, and nothing needs fixing on day one.

## Business rules, validated by a human

One rule per file in `<source>/<package>/rules/*.rule.test.ts`, run by vitest:

```ts
import { rule, fc } from '@narisraz/quality-gate/rule';

rule('An entry is saved only when debits equal credits', {
  why: 'An unbalanced entry makes every report wrong.',
  check: (lines) => verify(lines).ok,
  examples: [{ case: '1 missing on the credit side', given: [debit(100), credit(99)], expected: false }],
  properties: [{ name: 'balanced lines are accepted', input: balancedLines(), holds: (_, ok) => ok }],
});
```

1. The AI writes the rule from the need, **before** the code.
2. A human reads it and validates it: `quality-gate validate <file> --by <name>`, then commits the lock file **alone**.
3. Code is written against the rule. If the rule must change, back to step 2: `rules` fails until then.

`quality-gate export [out.json]` writes every rule with its examples and status, for a review screen.

## Knowledge registry

Copy-paste is the visible part of duplication. The costly part is one piece of knowledge written in two places:
one copy gets fixed, the other does not. Give each piece of knowledge one home:

```js
// knowledge/vat.knowledge.mjs
import { knowledge } from '@narisraz/quality-gate/knowledge';

export default knowledge('VAT is computed in one place', {
  why: 'A rate written by hand stays wrong when the rate changes.',
  home: 'packages/domain/src/vat.ts',
  forbidden: [{ pattern: '\\b0\\.2\\b|\\b20\\s*/\\s*100\\b', meaning: 'a hand-written VAT rate' }],
});
```

Knowledge entries are validated like rules (same lock). Comments are ignored when matching.

## The senior's routine, before the checks

The checks judge code after it is written. The habit they back is the one a senior developer has before writing:

1. **Look for what exists**: the catalog, the knowledge registry, the rules of the domain touched.
2. **Classify the request**: a change to an existing rule, a new rule, or no rule at all (a screen, a wording).
   A rule that changes or appears is validated by a human **before** the code.
3. **Write the test first**, then the code (`tests`).
4. **Refactor**: bring duplicated knowledge home; the ratchets show the debt went down, never up.

## A harness for coding agents

The routine is not left to memory. Two Claude Code hooks, committed in the project's `.claude/settings.json`,
put it in front of the model:

```json
{
  "hooks": {
    "SessionStart": [{ "hooks": [{ "type": "command", "command": "npx --no-install quality-gate hook session-start" }] }],
    "PostToolUse": [{ "matcher": "Edit|Write|MultiEdit", "hooks": [{ "type": "command", "command": "npx --no-install quality-gate hook after-edit" }] }]
  }
}
```

- At the start of a session, the routine above is added to the model's context.
- After each file the model writes, `reuse`, `knowledge` and `constants` run (a few seconds). A problem is handed
  back to the model at once ("`ajouterJours` already exists in packages/domain/src/dates.ts"), so it fixes it
  while coding instead of at commit time.
- `quality-gate context "<request>"` lists what already exists on a subject — validated rules, declared knowledge,
  existing code — the first step of the routine.

## Configuration

`quality.config.json` at the project root (all keys optional):

```json
{
  "repo": "owner/name",
  "sources": ["apps", "packages"],
  "state": "quality",
  "knowledge": "knowledge",
  "rulePackages": ["packages/domain"],
  "mainBranch": "origin/main",
  "reuse": { "minShapeSize": 25, "sameNameAllowed": [] },
  "catalog": { "home": "packages/shared" },
  "deps": { "config": ".dependency-cruiser.cjs", "paths": ["packages/domain/src", "apps/web/src"] },
  "tests": { "core": ["packages/domain/src"] },
  "constants": { "paths": ["packages/domain/src", "apps/api/src"] },
  "checks": ["rules", "lint", "deps", "dup", "reuse", "knowledge", "constants", "catalog", "tests"],
  "fast": ["rules", "lint", "reuse", "knowledge", "constants", "catalog", "tests"]
}
```

The state folder holds what the project owns: `rules.lock.json`, `baseline.json`, `known-*.json`, `catalog.md`.
Commit it.

## Where to run it

- **Before every commit**: a git hook running `quality-gate check --fast`.
- **Before every deploy**: first step of the host's build command, e.g. `quality-gate check && pnpm build`.
  It works on any host (Vercel, Fly, Render, Cloudflare Pages…): it needs no git checkout and no network.
- **On every push**: your CI, with your tests. Set `QUALITY_GATE_SINCE` to the commit before the push so `tests`
  checks the pushed commits.

## License

MIT
