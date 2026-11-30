#!/usr/bin/env node
// npm create @narisraz [folder] [options]: the same as `quality-gate new`, from the quality-gate package.
const { default: create } = await import('@narisraz/quality-gate/new');
create(process.argv.slice(2)).then(
  (ok) => process.exit(ok ? 0 : 1),
  (e) => { console.error(`✗ ${e.message}`); process.exit(2); },
);
