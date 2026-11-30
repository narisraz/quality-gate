# Knowledge registry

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
