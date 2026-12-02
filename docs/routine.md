# The routine

The checks judge code after it is written. The habit they back is how a senior developer works, the agile way:
the coding agent is the developer, whoever launched it is the client, and they talk at three moments
(acceptance, rules, demo). One small task at a time, delivered fast and reliably.

## Steps

### 1. Look for what exists

```sh
quality-gate task start "<request>"
```

Validated rules, knowledge and existing code come back.

### Split a vague request

```sh
quality-gate task plan --story "<title>" --accept "<how the client checks it>" [--touches "<modules>"] --story …
```

Before classify, for a vague request or one over several features: the client validates the split into small stories (order, wording, acceptance) on their live view, or asks for another split; no code before that.

### Next story

```sh
quality-gate task start --next
```

Starts the next story of the validated split, its acceptance already validated; `done` shows the next story once this one is delivered.

### Classify

```sh
quality-gate task classify <rule-change|new-rule|no-rule> --existing "<what you reuse>" --accept "<how the client checks it>" --example "<situation and result wanted>"
```

The agent proposes one concrete example of the acceptance. The client confirms the acceptance ("yes", or a correction: then classify again) and the example ("yes", or their own), which becomes the first test; no test is written before both answers.

### 2. Validate the rule

*Write the rule, a human validates it.*

A rule that changes or appears is validated **before** any code.

### 3. A test first

*Write a test.*

TDD.

### 4. Red

```sh
quality-gate task red
```

The test must fail (`tests.command`); only then core code unlocks.

### 5. Minimum code

*Write the code.*

Just enough production code to pass.

### 6. Green

```sh
quality-gate task green
```

The tests pass.

### 7. Refactor

*Refactor.*

SOLID, reuse, knowledge in its home, readable tests, the tests staying green.

### 8. Done

```sh
quality-gate task done --refactored "<what you changed>"
```

Refused while tests fail, while an added core line is run by no test, or while lint/dup/reuse/knowledge/constants/readable still fail; prints a summary to show the client. A task over `size.maxModules` modules (3) or `size.maxFiles` production files (15) is refused unless `--why-not-split "<why>"` says why it is one task (kept in the journal).

## Talking with the client

```sh
quality-gate task ask "<question>"
quality-gate task answer <n> "<answer>"
```

A question for the client; core code waits for the answer (an option such as `--help` is refused, never sent as a question).

```sh
quality-gate task wait [minutes]
```

Live view on: waits for the client's answers given on their screen.

```sh
quality-gate task reply <n> "<answer>"
```

Answers the client's remark #n on lines of the code (live view).

```sh
quality-gate task status
```

The current step and what to do next.

```sh
quality-gate task guard --file <core file> --find "<text>" --plant "<bug>"
```

Instead of red, for a test that guards code which already works (a race, a lock, a limit): plants the bug, the tests must fail, puts the file back; refused when the tests still pass.

```sh
quality-gate task cancel "<why>"
```

The client dropped the request: closes it with no code, journal kept.

## Rules of the game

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
When the tests need something to run (a local database), add `"ready": "pnpm db:local"`: if it fails, red and green
are refused instead of reading a missing database as a failing test.
Mutation testing on the changed files (Stryker) is the stronger check for code that runs but no test needs.
