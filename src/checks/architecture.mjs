/**
 * Architecture by business context (DDD): where each file sits and what it may import (src/architecture.mjs),
 * with a ratchet (known-architecture.json) so a project adopting it freezes today's debt and adds none.
 * Skipped when quality.config.json has no `architecture`.
 */
import { architectureOf, violations } from '../architecture.mjs';
import { sourceFiles } from '../code-index.mjs';
import { ratchet } from '../ratchet.mjs';

export default function architecture(cfg, { args } = {}) {
  const arch = architectureOf(cfg);
  if (!arch) { console.log('Architecture by context: skipped (no "architecture" in quality.config.json).'); return true; }
  const found = violations(cfg, arch, sourceFiles(cfg));
  const { fresh, known } = ratchet(cfg.statePath('known-architecture.json'), found, args);
  if (fresh.length) {
    console.error(`✗ Architecture: this breaks the rules of the contexts.\n${[...new Set(fresh)].map((p) => `  ${p}`).join('\n')}`);
    return false;
  }
  console.log(`Architecture: ${arch.contexts.length} contexts, ${known} known items, none new.`);
  return true;
}
