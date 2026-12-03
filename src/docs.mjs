/**
 * Documentation written as the work goes, so the project never depends on one agent's memory:
 *
 *   <docs>/journal/<date>-<task>.md     written by `task done`: request, acceptance, what was reused, questions and
 *                                       answers, tests, code, refactor
 *   <docs>/decisions/NNN-<title>.md     `quality-gate decision "<title>"`; required when a task adds a module or a
 *                                       dependency
 *
 * Headings follow `docs.lang` (en, fr): the journal is read by the people of the project.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { git } from './tdd.mjs';

const LABELS = {
  en: {
    architecture: 'Architecture', generated: 'Generated from the code by `quality-gate map --write`: do not edit by hand.',
    contexts: 'Business contexts and their dependencies', modules: 'Modules and their imports', files: 'files', oneFile: 'file', rules: 'Business rules', rule: 'Rule', file: 'File', status: 'Status',
    validatedBy: 'validated by', notValidated: 'not validated yet', knowledge: 'Knowledge', entry: 'Entry', home: 'Home',
    decisions: 'Decisions', none: 'None yet.', sep: ': ',
    request: 'Request', acceptance: 'Acceptance (client)', kind: 'Kind', reused: 'Reused', questions: 'Questions to the client',
    tests: 'Tests', code: 'Code', refactor: 'Refactor', decisionsMade: 'Decisions', guards: 'Guards (bugs planted, caught by the tests)', notSplit: 'Not split', unhooked: 'Written where no hook saw it', split: 'Split into stories, validated by the client', story: 'Story', remarks: 'Remarks of the client on the code', cancelled: 'Cancelled by the client',
    context: 'Context', choice: 'Choice', alternatives: 'Alternatives set aside', consequences: 'Consequences',
  },
  fr: {
    architecture: 'Architecture', generated: 'Généré depuis le code par `quality-gate map --write` : ne pas modifier à la main.',
    contexts: 'Contextes métier et leurs dépendances', modules: 'Modules et leurs imports', files: 'fichiers', oneFile: 'fichier', rules: 'Règles métier', rule: 'Règle', file: 'Fichier', status: 'État',
    validatedBy: 'validée par', notValidated: 'pas encore validée', knowledge: 'Savoirs', entry: 'Savoir', home: 'Maison',
    decisions: 'Décisions', none: 'Aucune pour l’instant.', sep: ' : ',
    request: 'Demande', acceptance: 'Critère d’acceptation (client)', kind: 'Type', reused: 'Réutilisé', questions: 'Questions au client',
    tests: 'Tests', code: 'Code', refactor: 'Remaniement', decisionsMade: 'Décisions', guards: 'Gardes (bugs plantés, attrapés par les tests)', notSplit: 'Pas découpée', unhooked: 'Écrit sans qu’aucun garde-fou le voie', split: 'Découpage en histoires, validé par le client', story: 'Histoire', remarks: 'Remarques du client sur le code', cancelled: 'Abandonnée par le client',
    context: 'Contexte', choice: 'Choix', alternatives: 'Alternatives écartées', consequences: 'Conséquences',
  },
};
export const label = (cfg) => LABELS[cfg.docs?.lang] ?? LABELS.en;

const slug = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50) || 'task';
const decisionsDir = (cfg) => join(cfg.root, cfg.docs.dir, 'decisions');
export const decisionFiles = (cfg) => (existsSync(decisionsDir(cfg)) ? readdirSync(decisionsDir(cfg)).filter((f) => f.endsWith('.md')).sort() : []);

/** `quality-gate decision "<title>"`: a numbered decision record to fill in. */
export function newDecision(cfg, title) {
  if (!title) throw new Error('Usage: quality-gate decision "<the decision in a few words>"');
  const t = label(cfg);
  const n = String(decisionFiles(cfg).length + 1).padStart(3, '0');
  mkdirSync(decisionsDir(cfg), { recursive: true });
  const file = join(decisionsDir(cfg), `${n}-${slug(title)}.md`);
  writeFileSync(file, [`# ${n}. ${title}`, '', `_${new Date().toISOString().slice(0, 10)}_`, '', `## ${t.context}`, '', '', `## ${t.choice}`, '', '', `## ${t.alternatives}`, '', '', `## ${t.consequences}`, '', ''].join('\n'));
  console.log(`Wrote ${relative(cfg.root, file)}: fill in each section.`);
  return true;
}

/** Dependencies declared in the package.json files of the project, as "<file> <name>". */
function dependencies(read) {
  const out = new Set();
  for (const [file, text] of read) {
    try {
      const pkg = JSON.parse(text);
      for (const k of ['dependencies', 'devDependencies', 'peerDependencies']) for (const name of Object.keys(pkg[k] ?? {})) out.add(`${file} ${name}`);
    } catch { /* not JSON */ }
  }
  return out;
}
const packageFiles = (cfg) => (git(cfg, 'ls-files', '--cached', '--others', '--exclude-standard', 'package.json', '**/package.json').stdout ?? '').split('\n').filter(Boolean);

/** What the task changed in the structure: new modules (since its start) and new dependencies (since its base). */
export function structureChanges(cfg, task, modulesNow, pulledTips = []) {
  const changes = modulesNow.filter((m) => task.modules && !task.modules.includes(m)).map((m) => `new module ${m}`);
  if (task.base) {
    const files = packageFiles(cfg);
    // What a pull brought from other sessions was there before, as the base was.
    const before = new Set([task.base, ...pulledTips].flatMap((c) => [...dependencies(files.map((f) => [f, git(cfg, 'show', `${c}:${f}`).stdout ?? '']))]));
    const now = dependencies(files.map((f) => [f, readFileSync(join(cfg.root, f), 'utf8')]));
    for (const d of now) if (!before.has(d)) changes.push(`new dependency ${d.split(' ')[1]} (${d.split(' ')[0]})`);
  }
  return changes;
}

/** The journal entry of a closed task. */
export function writeJournal(cfg, task, refactored, newDecisions, cancelled = null) {
  const t = label(cfg);
  const day = new Date().toISOString().slice(0, 10);
  const dir = join(cfg.root, cfg.docs.dir, 'journal');
  mkdirSync(dir, { recursive: true });
  let file = join(dir, `${day}-${slug(task.request)}.md`);
  for (let i = 2; existsSync(file); i++) file = join(dir, `${day}-${slug(task.request)}-${i}.md`);
  const list = (xs) => (xs?.length ? xs.map((x) => `- ${x}`) : ['-']);
  writeFileSync(file, [
    `# ${task.request}`, '', `_${day}_`, '',
    ...(cancelled ? [`**${t.cancelled}**${t.sep}${cancelled}`, ''] : []),
    ...(task.story ? [`**${t.story}**${t.sep}${task.story.n}/${task.story.of}, ${task.story.parent}`, ''] : []),
    `**${t.acceptance}**${t.sep}${task.accept ?? '-'}`, '',
    ...(task.split ? [`## ${t.split}`, '', ...task.split.map((s, i) => `${i + 1}. ${s.title} (${s.accept})`), ''] : []),
    `**${t.kind}**${t.sep}${task.kind ?? '-'}`, '',
    `**${t.reused}**${t.sep}${task.existing ?? '-'}`, '',
    `## ${t.questions}`, '', ...list((task.questions ?? []).map((q) => `${q.question} → ${q.answer}`)), '',
    ...(task.remarks?.length ? [`## ${t.remarks}`, '', ...list(task.remarks.map((r) => `${r.file}:${r.from === r.to ? r.from : `${r.from}-${r.to}`} ${r.text} → ${r.reply}`)), ''] : []),
    `## ${t.tests}`, '', ...list(task.testsWritten), '',
    `## ${t.code}`, '', ...list(task.coreWritten), '',
    ...(task.guards?.length ? [`## ${t.guards}`, '', ...list(task.guards.map((g) => `${g.file} : \`${g.find}\` → \`${g.plant}\``)), ''] : []),
    ...(task.notSplit ? [`**${t.notSplit}**${t.sep}${task.notSplit}`, ''] : []),
    ...(task.unhooked?.length ? [`## ${t.unhooked}`, '', ...list(task.unhooked), ''] : []),
    `## ${t.refactor}`, '', refactored || '-', '',
    `## ${t.decisionsMade}`, '', ...list(newDecisions), '',
  ].join('\n'));
  return relative(cfg.root, file);
}
