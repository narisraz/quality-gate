/**
 * `quality-gate review [--since YYYY-MM-DD] [--json] [--write]`: what the work delivered over a period (today by
 * default), read from what the project already keeps: the task journal, the rules lock, the decisions, git and the
 * debt baselines. Nothing is estimated: each figure comes from a file or a commit.
 *
 *   (default)   the review in Markdown, in the language of the docs
 *   --json      the same data, for a presentation built from it (the `bilan` / `review` skill)
 *   --write     also writes <docs>/reviews/<since>.md
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { git } from './tdd.mjs';
import { readLock, ruleFiles, ruleTitles, fileSha } from './checks/rules.mjs';
import { decisionFiles } from './docs.mjs';

const DEBT = ['baseline.json', 'known-violations.json', 'known-clones.json', 'known-reuse.json', 'known-knowledge.json', 'known-constants.json'];

const LABELS = {
  en: {
    title: 'Review', since: 'since', tasks: 'Delivered tasks', noTask: 'No task delivered in the journal.', acceptance: 'acceptance',
    questions: 'questions to the client', rules: 'Rules validated', waiting: 'rules waiting for validation', decisions: 'Decisions',
    work: 'Work', commits: 'commits', files: 'files changed', testFiles: 'test files', debt: 'Known debt (can only shrink)',
    mutation: 'Mutation score now', none: 'None.', by: 'by', dropped: 'Requests dropped by the client',
  },
  fr: {
    title: 'Bilan', since: 'depuis le', tasks: 'Tâches livrées', noTask: 'Aucune tâche livrée dans le journal.', acceptance: 'critère',
    questions: 'questions au client', rules: 'Règles validées', waiting: 'règles en attente de validation', decisions: 'Décisions',
    work: 'Travail', commits: 'commits', files: 'fichiers modifiés', testFiles: 'fichiers de test', debt: 'Dette connue (ne peut que baisser)',
    mutation: 'Score de mutation actuel', none: 'Aucune.', by: 'par', dropped: 'Demandes abandonnées par le client',
  },
};

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** Items in a baseline, whatever its shape: a list, lists by key, or entries by key (a lint value counts once). */
export function debtCount(v) {
  if (Array.isArray(v)) return v.length;
  if (!v || typeof v !== 'object') return 0;
  const values = Object.values(v);
  if (values.length && values.every(Array.isArray)) return values.reduce((s, x) => s + x.length, 0);
  return values.length;
}

/** One journal entry: its title, date, criterion, kind, and the questions asked to the client. */
function journalEntry(text, file) {
  const section = (title) => {
    const m = text.match(new RegExp(`^## ${title}\\n([\\s\\S]*?)(?=^## |$(?![\\s\\S]))`, 'm'));
    return m ? m[1].split('\n').filter((l) => l.startsWith('- ') && l !== '- ' && l.trim() !== '-').map((l) => l.slice(2)) : [];
  };
  const field = (re) => text.match(re)?.[1]?.trim();
  return {
    file,
    title: field(/^# (.+)$/m) ?? file,
    date: field(/^_(\d{4}-\d{2}-\d{2})_$/m) ?? file.match(/(\d{4}-\d{2}-\d{2})/)?.[1],
    acceptance: field(/^\*\*(?:Acceptance \(client\)|Critère d’acceptation \(client\))\*\*\s?: (.+)$/m),
    kind: field(/^\*\*(?:Kind|Type)\*\*\s?: (.+)$/m),
    cancelled: field(/^\*\*(?:Cancelled by the client|Abandonnée par le client)\*\*\s?: (.+)$/m) ?? null,
    questions: section('(?:Questions to the client|Questions au client)'),
    tests: section('Tests'),
    code: section('Code'),
  };
}

export function reviewData(cfg, since = today()) {
  const journalDir = join(cfg.root, cfg.docs.dir, 'journal');
  const tasks = (existsSync(journalDir) ? readdirSync(journalDir).filter((f) => f.endsWith('.md')).sort() : [])
    .map((f) => journalEntry(readFileSync(join(journalDir, f), 'utf8'), relative(cfg.root, join(journalDir, f))))
    .filter((t) => t.date && t.date >= since);

  const lock = readLock(cfg);
  const rulesValidated = Object.entries(lock).filter(([, e]) => e.on >= since).map(([file, e]) => ({ file, by: e.validatedBy, on: e.on, titles: existsSync(join(cfg.root, file)) ? ruleTitles(cfg, file) : [] }));
  const rulesWaiting = ruleFiles(cfg).filter((f) => !lock[f] || lock[f].sha256 !== fileSha(cfg, f)).length;

  const decisionsDir = join(cfg.root, cfg.docs.dir, 'decisions');
  const decisions = decisionFiles(cfg).map((f) => ({ file: f, text: readFileSync(join(decisionsDir, f), 'utf8') }))
    .map(({ file, text }) => ({ file, title: text.match(/^# (.+)$/m)?.[1] ?? file, date: text.match(/^_(\d{4}-\d{2}-\d{2})_$/m)?.[1] }))
    .filter((d) => d.date && d.date >= since);

  const after = `${since} 00:00`;
  const commits = (git(cfg, 'log', `--since=${after}`, '--no-merges', '--format=%h%x09%s').stdout ?? '').split('\n').filter(Boolean).map((l) => ({ sha: l.split('\t')[0], subject: l.split('\t')[1] }));
  // The base is the parent of the oldest commit of the period (commit dates can be out of order after a rebase).
  const oldest = (git(cfg, 'rev-list', `--since=${after}`, '--no-merges', 'HEAD').stdout ?? '').trim().split('\n').filter(Boolean).at(-1);
  const parent = oldest ? git(cfg, 'rev-parse', '--verify', '--quiet', `${oldest}^`) : null;
  const base = parent?.status === 0 ? parent.stdout.trim() : oldest ? '' : (git(cfg, 'rev-parse', 'HEAD').stdout ?? '').trim();
  let files = 0, added = 0, removed = 0, testFiles = 0;
  const testRe = new RegExp(cfg.tests.pattern);
  if (commits.length) {
    const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';
    const numstat = git(cfg, 'diff', '--numstat', base || EMPTY_TREE, 'HEAD').stdout;
    for (const l of (numstat ?? '').split('\n').filter(Boolean)) {
      const [a, d, f] = l.split('\t');
      files++; added += Number(a) || 0; removed += Number(d) || 0;
      if (testRe.test(f)) testFiles++;
    }
  }

  const debt = DEBT.filter((name) => existsSync(cfg.statePath(name))).map((name) => {
    const now = debtCount(JSON.parse(readFileSync(cfg.statePath(name), 'utf8')));
    const old = base ? git(cfg, 'show', `${base}:${cfg.stateRel(name)}`) : null;
    let before = null;
    if (old && old.status === 0) try { before = debtCount(JSON.parse(old.stdout)); } catch { /* not JSON then */ }
    return { name, before, now };
  });

  let mutation = null;
  const report = join(cfg.root, ...(cfg.mutation?.report ?? 'packages/domain/reports/mutation/mutation.json').split('/'));
  if (existsSync(report)) {
    try {
      const r = JSON.parse(readFileSync(report, 'utf8'));
      let detected = 0, undetected = 0;
      for (const f of Object.values(r.files ?? {})) for (const m of f.mutants ?? []) {
        if (m.status === 'Killed' || m.status === 'Timeout') detected++;
        else if (m.status === 'Survived' || m.status === 'NoCoverage') undetected++;
      }
      if (detected + undetected) mutation = Math.round((1000 * detected) / (detected + undetected)) / 10;
    } catch { /* no score */ }
  }

  return { since, until: new Date().toISOString(), repo: cfg.repo ?? null, tasks, rulesValidated, rulesWaiting, decisions, commits, work: { files, added, removed, testFiles }, debt, mutation };
}

export function reviewMarkdown(cfg, d) {
  const t = LABELS[cfg.docs?.lang] ?? LABELS.en;
  const out = [`# ${t.title} ${t.since} ${d.since}`, ''];
  const delivered = d.tasks.filter((k) => !k.cancelled), dropped = d.tasks.filter((k) => k.cancelled);
  out.push(`## ${t.tasks} (${delivered.length})`, '');
  if (!delivered.length) out.push(t.noTask);
  for (const k of delivered) out.push(`- **${k.title}**${k.acceptance ? ` (${t.acceptance} : ${k.acceptance})` : ''}${k.questions.length ? `, ${k.questions.length} ${t.questions}` : ''}`);
  if (dropped.length) out.push('', `## ${t.dropped} (${dropped.length})`, '', ...dropped.map((k) => `- **${k.title}** : ${k.cancelled}`));
  out.push('', `## ${t.rules} (${d.rulesValidated.length})`, '');
  if (!d.rulesValidated.length) out.push(t.none);
  for (const r of d.rulesValidated) out.push(`- ${r.titles[0] ?? r.file} (${t.by} ${r.by})`);
  if (d.rulesWaiting) out.push('', `${d.rulesWaiting} ${t.waiting}.`);
  out.push('', `## ${t.decisions} (${d.decisions.length})`, '');
  if (!d.decisions.length) out.push(t.none);
  for (const x of d.decisions) out.push(`- ${x.title}`);
  out.push('', `## ${t.work}`, '', `- ${d.commits.length} ${t.commits}, ${d.work.files} ${t.files} (+${d.work.added} −${d.work.removed}), ${d.work.testFiles} ${t.testFiles}`);
  if (d.debt.length) {
    out.push('', `## ${t.debt}`, '');
    for (const x of d.debt) out.push(`- ${x.name} : ${x.before === null ? x.now : `${x.before} → ${x.now}`}`);
  }
  if (d.mutation !== null) out.push('', `${t.mutation} : ${String(d.mutation).replace('.', cfg.docs?.lang === 'fr' ? ',' : '.')} %`);
  return out.join('\n') + '\n';
}

export default function review(cfg, args) {
  const i = args.indexOf('--since');
  const since = i >= 0 ? args[i + 1] : today();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(since ?? '')) throw new Error('Usage: quality-gate review [--since YYYY-MM-DD] [--json] [--write]');
  const d = reviewData(cfg, since);
  if (args.includes('--json')) { console.log(JSON.stringify(d, null, 2)); return true; }
  const md = reviewMarkdown(cfg, d);
  if (args.includes('--write')) {
    const dir = join(cfg.root, cfg.docs.dir, 'reviews');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `${since}.md`), md);
  }
  console.log(md);
  return true;
}
