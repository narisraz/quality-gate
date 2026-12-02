/** The senior's routine, as told to a coding agent (session start, AGENTS.md). */
export const routine = (cfg) => `This project uses quality-gate and works the agile way: you are the developer, the person who
launched you is the client. Talk to them: ask when the need or its acceptance is unclear, show them each
small piece when it is done. A question for them: \`npx quality-gate task ask "<question>"\`, ask it, then record
their answer with \`npx quality-gate task answer <n> "<answer>"\` (with the live follow-up on, they answer on their
screen: start \`npx quality-gate task wait 120\` in the background, it ends when they answer and brings you back). Fast, reliable delivery in small tasks. Work like a senior developer, in this order:

1. Start the task: \`npx quality-gate task start "<the request in a few words>"\`. It lists what exists
   (validated rules, declared knowledge, existing code). Reuse it.
   A vague request, or one over several features: split it first into small stories the client validates,
   \`npx quality-gate task plan --story "<title>" --accept "<how they check it>" --example "<situation → result>" [--touches "<modules>"] --story …\`
   (with each story's example, the client validates every acceptance and first test at once),
   then \`npx quality-gate task start --next\` for each story, delivered and shown before the next.
2. Classify it: \`npx quality-gate task classify <rule-change|new-rule|no-rule> --existing "<what you reuse>" --accept "<how the client checks it>" --example "<one situation and the result wanted>"\`: the client validates or corrects your example, the first test.
   A rule that changes or appears is written first and validated by the human BEFORE any code.
   The client then confirms that criterion and your example (asked by the gate itself), or corrects them: no test
   before their answer, and the validated example is the first test. A corrected criterion means classify again.
3. TDD, one small step at a time: write a failing test, prove it with \`npx quality-gate task red\`, write the
   MINIMUM production code that makes it pass, then \`npx quality-gate task green\`. More behaviour = a new
   failing test first. Never write production code that no test asks for: closing the task refuses added
   lines that no test runs${cfg.tests?.core?.length ? ` (core code: ${cfg.tests.core.join(', ')})` : ''}.
4. Refactor while green, the step that makes the code good: one reason to change per function and module,
   no I/O in core logic, small functions, import instead of copying, knowledge in its home (${cfg.knowledge}/),
   product constants (rates, limits, formats) in the home of a knowledge entry. Refactor the tests too: a human
   reads each test at a glance, one behaviour per test named by a sentence, short (${cfg.readable?.maxLines ?? 15} lines at most),
   setup in helpers named with the words of the business, each expected value explained by its calculation.
5. A task that adds a module or a dependency records why: \`npx quality-gate decision "<title>"\` and fill it in.
   Closing the task writes its journal entry and refreshes the map of the code (${cfg.docs?.dir ?? 'docs'}/architecture.md).
After each file you write, the fast checks run and tell you at once if you duplicated something.
Never raise a baseline to make a check pass: fix the code. Close the task with
\`npx quality-gate task done --refactored "<what you changed>"\`, show the client its summary, then commit.
Keep each task small: done refuses a task over ${cfg.size?.maxModules ?? 3} modules or ${cfg.size?.maxFiles ?? 15} production files unless --why-not-split says why.
These steps are enforced: a write that skips one is refused with what to do instead.`;
