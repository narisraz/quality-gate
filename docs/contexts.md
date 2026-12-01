# Architecture by business context

A project cut by business context (domain-driven design) declares it in `quality.config.json`. The `architecture`
check then reads every import of every file and refuses what breaks the rules. The edit hook refuses a new file that
sits in no known place, and tells the agent where to put it.

```json
"architecture": {
  "lang": "fr",
  "domain": "packages/domain/src",
  "domainPackage": "@acme/domain",
  "apps": ["apps/api/src", { "path": "apps/web/src", "layers": [] }],
  "contexts": ["billing", "accounting"],
  "entries": ["assistant"],
  "database": ["pg", "db/pool"]
}
```

The structure words are always English. The domain words (contexts, aggregates, use cases) are in the project's
language, `lang`.

```text
packages/domain/src/
  <context>/
    index.ts        the public face of the context
    model/          aggregates, entities, value objects
    events/         domain events, one per file
    ports/          what the context needs from outside, one interface per file
    glossary.md     the words of the context, validated like a rule
  shared/           the shared kernel (money, period…)
apps/api/src/
  <context>/
    application/    use cases
    infrastructure/ database, storage, external services, adapters
    http/           controllers
  platform/         wiring, database pool, event dispatcher
```

## The rules

| # | Rule |
|---|---|
| 1 | The domain is pure: it imports no package (except `domainAllows`) and nothing outside the domain. |
| 2 | Another context is entered only through its `index.ts`. |
| 3 | No cycle between contexts. |
| 4 | `shared/` depends on no context. |
| 5 | `http/` calls only `application/`, never `infrastructure/`. |
| 6 | `application/` uses the domain and its ports, never `infrastructure/` or `http/`. |
| 7 | Only `infrastructure/` (and `platform/`) touches the database or an external service: the packages and project modules listed in `database`. |
| 8 | An API context calls another only through its use cases (`application/`), from an adapter in `infrastructure/`, or by an event. |
| 9 | Every source file sits in a known context and layer, or in `shared/`, `platform/`, an entry folder or the root of the app. |
| 10 | Each context has a `glossary.md`, validated like a rule (`quality-gate validate … --by <name>`). |
| 11 | One exported type (class, interface, type, enum) per file, named after the file. A second one is allowed only when the first uses it in its signature. |

An app with `"layers": []` (a web app, say) has one folder per context with no layers; rules 2, 7 and 9 still apply.

## Adopting it on an existing project

`quality-gate architecture --init` records today's breaks in `quality/known-architecture.json`. From then on a new
break fails, and a fixed one is locked in with `--shrink`.

`quality-gate task start` shows the glossary of the context a request is about, and the map
(`docs/architecture.md`) draws the contexts and the arrows between them.
