# Business rules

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
