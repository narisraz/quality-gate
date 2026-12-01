# Configuration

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
Commit it.
