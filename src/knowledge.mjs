/**
 * Knowledge registry. Each piece of knowledge a product relies on (how an amount is written, a tax rate,
 * today's date…) has one home file. Outside its home, its tell-tale signs (patterns) are refused.
 * One entry per file in `<knowledge dir>/<slug>.knowledge.mjs`, validated by a human like a business rule.
 *
 *   export default knowledge('VAT is computed in one place', {
 *     why: '…', home: 'packages/domain/src/vat.ts',
 *     forbidden: [{ pattern: '\\*\\s*0\\.2\\b', meaning: 'a hand-written VAT rate' }],
 *   });
 */
export function knowledge(title, { why, home, forbidden }) {
  if (!why || !home || !forbidden?.length) throw new Error(`knowledge('${title}'): why, home and forbidden are required.`);
  return { title, why, home: [home].flat(), forbidden };
}
