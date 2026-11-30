/**
 * Executable business rules.
 *
 * A rule is a plain-language statement with worked examples and, when it applies to every case,
 * a property checked on thousands of random inputs. One rule per file in `<package>/rules/`.
 * A human validates the rule (`quality-gate validate`); after that, code must satisfy it as written.
 */
import fc from 'fast-check';
import { appendFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

export interface Example<I, O> {
  /** The case in plain words, e.g. "1 Ar missing on the credit side". */
  case: string;
  given: I;
  expected: O;
}

export interface Property<I, O> {
  /** What holds for every input, in plain words. */
  name: string;
  input: fc.Arbitrary<I>;
  holds: (input: I, output: O) => boolean;
  runs?: number;
}

export interface RuleSpec<I, O> {
  /** Why the rule exists, in one or two sentences a non-developer can check. */
  why: string;
  /** Runs the code under test on one input. Keep the output small and readable. */
  check: (input: I) => O;
  examples: Example<I, O>[];
  properties?: Property<I, O>[];
}

/** With RULES_EXPORT=<file>, each rule is also written there as one JSON line (for the review screen). */
function exportRule<I, O>(title: string, spec: RuleSpec<I, O>): void {
  const out = process.env.RULES_EXPORT;
  if (!out) return;
  const file = expect.getState().testPath ?? '';
  appendFileSync(out, JSON.stringify({
    file, title, why: spec.why,
    examples: spec.examples.map((e) => ({ case: e.case, given: e.given, expected: e.expected })),
    properties: (spec.properties ?? []).map((p) => ({ name: p.name, runs: p.runs ?? 1000 })),
  }) + '\n');
}

export function rule<I, O>(title: string, spec: RuleSpec<I, O>): void {
  exportRule(title, spec);
  describe(`Rule: ${title}`, () => {
    for (const ex of spec.examples) {
      it(ex.case, () => expect(spec.check(ex.given)).toEqual(ex.expected));
    }
    for (const p of spec.properties ?? []) {
      it(`always: ${p.name}`, () => {
        fc.assert(fc.property(p.input, (input) => p.holds(input, spec.check(input))), { numRuns: p.runs ?? 1000 });
      });
    }
  });
}

export { fc };
