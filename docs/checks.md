# Checks

| Check | Fails when |
| --- | --- |
| `rules` | a business rule a human validated changed, or a validation commit also touches other files |
| `lint` | a new file, function or branch goes over the limits of your ESLint config, or a known one grows; with `"lint": { "engine": "oxlint" }` the same limits come from `.oxlintrc.json` (oxlint, about 20 times faster on a large project) under the same baseline keys |
| `deps` | a dependency breaks your `.dependency-cruiser.cjs` (layers, purity, cycles) |
| `architecture` | a file breaks the architecture by business context (DDD): misplaced file, a context entered other than by its `index.ts`, a controller that queries the database, two types in one file… ([rules](contexts.md)) |
| `dup` | a new copy-paste appears (jscpd 5, in Rust): an exact copy, or a similar one, a function copied then changed a little (`--similarity`; constructors left out) |
| `reuse` | a function name is defined in a second file, or a function or class method has the same shape as another one (names, literals and types blanked out) |
| `knowledge` | a tell-tale sign of a registered piece of knowledge (a tax rate, a date format…) appears outside its home file |
| `catalog` | `catalog.md`, the list of existing helpers an AI reads before writing one, is stale |
| `tests` (opt-in) | a commit changes core code (`tests.core`) without changing a test or a rule; a pure refactor says `No-test-change: <why>` in its message and is listed |
| `constants` (opt-in) | a new top-level constant with a bare value (a rate, a limit, a regex) appears outside the home of a declared knowledge entry |
| `readable` (opt-in) | a new test a human cannot read at a glance: longer than `readable.maxLines` lines (15) or named by fewer than `readable.minWords` words (3); known tests in `known-unreadable-tests.json` (ratchet) |
| `loops` (opt-in) | a new costly loop, whose cost grows faster than its input: a linear search (`includes`, `find`, `filter`…) or a second loop over a list inside a loop (O(n·m)), a database query awaited in a loop (N+1, `loops.db`), any other `await` in a loop (calls one after the other instead of `Promise.all`). A literal list, a list that comes with the item and a `for` with a literal bound are not counted; `loops.paths` keeps it to the code that handles the input (API, domain); known loops in `known-loops.json` (ratchet) |
| `patterns` (opt-in) | the code breaks a structural rule of the project written for [ast-grep](https://ast-grep.github.io) (`sgconfig.yml` and its rule folders), e.g. a cast to a checked type outside the one function allowed to make it; a rule allows files with `ignores` |

## Ratchets

On an existing project, `quality-gate init` records today's debt once (lint, duplication, reuse, knowledge) and
writes the catalog. Every check is then a **ratchet**: that debt sits in the project's state folder and may only
shrink (`--shrink` after fixing). New code cannot be worse than existing code, and nothing needs fixing on day one.

Known debt follows a file moved or split in the same commit (staged changes). For duplication, jscpd gives a block
found in several files to the pair of files it meets first, in path order: once a file moves, a known clone can land
on another pair that shares one of its files. That pair takes the clone the other one lost, so the total never grows.

## Where to run it

- **Before every commit**: a git hook running `quality-gate check --fast`.
- **Before every deploy**: first step of the host's build command, e.g. `quality-gate check && pnpm build`.
  It works on any host (Vercel, Fly, Render, Cloudflare Pages…): it needs no git checkout and no network.
- **On every push**: your CI, with your tests. Set `QUALITY_GATE_SINCE` to the commit before the push so `tests`
  checks the pushed commits.
