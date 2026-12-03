# quality-gate

Site and documentation: https://narisraz.github.io/quality-gate/

Code is now written fast, mostly by AI. Nobody can read all of it, so trust has to come from checks a machine
runs every time, and from one human step: validating the business rules. `quality-gate` is that set of checks,
behind one command you put in front of every commit and every deploy.

```sh
pnpm add -D @narisraz/quality-gate eslint
pnpm exec quality-gate check          # everything; exit 1 blocks the commit or the deploy
pnpm exec quality-gate check --fast   # the pre-commit subset, a few seconds
```

## Starting a new project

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

## What it checks

| Check | Fails when |
| --- | --- |
| `rules` | a business rule a human validated changed, or a validation commit also touches other files |
| `lint` | a new file, function or branch goes over the limits of your ESLint config, or a known one grows; with `"lint": { "engine": "oxlint" }` the same limits come from `.oxlintrc.json` (oxlint, about 20 times faster on a large project) under the same baseline keys |
| `deps` | a dependency breaks your `.dependency-cruiser.cjs` (layers, purity, cycles) |
| `architecture` | a file breaks the architecture by business context (DDD): misplaced file, a context entered other than by its `index.ts`, a controller that queries the database, two types in one file… ([rules](https://narisraz.github.io/quality-gate/docs/contexts/)) |
| `dup` | a new copy-paste appears (jscpd 5, in Rust): an exact copy, or a similar one, a function copied then changed a little (`--similarity`; constructors left out) |
| `reuse` | a function name is defined in a second file, or a function or class method has the same shape as another one (names, literals and types blanked out) |
| `knowledge` | a tell-tale sign of a registered piece of knowledge (a tax rate, a date format…) appears outside its home file |
| `catalog` | `catalog.md`, the list of existing helpers an AI reads before writing one, is stale |
| `tests` (opt-in) | a commit changes core code (`tests.core`) without changing a test or a rule; a pure refactor says `No-test-change: <why>` in its message and is listed |
| `constants` (opt-in) | a new top-level constant with a bare value (a rate, a limit, a regex) appears outside the home of a declared knowledge entry |
| `readable` (opt-in) | a new test a human cannot read at a glance: longer than `readable.maxLines` lines (15) or named by fewer than `readable.minWords` words (3); known tests in `known-unreadable-tests.json` (ratchet) |
| `loops` (opt-in) | a new costly loop, whose cost grows faster than its input: a linear search (`includes`, `find`, `filter`…) or a second loop over a list inside a loop (O(n·m)), a database query awaited in a loop (N+1, `loops.db`), any other `await` in a loop (calls one after the other instead of `Promise.all`). A literal list, a list that comes with the item and a `for` with a literal bound are not counted; `loops.paths` keeps it to the code that handles the input (API, domain); known loops in `known-loops.json` (ratchet) |
| `patterns` (opt-in) | the code breaks a structural rule of the project written for [ast-grep](https://ast-grep.github.io) (`sgconfig.yml` and its rule folders), e.g. a cast to a checked type outside the one function allowed to make it; a rule allows files with `ignores` |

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

## The senior's routine, as enforced steps

The checks judge code after it is written. The habit they back is how a senior developer works, the agile way:
the coding agent is the developer, whoever launched it is the client, and they talk at three moments
(acceptance, rules, demo). One small task at a time, delivered fast and reliably.

```
quality-gate task start "<request>"        1. look for what exists: validated rules, knowledge, existing code
quality-gate task plan --story "<title>" --accept "<how the client checks it>" --example "<situation → result>" [--touches "<modules>"] --story …
                                           before classify, for a vague request or one over several features: the
                                           client validates the split into small stories (order, wording, acceptance,
                                           example) on their live view, or asks for another split; no code before that
quality-gate task start --next             starts the next story of the validated split, its acceptance and example
                                           already validated: classify asks nothing again unless the agent changes
                                           them; done shows the next story once this one is delivered
quality-gate task classify <rule-change|new-rule|no-rule> --existing "<what you reuse>" --accept "<how the client checks it>" --example "<situation and result wanted>"
                                           the client is asked to confirm the acceptance ("yes", or a correction:
                                           then classify again) and to give one concrete example, which becomes
                                           the first test; no test is written before both answers
(write the rule, a human validates it)     2. a rule that changes or appears is validated BEFORE any code
(write a test)                             3. TDD: a test first…
quality-gate task red                      4. …that must fail (tests.command); only then core code unlocks
(write the minimum code)                   5. just enough production code to pass
quality-gate task green                    6. the tests pass
(refactor)                                 7. SOLID, reuse, knowledge in its home, readable tests, the tests staying green
quality-gate task done --refactored "<what you changed>"
                                           8. refused while tests fail, while an added core line is run by no
                                              test (code nobody asked for), or while lint/dup/reuse/knowledge/
                                              constants/readable still fail; prints a summary to show the client.
                                              A task over size.maxModules modules (3) or size.maxFiles production
                                              files (15) is refused unless --why-not-split "<why>" says why it is
                                              one task (kept in the journal): small tasks, the client checks each
quality-gate task ask "<question>" / task answer <n> "<answer>"
                                           a question for the client; core code waits for the answer
                                           (an option such as --help is refused, never sent as a question)
quality-gate task wait [minutes]           live view on: waits for the client's answers given on their screen
quality-gate task reply <n> "<answer>"     answers the client's remark #n on lines of the code (live view)
quality-gate task status                   the current step and what to do next
quality-gate task guard --file <core file> --find "<text>" --plant "<bug>"
                                           instead of red, for a test that guards code which already works
                                           (a race, a lock, a limit): plants the bug, the tests must fail,
                                           puts the file back; refused when the tests still pass
quality-gate task cancel "<why>"           the client dropped the request: closes it with no code, journal kept
```

A new test written after green needs a new red before more production code: each piece of production code is
asked for by a failing test. A test that passes at once is refused as red: the behaviour probably exists already.
When the test is there to guard code that already works, `task guard` proves it instead: a bug planted in the
code must turn it red (the "plant a bug" check of mutation testing, chosen by hand where it matters). Each guard
goes in the journal.
A refactor of the tests alone (after a green, or with no production code at all) goes back to green without a red.

Readable tests are part of the refactor: one behaviour per test, named by a sentence that says it, short
(15 lines at most), setup and long inputs in helpers named with the words of the business, each expected value
explained by its calculation. The `readable` check holds the length and the name; whether a test is truly clear
is the refactor's job and the client's remarks.

To catch added code that no test runs, give a coverage command that writes an lcov report:
`"tests": { "core": ["packages/domain/src"], "command": "pnpm test", "coverage": { "command": "pnpm test:coverage", "lcov": "coverage/lcov.info" } }`.
On a large suite, `"focus"` runs only the task's own test files at red and green (`{tests}` is replaced by their absolute paths; a focused run that runs no test falls back on the whole suite),
and `"coverage": { …, "focus": "<coverage command with {tests}>" }` lets each green already list the added lines
no test of the task runs. Each green also runs the refactor checks of done (lint, copies, reuse…) and prints what
done would refuse, to fix in the refactor while the code is fresh. With a coverage command, done runs the whole
suite once (the coverage run), not twice. Example (vitest in a pnpm monorepo):
`"focus": "pnpm -s --filter @app/domain --filter @app/api exec vitest run --passWithNoTests {tests}"`.
When the tests need something to run (a local database), add `"ready": "pnpm db:local"`: if it fails, red and green
are refused instead of reading a missing database as a failing test.
Mutation testing on the changed files (Stryker) is the stronger check for code that runs but no test needs.

## Documentation as the work goes, so no one agent is a bus factor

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

## Live follow-up, pair-programming style

Each event says where the agent runs (`cloud`, `Mac` or the machine's name) and on which branch, and each task has its own id, so parallel sessions stay apart. A file written comes with its diff since the task started, the whole file (up to 4,000 lines, for the side-by-side old/new view of the page), and the list of every file the task changed (added, modified, deleted, lines added and removed).

With `QUALITY_GATE_LIVE_URL` (or `"live": { "url" }`) and `QUALITY_GATE_LIVE_TOKEN` (an agent token, never committed)
set, each step of the task and each file written (with its new lines) is sent to that server, where the client
watches the work as it happens (equipe-agents serves the page on `/suivi`). A `task ask` question shows up there;
the client answers on their screen and `quality-gate task wait`, run in the background, ends on the answer and wakes the agent with it
(the stop hook keeps the agent from stopping while a question is open and no wait runs). With live on, the agent
cannot answer its own questions. Sending uses a short timeout and never blocks the work.

One token serves all your repositories: each event names its repository (`"repo"` in `quality.config.json`, else the `origin` remote), and the page groups the tasks by project. A new project needs no new token.

## Review of the day

`quality-gate review` says what the work delivered today (`--since YYYY-MM-DD` for another period): the tasks of the
journal with the client's criterion and questions, the rules validated, the decisions, the commits and files, the known
debt before and after, the mutation score. Every figure comes from a file or a commit. `--json` gives the data,
`--write` keeps it in `docs/reviews/`.

`quality-gate skills` writes the project's Claude Code skill `.claude/skills/bilan` (or `review` in English), also
written by `quality-gate new`: say "fais le bilan de la journée" and any session builds the presentation from that data.

## A harness for coding agents

The routine is not left to memory. Five Claude Code hooks, committed in the project's `.claude/settings.json`:

```json
{
  "hooks": {
    "SessionStart": [{ "hooks": [{ "type": "command", "command": "npx --no-install quality-gate hook session-start" }] }],
    "PreToolUse": [{ "matcher": "Edit|Write|MultiEdit", "hooks": [{ "type": "command", "command": "npx --no-install quality-gate hook before-edit" }] }],
    "PostToolUse": [
      { "matcher": "Edit|Write|MultiEdit", "hooks": [{ "type": "command", "command": "npx --no-install quality-gate hook after-edit" }] },
      { "matcher": "Bash", "hooks": [{ "type": "command", "command": "npx --no-install quality-gate hook after-shell" }] }
    ],
    "Stop": [{ "hooks": [{ "type": "command", "command": "npx --no-install quality-gate hook stop" }] }]
  }
}
```

- At the start of a session, the routine and the current step are added to the model's context.
- Before each file the model writes, the step is checked: source code needs a started task; core code
  (`tests.core`) needs the classification, validated rules, answered questions and a red test. A skipped step is
  refused with what to do instead. The task state (`.quality/`, git-ignored) and the rules lock cannot be written.
- After each file, `reuse`, `knowledge`, `constants` and `readable` run (under a second: only the files changed since the last run are read again). A problem is handed back to the
  model at once ("`ajouterJours` already exists in packages/domain/src/dates.ts").
- A file written by a shell command (sed, a heredoc, a script) escapes the edit hooks, so `hook after-shell` runs
  after each shell command and reads git: core code written before the red is refused at once (undo it), and the
  checks run on what changed, until they pass. `task red`, `green`, `status` and `done` read git too: each file changed since the last check goes through the same gate (core code
  written before the red is refused), reaches the live view, and the checks run.
- Each hook records the Claude Code session it runs in. Claude Code loads `.claude/settings.json` only in a session
  opened in the project's folder, and never mid-session: in a session opened elsewhere (a parent folder of several
  repositories) no hook runs. So in a Claude Code session the hooks never saw, `task start`, `classify`, `plan`,
  `guard`, `red`, `green` and `done` are refused ("The hooks of this project are not running in this session"), and the
  live view shows it ("garde-fous débranchés").
- For sessions opened anywhere, `quality-gate hooks --user` installs the hooks in `~/.claude/settings.json` (read by
  every session started afterwards; in a cloud environment, run it in the setup script after
  `npm install -g @narisraz/quality-gate`). `quality-gate hook <which> --anywhere` finds the project of the file written
  (or of the session's folder) and runs that project's own quality-gate there; it leaves a session opened in the
  project itself to the project's hooks, so nothing is checked twice. A shell command may write in a project other than
  the folder the hook is told (`cd ../app && …`), so `after-shell` also runs in every project where a task was started
  in a Claude Code session and is still open (remembered in `~/.quality-gate/tasks.json`).
- After a green, a test changed and still passing is a refactor of the tests only when it adds no test case
  (`it(`, `test(`): a new case asks for behaviour, so `task green` refuses it. It is proven by `task red`, or, for
  code already written, by `task guard` (a planted bug the tests must catch, listed in the journal).
- A file a step of the task (`red`, `green`, `status`, `done`) is the first to see was written where no hook saw it:
  `task done` names it ("No hook saw") and the journal lists it.
- With the live view on, the client can select lines of the task's code and leave a remark. The next file the
  model writes hands it the remark; the model cannot stop while a remark has no reply
  (`quality-gate task reply <n> "<…>"`), and `task done` waits for them too. Remarks and replies go in the journal.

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
  "tests": { "core": ["packages/domain/src"], "command": "pnpm test", "coverage": { "command": "pnpm test:coverage", "lcov": "coverage/lcov.info" } },
  "constants": { "paths": ["packages/domain/src", "apps/api/src"] },
  "readable": { "maxLines": 15, "minWords": 3 },
  "loops": { "paths": ["packages/domain/src", "apps/api/src"] },
  "size": { "maxModules": 3, "maxFiles": 15 },
  "live": { "url": "https://equipe-agents.fly.dev" },
  "docs": { "dir": "docs", "lang": "fr" },
  "map": { "depth": 4 },
  "checks": ["rules", "lint", "deps", "dup", "reuse", "knowledge", "constants", "readable", "catalog", "tests", "map"],
  "fast": ["rules", "lint", "reuse", "knowledge", "constants", "readable", "catalog", "tests"]
}
```

The state folder holds what the project owns: `rules.lock.json`, `baseline.json`, `known-*.json`, `catalog.md`.
Commit it. `.quality/` (git-ignored on its own) holds the current task and `index.json`, what each check read from
each file, by content: the next run reads again only the files changed since, so the edit hook stays well under a second.

## Where to run it

- **Before every commit**: a git hook running `quality-gate check --fast`.
- **Before every deploy**: first step of the host's build command, e.g. `quality-gate check && pnpm build`.
  It works on any host (Vercel, Fly, Render, Cloudflare Pages…): it needs no git checkout and no network.
- **On every push**: your CI, with your tests. Set `QUALITY_GATE_SINCE` to the commit before the push so `tests`
  checks the pushed commits.

## License

MIT
