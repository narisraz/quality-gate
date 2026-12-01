/**
 * A new project with everything from the first commit: a pnpm monorepo whose business rules live in one package,
 * the quality gate and its Claude Code harness, the documentation, the CI, and the live follow-up.
 *
 *   quality-gate new [folder] [--name <name>] [--web] [--api] [--lang fr|en] [--domain-lang fr|en] [--context <name>] [--live <url>] [--yes] [--no-install]
 *   npm create @narisraz [folder]          (the same, through @narisraz/create)
 *
 * Without --yes it asks its questions in the terminal.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync, chmodSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { skillFiles } from './skills.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const OWN = JSON.parse(readFileSync(join(HERE, '..', 'package.json'), 'utf8'));

/** The versions every generated project starts with (the ones the gate is tested with). */
export const VERSIONS = {
  qualityGate: OWN.version,
  typescript: '5.9.3',
  vitest: '4.1.10',
  coverage: '4.1.10',
  eslint: '9.39.5',
  typescriptEslint: '8.74.0',
  fastCheck: '4.11.0',
  stryker: '9.6.1',
  esbuild: '0.28.2',
  typesNode: '22.20.5',
  react: '19.3.0',
  typesReact: '~19.3.0',
  vite: '8.3.6',
  viteReact: '6.2.1',
  nest: '12.3.3',
  express: '5.3.0',
  typesExpress: '5.0.6',
  reflectMetadata: '0.2.2',
  rxjs: '7.8.2',
  supertest: '7.3.1',
  typesSupertest: '7.2.1',
  pnpm: '10.28.0',
};

const slug = (s) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const json = (v) => `${JSON.stringify(v, null, 2)}\n`;

function flagsOf(args) {
  const out = { _: [] };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (!a.startsWith('--')) { out._.push(a); continue; }
    const key = a.slice(2);
    if (key.startsWith('no-')) out[key.slice(3)] = false;
    else if (['name', 'lang', 'live', 'repo', 'domain-lang', 'context'].includes(key)) out[key] = args[++i];
    else out[key] = true;
  }
  return out;
}

/** The first business context of a new project, in the language of its domain (renamed by the project). */
const FIRST_CONTEXT = { fr: 'exemple', en: 'example' };

/** The answers: from the flags, the rest asked in the terminal (or defaults with --yes). */
async function answers(args) {
  const f = flagsOf(args);
  const folder = f._[0];
  const lang0 = f.lang ?? 'fr';
  const domain0 = f['domain-lang'] ?? lang0;
  const defaults = { name: f.name ?? (folder ? basename(resolve(folder)) : 'mon-projet'), web: f.web ?? true, api: f.api ?? false, lang: lang0, domainLang: domain0, context: f.context ?? FIRST_CONTEXT[domain0] ?? FIRST_CONTEXT.en, live: f.live ?? '', repo: f.repo ?? '' };
  if (f.yes || !process.stdin.isTTY) return { folder: folder ?? defaults.name, install: f.install !== false, ...defaults, context: slug(defaults.context) };
  const p = await import('@clack/prompts');
  const stop = (v) => { if (p.isCancel(v)) { p.cancel('Rien n’a été créé.'); process.exit(1); } return v; };
  p.intro('Nouveau projet : règles validées, TDD imposé, doc au fil de l’eau');
  const name = stop(await p.text({ message: 'Nom du projet', initialValue: defaults.name, validate: (v) => (slug(v ?? '') ? undefined : 'Un nom avec au moins une lettre.') }));
  const parts = stop(await p.multiselect({
    message: 'En plus du domaine (packages/domain, la seule source des règles métier)',
    options: [{ value: 'web', label: 'Appli web', hint: 'Vite + React' }, { value: 'api', label: 'API', hint: 'NestJS' }],
    initialValues: [defaults.web && 'web', defaults.api && 'api'].filter(Boolean),
    required: false,
  }));
  const docLang = stop(await p.select({ message: 'Langue de la doc (journal, carte du code)', options: [{ value: 'fr', label: 'Français' }, { value: 'en', label: 'English' }], initialValue: defaults.lang }));
  const domainLang = stop(await p.select({ message: 'Langue du domaine (noms des contextes, des objets métier, des cas d’usage)', options: [{ value: 'fr', label: 'Français' }, { value: 'en', label: 'English' }], initialValue: f['domain-lang'] ?? docLang }));
  const context = stop(await p.text({ message: 'Premier contexte métier (un dossier par contexte, ex. facturation)', initialValue: f.context ?? FIRST_CONTEXT[domainLang], validate: (v) => (slug(v ?? '') ? undefined : 'Un nom avec au moins une lettre.') }));
  const repo = stop(await p.text({ message: 'Dépôt GitHub (propriétaire/nom), vide si pas encore', initialValue: defaults.repo, placeholder: 'narisraz/' + slug(name) }));
  const live = stop(await p.text({ message: 'Serveur du suivi en direct, vide pour s’en passer', initialValue: defaults.live, placeholder: 'https://equipe-agents.fly.dev' }));
  return { folder: folder ?? slug(name), install: f.install !== false, name, web: parts.includes('web'), api: parts.includes('api'), lang: docLang, domainLang, context: slug(context), repo: repo ?? '', live: live ?? '', prompts: p };
}

export function files(a) {
  const id = slug(a.name);
  const scope = `@${id}`;
  const fr = a.lang === 'fr';
  const ctx = a.context ?? FIRST_CONTEXT[a.domainLang ?? a.lang] ?? FIRST_CONTEXT.en;
  const core = ['packages/domain/src', ...(a.api ? ['apps/api/src'] : [])];
  const testFilters = ['--filter ' + scope + '/domain', ...(a.api ? ['--filter ' + scope + '/api'] : [])].join(' ');
  const out = {};

  out['package.json'] = json({
    name: id,
    private: true,
    type: 'module',
    packageManager: `pnpm@${VERSIONS.pnpm}`,
    engines: { node: '>=22' },
    scripts: {
      build: 'pnpm -r build',
      test: 'pnpm -r test',
      typecheck: 'pnpm -r typecheck',
      verify: 'pnpm build && pnpm typecheck && pnpm test && pnpm quality && pnpm quality:mutation',
      'quality:gate': `pnpm ${testFilters} test && pnpm quality`,
      'quality:fast': 'quality-gate check --fast',
      quality: 'quality-gate check',
      'quality:mutation': `pnpm --filter ${scope}/domain mutation`,
      'rules:validate': 'quality-gate validate',
      prepare: 'git config core.hooksPath .githooks 2>/dev/null || true',
    },
    devDependencies: {
      '@narisraz/quality-gate': VERSIONS.qualityGate,
      '@stryker-mutator/core': VERSIONS.stryker,
      '@stryker-mutator/vitest-runner': VERSIONS.stryker,
      '@vitest/coverage-v8': VERSIONS.coverage,
      eslint: VERSIONS.eslint,
      'fast-check': VERSIONS.fastCheck,
      typescript: VERSIONS.typescript,
      'typescript-eslint': VERSIONS.typescriptEslint,
      vitest: VERSIONS.vitest,
    },
  });
  out['pnpm-workspace.yaml'] = `packages:\n  - 'packages/*'\n  - 'apps/*'\n\nonlyBuiltDependencies:\n  - esbuild\n`;
  out['tsconfig.base.json'] = json({ compilerOptions: { target: 'ES2022', lib: ['ES2022'], module: 'ESNext', moduleResolution: 'bundler', strict: true, noUncheckedIndexedAccess: true, skipLibCheck: true, isolatedModules: true, declaration: true } });
  out['.gitignore'] = ['node_modules', 'dist', '.env', 'reports', '.stryker-tmp', 'coverage/', '.quality/', ''].join('\n');
  out['.githooks/commit-msg'] = '#!/usr/bin/env sh\n# Core code changed without a test: the message must say why (No-test-change: <why>).\nexec pnpm -s exec quality-gate tests --message-file "$1"\n';
  out['.githooks/pre-commit'] = '#!/usr/bin/env sh\n# Fast checks before every commit; the full gate runs in CI and before every deploy.\nexec pnpm -s quality:fast\n';
  out['.jscpd.json'] = json({ minTokens: 50, minLines: 5, format: ['typescript', 'tsx'], ignore: ['**/node_modules/**', '**/dist/**', '**/*.test.ts', '**/test/**', '**/.stryker-tmp/**', '**/reports/**'], reporters: ['console', 'json'], output: 'reports/jscpd', absolute: false, gitignore: true });
  out['eslint.config.js'] = `// Code health limits. A file over a limit is listed in quality/baseline.json and may only shrink.
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['**/dist/**', '**/node_modules/**', '**/reports/**', '**/.stryker-tmp/**', '**/coverage/**'] },
  {
    files: ['**/*.{ts,tsx}'],
    languageOptions: { parser: tseslint.parser },
    plugins: { '@typescript-eslint': tseslint.plugin },
    rules: {
      'max-lines': ['error', { max: 300, skipBlankLines: true, skipComments: true }],
      'max-lines-per-function': ['error', { max: 60, skipBlankLines: true, skipComments: true, IIFEs: true }],
      complexity: ['error', 12],
      'max-depth': ['error', 4],
      'max-params': ['error', 5],
    },
  },
  { files: ['**/*.test.ts', '**/test/**', '**/rules/**'], rules: { 'max-lines-per-function': 'off', 'max-lines': 'off' } },
);
`;
  out['.dependency-cruiser.cjs'] = `/** Architecture rules: business rules live only in packages/domain; the apps call it, never the other way round. */
module.exports = {
  forbidden: [
    {
      name: 'domain-is-pure',
      comment: 'packages/domain holds the business rules: no framework, database, network or file system.',
      severity: 'error',
      from: { path: '^packages/domain/src', pathNot: '\\\\.test\\\\.ts$' },
      to: { pathNot: '^packages/domain/src' },
    },
    {
      name: 'apps-are-independent',
      comment: 'The apps only share code through packages/domain.',
      severity: 'error',
      from: { path: '^apps/([^/]+)/' },
      to: { path: '^apps/', pathNot: '^apps/$1/' },
    },
    {
      name: 'no-domain-internals',
      comment: 'Apps import the domain through its public entry (${scope}/domain), not its files.',
      severity: 'error',
      from: { path: '^apps/' },
      to: { path: '^packages/domain/src/(?!index\\\\.ts$)' },
    },
    { name: 'no-circular', severity: 'error', from: {}, to: { circular: true } },
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    exclude: { path: '(^|/)(dist|\\\\.stryker-tmp)/' },
    tsPreCompilationDeps: true,
    tsConfig: { fileName: 'tsconfig.base.json' },
    combinedDependencies: true,
    enhancedResolveOptions: { exportsFields: ['exports'], conditionNames: ['types', 'import', 'default'], mainFields: ['types', 'main'] },
  },
};
`;
  out['quality.config.json'] = json({
    ...(a.repo ? { repo: a.repo } : {}),
    sources: ['apps', 'packages'],
    state: 'quality',
    knowledge: 'knowledge',
    rulePackages: ['packages/domain'],
    catalog: { home: 'business rules: `packages/domain`' },
    deps: { paths: ['packages/domain/src', ...(a.web ? ['apps/web/src'] : []), ...(a.api ? ['apps/api/src'] : [])] },
    tests: {
      core,
      command: `pnpm ${testFilters} test`,
      coverage: {
        command: `pnpm -s ${testFilters} exec vitest run --coverage --coverage.reporter=lcovonly --coverage.include='src/**'`,
        lcov: ['packages/domain/coverage/lcov.info', ...(a.api ? ['apps/api/coverage/lcov.info'] : [])],
      },
    },
    constants: { paths: core },
    architecture: {
      lang: a.domainLang ?? a.lang,
      domain: 'packages/domain/src',
      domainPackage: `${scope}/domain`,
      apps: [...(a.api ? ['apps/api/src'] : []), ...(a.web ? [{ path: 'apps/web/src', layers: [] }] : [])],
      contexts: [ctx],
      entries: [],
    },
    checks: ['rules', 'lint', 'deps', 'architecture', 'dup', 'reuse', 'knowledge', 'constants', 'readable', 'catalog', 'tests', 'map'],
    fast: ['rules', 'lint', 'architecture', 'reuse', 'knowledge', 'constants', 'readable', 'catalog', 'tests'],
    map: { depth: 3 },
    docs: { lang: a.lang },
    ...(a.live ? { live: { url: a.live } } : {}),
  });
  const hook = (cmd) => [{ hooks: [{ type: 'command', command: `npx --no-install quality-gate hook ${cmd}` }] }];
  out['.claude/settings.json'] = json({
    hooks: {
      SessionStart: hook('session-start'),
      PreToolUse: [{ matcher: 'Edit|Write|MultiEdit', ...hook('before-edit')[0] }],
      PostToolUse: [{ matcher: 'Edit|Write|MultiEdit', ...hook('after-edit')[0] }, { matcher: 'Bash', ...hook('after-shell')[0] }],
      Stop: hook('stop'),
    },
  });
  out['.github/workflows/quality.yml'] = `name: Quality gate
on:
  push:
    branches: [main]
  pull_request:
jobs:
  verify:
    runs-on: ubuntu-24.04
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0
      - uses: pnpm/action-setup@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22
          cache: pnpm
      - run: pnpm install --frozen-lockfile
      - run: pnpm verify
        env:
          QUALITY_GATE_SINCE: \${{ github.event.before }}
`;

  // The domain: the only home of the business rules.
  out['packages/domain/package.json'] = json({
    name: `${scope}/domain`,
    version: '0.0.0',
    private: true,
    type: 'module',
    description: fr ? `Règles métier de ${a.name} : la seule source des règles.` : `Business rules of ${a.name}: their only home.`,
    types: './src/index.ts',
    exports: { '.': { types: './src/index.ts', node: './dist/index.js', default: './src/index.ts' } },
    main: './dist/index.js',
    scripts: { test: 'vitest run', typecheck: 'tsc --noEmit', build: 'esbuild src/index.ts --bundle --platform=neutral --format=esm --outfile=dist/index.js', mutation: 'stryker run' },
    devDependencies: { '@narisraz/quality-gate': VERSIONS.qualityGate, '@types/node': VERSIONS.typesNode, esbuild: VERSIONS.esbuild, 'fast-check': VERSIONS.fastCheck, typescript: VERSIONS.typescript, vitest: VERSIONS.vitest },
  });
  out['packages/domain/tsconfig.json'] = json({ extends: '../../tsconfig.base.json', compilerOptions: { noEmit: true, types: ['node'] }, include: ['src', 'rules'] });
  out['packages/domain/vitest.config.ts'] = `import { configDefaults, defineConfig } from 'vitest/config';

// No rule yet is not a failure; a crashed mutation run can leave its sandbox behind: never run it.
export default defineConfig({ test: { passWithNoTests: true, exclude: [...configDefaults.exclude, '**/.stryker-tmp/**'] } });
`;
  out['packages/domain/stryker.config.json'] = json({
    $schema: '../../node_modules/@stryker-mutator/core/schema/stryker-schema.json',
    testRunner: 'vitest',
    plugins: ['@stryker-mutator/vitest-runner'],
    mutate: ['src/**/*.ts', '!src/**/*.test.ts', '!src/index.ts'],
    reporters: ['clear-text', 'progress', 'json'],
    jsonReporter: { fileName: 'reports/mutation/mutation.json' },
    incremental: true,
    incrementalFile: 'reports/mutation/stryker-incremental.json',
    coverageAnalysis: 'perTest',
    allowEmpty: true,
    thresholds: { high: 90, low: 80, break: 80 },
    tempDirName: '.stryker-tmp',
  });
  out['packages/domain/src/index.ts'] = fr
    ? `// L'entrée publique du domaine : les applis n'importent que d'ici, chaque contexte y expose son index.ts.\n// Chaque règle arrive par \`quality-gate task\` : règle écrite et validée, test rouge, code minimal.\nexport * from './${ctx}';\n`
    : `// The domain's public entry: the apps import only from here, each context exposes its index.ts.\n// Each rule comes through \`quality-gate task\`: rule written and validated, red test, minimal code.\nexport * from './${ctx}';\n`;
  Object.assign(out, contextFiles(a, ctx, fr));
  out['packages/domain/rules/.gitkeep'] = '';
  out['knowledge/.gitkeep'] = '';
  out['docs/journal/.gitkeep'] = '';

  if (a.web) Object.assign(out, webFiles(a, scope, fr));
  if (a.api) Object.assign(out, apiFiles(a, scope, fr));

  out['docs/decisions/0001-stack.md'] = decisionText(a, scope, fr);
  out['CLAUDE.md'] = claudeText(a, scope, fr);
  Object.assign(out, skillFiles(a.lang));
  out['README.md'] = readmeText(a, fr);
  return out;
}

/** One business context in every part of the project: the domain (model, events, ports, glossary), the API layers, the web folder. */
function contextFiles(a, ctx, fr) {
  const d = `packages/domain/src/${ctx}`;
  const out = {
    [`${d}/index.ts`]: fr ? `// La face publique du contexte ${ctx} : les autres contextes et les applis n'importent que d'ici.\nexport {};\n` : `// The public face of the context ${ctx}: other contexts and the apps import only from here.\nexport {};\n`,
    [`${d}/glossary.md`]: fr
      ? `# Glossaire : ${ctx}\n\nLes mots de ce contexte, validés comme une règle (\`quality-gate validate ${d}/glossary.md --by <nom>\`). Le code les emploie tels quels.\n`
      : `# Glossary: ${ctx}\n\nThe words of this context, validated like a rule (\`quality-gate validate ${d}/glossary.md --by <name>\`). The code uses them as they are.\n`,
    [`${d}/model/.gitkeep`]: '', [`${d}/events/.gitkeep`]: '', [`${d}/ports/.gitkeep`]: '',
    'packages/domain/src/shared/.gitkeep': '',
  };
  if (a.api) for (const layer of ['application', 'infrastructure', 'http']) out[`apps/api/src/${ctx}/${layer}/.gitkeep`] = '';
  if (a.api) out['apps/api/src/platform/.gitkeep'] = '';
  if (a.web) out[`apps/web/src/${ctx}/.gitkeep`] = '';
  return out;
}

function webFiles(a, scope, fr) {
  return {
    'apps/web/package.json': json({
      name: `${scope}/web`, version: '0.0.0', private: true, type: 'module',
      scripts: { dev: 'vite', build: 'tsc --noEmit && vite build', preview: 'vite preview', typecheck: 'tsc --noEmit' },
      dependencies: { [`${scope}/domain`]: 'workspace:*', react: VERSIONS.react, 'react-dom': VERSIONS.react },
      devDependencies: { '@types/react': VERSIONS.typesReact, '@types/react-dom': VERSIONS.typesReact, '@vitejs/plugin-react': VERSIONS.viteReact, typescript: VERSIONS.typescript, vite: VERSIONS.vite },
    }),
    'apps/web/tsconfig.json': json({ extends: '../../tsconfig.base.json', compilerOptions: { lib: ['ES2022', 'DOM', 'DOM.Iterable'], jsx: 'react-jsx', noEmit: true, types: ['vite/client'] }, include: ['src'] }),
    'apps/web/vite.config.ts': `import { defineConfig } from 'vite';\nimport react from '@vitejs/plugin-react';\n\nexport default defineConfig({ plugins: [react()], build: { outDir: 'dist', emptyOutDir: true } });\n`,
    'apps/web/index.html': `<!doctype html>\n<html lang="${a.lang}">\n  <head>\n    <meta charset="utf-8" />\n    <meta name="viewport" content="width=device-width, initial-scale=1" />\n    <meta name="color-scheme" content="light dark" />\n    <title>${a.name}</title>\n  </head>\n  <body>\n    <div id="root"></div>\n    <script type="module" src="/src/main.tsx"></script>\n  </body>\n</html>\n`,
    'apps/web/src/main.tsx': `import { StrictMode } from 'react';\nimport { createRoot } from 'react-dom/client';\n\ncreateRoot(document.getElementById('root')!).render(\n  <StrictMode>\n    <main style={{ fontFamily: 'system-ui, sans-serif', padding: 24 }}>\n      <h1>${a.name}</h1>\n    </main>\n  </StrictMode>,\n);\n`,
  };
}

function apiFiles(a, scope, fr) {
  return {
    'apps/api/package.json': json({
      name: `${scope}/api`, version: '0.0.0', private: true, type: 'module',
      scripts: { build: 'tsc -p tsconfig.build.json', start: 'node dist/main.js', test: 'vitest run', typecheck: 'tsc --noEmit', pretest: `pnpm --filter ${scope}/domain build` },
      dependencies: { [`${scope}/domain`]: 'workspace:*', '@nestjs/common': VERSIONS.nest, '@nestjs/core': VERSIONS.nest, '@nestjs/platform-express': VERSIONS.nest, express: VERSIONS.express, 'reflect-metadata': VERSIONS.reflectMetadata, rxjs: VERSIONS.rxjs },
      devDependencies: { '@nestjs/testing': VERSIONS.nest, '@types/express': VERSIONS.typesExpress, '@types/node': VERSIONS.typesNode, '@types/supertest': VERSIONS.typesSupertest, supertest: VERSIONS.supertest, typescript: VERSIONS.typescript, vitest: VERSIONS.vitest },
    }),
    'apps/api/tsconfig.json': json({ extends: '../../tsconfig.base.json', compilerOptions: { outDir: 'dist', rootDir: '.', experimentalDecorators: true, emitDecoratorMetadata: true, isolatedModules: false, declaration: false, noEmit: true, types: ['node'] }, include: ['src', 'test'] }),
    'apps/api/tsconfig.build.json': json({ extends: './tsconfig.json', compilerOptions: { noEmit: false, rootDir: 'src', outDir: 'dist', sourceMap: true }, include: ['src'] }),
    'apps/api/vitest.config.ts': `import { defineConfig } from 'vitest/config';\n\nexport default defineConfig({ test: { include: ['test/**/*.test.ts'] } });\n`,
    'apps/api/src/app.module.ts': `import { Controller, Get, Module } from '@nestjs/common';\n\n/** ${fr ? 'Répond quand le serveur est en marche (sonde de l’hébergeur).' : 'Answers when the server is up (the host\'s probe).'} */\n@Controller()\nexport class HealthController {\n  @Get('health')\n  health() {\n    return { ok: true };\n  }\n}\n\n@Module({ controllers: [HealthController] })\nexport class AppModule {}\n`,
    'apps/api/src/main.ts': `import 'reflect-metadata';\nimport { NestFactory } from '@nestjs/core';\nimport { AppModule } from './app.module.js';\n\nconst app = await NestFactory.create(AppModule);\nawait app.listen(Number(process.env.PORT ?? 3000));\n`,
    'apps/api/test/health.test.ts': `import 'reflect-metadata';\nimport { Test } from '@nestjs/testing';\nimport request from 'supertest';\nimport { afterAll, beforeAll, expect, it } from 'vitest';\nimport type { INestApplication } from '@nestjs/common';\nimport { AppModule } from '../src/app.module';\n\nlet app: INestApplication;\nbeforeAll(async () => {\n  app = (await Test.createTestingModule({ imports: [AppModule] }).compile()).createNestApplication();\n  await app.init();\n});\nafterAll(() => app.close());\n\nit('${fr ? 'répond sur /health' : 'answers on /health'}', async () => {\n  const r = await request(app.getHttpServer()).get('/health');\n  expect(r.body).toEqual({ ok: true });\n});\n`,
  };
}

function decisionText(a, scope, fr) {
  const parts = [`packages/domain (${scope}/domain)`, ...(a.web ? ['apps/web (Vite + React)'] : []), ...(a.api ? ['apps/api (NestJS)'] : [])];
  return fr ? `# 0001 Choix de la stack

Date : ${new Date().toISOString().slice(0, 10)}

## Contexte
Projet créé avec \`npm create @narisraz\` : du code écrit surtout par des agents IA, qui doit rester fiable et lisible par un humain.

## Décision
Monorepo pnpm, TypeScript strict. ${parts.join(', ')}.
Le domaine est la seule source des règles métier : pur (ni framework, ni base, ni réseau), les applis l'importent par son entrée publique.
Garde-fous : @narisraz/quality-gate (règles validées par un humain, TDD imposé, couverture du diff, mutation, anti-doublon, carte du code).

## Conséquences
Toute règle métier passe par \`quality-gate task\`. Un nouveau module ou une nouvelle dépendance demande une fiche dans ce dossier.
` : `# 0001 Choice of stack

Date: ${new Date().toISOString().slice(0, 10)}

## Context
Project created with \`npm create @narisraz\`: code written mostly by AI agents, which must stay reliable and readable by a human.

## Decision
pnpm monorepo, strict TypeScript. ${parts.join(', ')}.
The domain is the only home of the business rules: pure (no framework, database or network), the apps import its public entry.
Guards: @narisraz/quality-gate (human-validated rules, enforced TDD, diff coverage, mutation, no duplicates, map of the code).

## Consequences
Every business rule goes through \`quality-gate task\`. A new module or dependency needs a record in this folder.
`;
}

function claudeText(a, scope, fr) {
  return fr ? `# Règles de travail ${a.name}

Répondre en français. Code technique en anglais ou en français, au choix du projet ; textes de l'interface en français.

## Technique
- \`packages/domain\` (${scope}/domain) est la seule source des règles métier ; les applis l'importent par son entrée publique.
- Architecture par contexte métier (contrôle \`architecture\`, les hooks refusent un fichier mal rangé) : \`packages/domain/src/<contexte>/{model,events,ports}/\` + \`index.ts\` + \`glossary.md\`${a.api ? ', \`apps/api/src/<contexte>/{application,infrastructure,http}/\`' : ''} ; \`shared/\`${a.api ? ' et \`platform/\`' : ''} pour le reste. Un contexte n'entre dans un autre que par son \`index.ts\`${a.api ? ', ses cas d’usage ou un événement' : ''}. Un type exporté par fichier, nommé comme le fichier. Structure en anglais, mots du domaine en ${a.domainLang === 'en' ? 'anglais' : 'français'}.
- Avant de pousser : \`pnpm verify\` (build, typecheck, tests, garde-fous, mutation).
- Ne jamais inventer de chiffres affichés aux utilisateurs.

## Garde-fous qualité (\`@narisraz/quality-gate\`, \`quality.config.json\`)
- Mode agile : l'agent est le dev, la personne qui le lance est le client. Lui demander quand le besoin ou son critère d'acceptation n'est pas clair (\`npx quality-gate task ask\`), lui montrer chaque petite livraison.
- Démarche imposée par \`npx quality-gate task\` (les hooks de \`.claude/settings.json\` refusent l'étape sautée) : \`task start\`, \`task classify\`, règle écrite dans \`packages/domain/rules/\` puis validée par un humain, test rouge (\`task red\`), code minimal (\`task green\`), remaniement SOLID, \`task done --refactored "…"\`.
- Nouveau module ou dépendance : \`npx quality-gate decision "<titre>"\`.
- Ne jamais relever une ligne de base (\`quality/*.json\`) ni le seuil de mutation pour faire passer un contrôle : corriger le code. Ne jamais lancer \`rules:validate\` sans l'accord écrit du client.
` : `# Working rules for ${a.name}

## Technical
- \`packages/domain\` (${scope}/domain) is the only home of the business rules; the apps import its public entry.
- Architecture by business context (\`architecture\` check, the hooks refuse a misplaced file): \`packages/domain/src/<context>/{model,events,ports}/\` + \`index.ts\` + \`glossary.md\`${a.api ? ', \`apps/api/src/<context>/{application,infrastructure,http}/\`' : ''}; \`shared/\`${a.api ? ' and \`platform/\`' : ''} for the rest. A context enters another only through its \`index.ts\`${a.api ? ', its use cases or an event' : ''}. One exported type per file, named after the file. Structure in English, domain words in ${a.domainLang === 'fr' ? 'French' : 'English'}.
- Before pushing: \`pnpm verify\` (build, typecheck, tests, gates, mutation).
- Never invent figures shown to users.

## Quality gates (\`@narisraz/quality-gate\`, \`quality.config.json\`)
- Agile: the agent is the dev, the person who launches it is the client. Ask them when the need or its acceptance is unclear (\`npx quality-gate task ask\`), show them each small delivery.
- Routine enforced by \`npx quality-gate task\` (the hooks in \`.claude/settings.json\` refuse a skipped step): \`task start\`, \`task classify\`, rule written in \`packages/domain/rules/\` then validated by a human, red test (\`task red\`), minimal code (\`task green\`), SOLID refactor, \`task done --refactored "…"\`.
- New module or dependency: \`npx quality-gate decision "<title>"\`.
- Never raise a baseline (\`quality/*.json\`) or the mutation threshold to pass a check: fix the code. Never run \`rules:validate\` without the client's written agreement.
`;
}

function readmeText(a, fr) {
  const live = a.live ? (fr
    ? `\n## Suivi en direct\nLes sessions Claude Code envoient leurs étapes à ${a.live}/suivi. Chaque session a besoin de \`QUALITY_GATE_LIVE_TOKEN\` (ton jeton d'agent, le même pour tous tes projets, jamais commité).\n`
    : `\n## Live follow-up\nClaude Code sessions send their steps to ${a.live}/suivi. Each session needs \`QUALITY_GATE_LIVE_TOKEN\` (your agent token, the same for all your projects, never committed).\n`) : '';
  return fr ? `# ${a.name}

- \`pnpm verify\` : tout ce que la CI vérifie.
- \`npx quality-gate task start "<la demande>"\` : commencer une tâche (voir AGENTS.md).
- Carte du code : docs/architecture.md. Journal : docs/journal/. Décisions : docs/decisions/.
${live}` : `# ${a.name}

- \`pnpm verify\`: everything the CI checks.
- \`npx quality-gate task start "<the request>"\`: start a task (see AGENTS.md).
- Map of the code: docs/architecture.md. Journal: docs/journal/. Decisions: docs/decisions/.
${live}`;
}

const run = (cwd, cmd, args) => execFileSync(cmd, args, { cwd, stdio: 'inherit' });

export default async function create(args) {
  const a = await answers(args);
  const dir = resolve(a.folder);
  if (existsSync(dir) && readdirSync(dir).filter((f) => f !== '.git').length) throw new Error(`${dir} is not empty: pick a new folder.`);
  const all = files(a);
  for (const [path, text] of Object.entries(all)) {
    const full = join(dir, path);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, text);
  }
  chmodSync(join(dir, '.githooks/pre-commit'), 0o755);
  chmodSync(join(dir, '.githooks/commit-msg'), 0o755);
  const say = (m) => (a.prompts ? a.prompts.log.step(m) : console.log(`• ${m}`));
  say(`${Object.keys(all).length} files written in ${dir}`);
  if (!existsSync(join(dir, '.git'))) run(dir, 'git', ['init', '-q', '-b', 'main']);
  if (a.install) {
    say('pnpm install');
    run(dir, 'pnpm', ['install']);
    const qg = (...x) => run(dir, 'pnpm', ['exec', 'quality-gate', ...x]);
    qg('init');
    qg('map', '--write');
    run(dir, 'git', ['add', '-A']);
    run(dir, 'git', ['-c', 'core.hooksPath=/dev/null', 'commit', '-q', '-m', `${a.name}: project created with npm create @narisraz`]);
  }
  const next = [
    `cd ${a.folder}`,
    ...(a.install ? [] : ['pnpm install && pnpm exec quality-gate init && pnpm exec quality-gate map --write']),
    'pnpm verify',
    ...(a.repo ? [`git remote add origin git@github.com:${a.repo}.git && git push -u origin main`] : []),
    ...(a.live ? [a.lang === 'fr' ? 'export QUALITY_GATE_LIVE_TOKEN=<ton jeton d’agent, le même pour tous tes projets>   # suivi en direct' : 'export QUALITY_GATE_LIVE_TOKEN=<your agent token, the same for all projects>   # live follow-up'] : []),
    a.lang === 'fr' ? 'claude   # puis : npx quality-gate task start "<la demande>"' : 'claude   # then: npx quality-gate task start "<the request>"',
  ];
  const ready = `${a.lang === 'fr' ? 'Prêt' : 'Ready'}.\n${next.map((l) => `  ${l}`).join('\n')}`;
  if (a.prompts) a.prompts.outro(ready);
  else console.log(`\n${ready}`);
  return true;
}
