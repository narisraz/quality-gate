/**
 * Are the project's Claude Code hooks running in this session? Claude Code loads `.claude/settings.json` only from the
 * folder a session was opened in, and never mid-session: a session opened in another folder (a parent folder of several
 * repositories) runs no hook, so nothing checks each write and every step could be skipped unseen.
 *
 * Each hook records the session it runs in (`.quality/hooks.json`); the task's steps are refused in a Claude Code
 * session the hooks never saw. Claude Code gives each command its session (CLAUDE_CODE_SESSION_ID), the same id the
 * hooks receive. Outside Claude Code (a person in a terminal), there is no session to check.
 *
 * For sessions opened anywhere, `quality-gate hooks --user` installs the hooks in the user's settings
 * (~/.claude/settings.json, read by every session): `quality-gate hook <which> --anywhere` finds the project of the file
 * written (or of the session's folder) and runs that project's own quality-gate there. Those sessions are recorded in
 * ~/.quality-gate/sessions.json, since their hooks run for every folder.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { loadConfig, projectRoot } from './config.mjs';

const projectFile = (cfg) => join(cfg.root, '.quality', 'hooks.json');
const userFile = () => join(homedir(), '.quality-gate', 'sessions.json');
const readSeen = (file) => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { sessions: {} });

function remember(file, id) {
  const now = readSeen(file);
  now.sessions[id] = new Date().toISOString();
  mkdirSync(dirname(file), { recursive: true });
  if (!existsSync(join(dirname(file), '.gitignore'))) writeFileSync(join(dirname(file), '.gitignore'), '*\n');
  writeFileSync(file, JSON.stringify(now, null, 2) + '\n');
}

/** A hook ran in this session: remembered, so the task's steps know the hooks are on. */
export function recordHook(cfg, input) {
  if (input?.session_id) remember(projectFile(cfg), input.session_id);
}

/** The Claude Code session this command runs in, or null outside Claude Code. */
export const sessionOf = (env = process.env) => (env.CLAUDECODE ? env.CLAUDE_CODE_SESSION_ID ?? null : null);

/** Why the task cannot move on in this session (its hooks are off), or null. */
export function hooksOff(cfg, env = process.env) {
  const id = sessionOf(env);
  if (!id || readSeen(projectFile(cfg)).sessions[id] || readSeen(userFile()).sessions[id]) return null;
  return `The hooks of this project are not running in this session: Claude Code loads ${join(cfg.root, '.claude/settings.json')} only in a session opened in ${cfg.root}, and they are what checks each step and each write. Open the session in ${cfg.root}, or install the hooks for every folder before the session starts (npx quality-gate hooks --user). Nothing was done.`;
}

const HOOKS = {
  SessionStart: [null, 'session-start'],
  PreToolUse: ['Edit|Write|MultiEdit', 'before-edit'],
  PostToolUse: ['Edit|Write|MultiEdit', 'after-edit'],
  Stop: [null, 'stop'],
};
const SHELL = ['Bash', 'after-shell'];
const anywhereCommand = (which) => `quality-gate hook ${which} --anywhere`;
const hasGateHooks = (file) => existsSync(file) && /quality-gate hook /.test(readFileSync(file, 'utf8'));

/** `quality-gate hooks --user`: the hooks for every session, wherever it is opened; installed once, the rest kept. */
export function installUserHooks() {
  const file = join(homedir(), '.claude', 'settings.json');
  const settings = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
  settings.hooks ??= {};
  const wanted = [...Object.entries(HOOKS).map(([event, [matcher, which]]) => [event, matcher, which]), ['PostToolUse', ...SHELL]];
  for (const [event, matcher, which] of wanted) {
    const list = (settings.hooks[event] ??= []);
    if (list.some((m) => m.hooks?.some((h) => h.command === anywhereCommand(which)))) continue;
    list.push({ ...(matcher ? { matcher } : {}), hooks: [{ type: 'command', command: anywhereCommand(which) }] });
  }
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(settings, null, 2) + '\n');
  console.log(`Hooks installed for every folder in ${file}. They apply to sessions started from now on.`);
  return true;
}

/**
 * `quality-gate hook <which> --anywhere`: finds the project of the file written (or of the session's folder) and runs
 * the hook there, with the project's own quality-gate when it is installed. Left to the project's own hooks when the
 * session was opened in it; a file in no project is left alone.
 */
export async function hookAnywhere(which, input) {
  if (input.session_id) remember(userFile(), input.session_id);
  const file = input.tool_input?.file_path;
  const root = projectRoot(file ? dirname(resolve(input.cwd ?? process.cwd(), file)) : input.cwd ?? process.cwd());
  if (!root) return true;
  const opened = process.env.CLAUDE_PROJECT_DIR && resolve(process.env.CLAUDE_PROJECT_DIR) === root;
  if (opened && hasGateHooks(join(root, '.claude', 'settings.json'))) return true;
  const own = join(root, 'node_modules', '@narisraz', 'quality-gate', 'src', 'cli.mjs');
  if (existsSync(own)) {
    const r = spawnSync(process.execPath, [own, 'hook', which], { cwd: root, input: JSON.stringify(input), stdio: ['pipe', 'inherit', 'inherit'] });
    process.exit(r.status ?? 0);
  }
  process.chdir(root);
  return (await import('./hooks.mjs')).default(loadConfig(root), which, input);
}
