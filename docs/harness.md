# Claude Code hooks

The routine is not left to memory. Five Claude Code hooks, committed in the project's `.claude/settings.json`:

```json
{
  "hooks": {
    "SessionStart": [{ "hooks": [{ "type": "command", "command": "npx --no-install quality-gate hook session-start" }] }],
    "PreToolUse": [{ "matcher": "Edit|Write|MultiEdit", "hooks": [{ "type": "command", "command": "npx --no-install quality-gate hook before-edit" }] }],
    "PostToolUse": [
      { "matcher": "Edit|Write|MultiEdit", "hooks": [{ "type": "command", "command": "npx --no-install quality-gate hook after-edit" }] },
      { "matcher": "Bash", "hooks": [{ "type": "command", "command": "npx --no-install quality-gate hook after-shell" }] }
    ],
    "Stop": [{ "hooks": [{ "type": "command", "command": "npx --no-install quality-gate hook stop" }] }]
  }
}
```

- At the start of a session, the routine and the current step are added to the model's context.
- Before each file the model writes, the step is checked: source code needs a started task; core code
  (`tests.core`) needs the classification, validated rules, answered questions and a red test. A skipped step is
  refused with what to do instead. The task state (`.quality/`, git-ignored) and the rules lock cannot be written.
- After each file, `reuse`, `knowledge`, `constants` and `readable` run (under a second: only the files changed since the last run are read again). A problem is handed back to the
  model at once ("`ajouterJours` already exists in packages/domain/src/dates.ts").
- A file written by a shell command (sed, a heredoc, a script) escapes the edit hooks, so `hook after-shell` runs
  after each shell command and reads git: core code written before the red is refused at once (undo it), and the
  checks run on what changed, until they pass. `task red`, `green`, `status` and `done` read git too: each file changed since the last check goes through the same gate (core code
  written before the red is refused), reaches the live view, and the checks run.
- Each hook records the Claude Code session it runs in. Claude Code loads `.claude/settings.json` only in a session
  opened in the project's folder, and never mid-session: in a session opened elsewhere (a parent folder of several
  repositories) no hook runs. So in a Claude Code session the hooks never saw, `task start`, `classify`, `plan`,
  `guard`, `red`, `green` and `done` are refused ("The hooks of this project are not running in this session"), and the
  live view shows it ("garde-fous débranchés").
- For sessions opened anywhere, `quality-gate hooks --user` installs the hooks in `~/.claude/settings.json` (read by
  every session started afterwards; in a cloud environment, run it in the setup script after
  `npm install -g @narisraz/quality-gate`). `quality-gate hook <which> --anywhere` finds the project of the file written
  (or of the session's folder) and runs that project's own quality-gate there; it leaves a session opened in the
  project itself to the project's hooks, so nothing is checked twice. A shell command may write in a project other than
  the folder the hook is told (`cd ../app && …`), so `after-shell` also runs in every project where a task was started
  in a Claude Code session and is still open (remembered in `~/.quality-gate/tasks.json`).
- After a green, a test changed and still passing is a refactor of the tests only when it adds no test case
  (`it(`, `test(`): a new case asks for behaviour, so `task green` refuses it. It is proven by `task red`, or, for
  code already written, by `task guard` (a planted bug the tests must catch, listed in the journal).
- A file a step of the task (`red`, `green`, `status`, `done`) is the first to see was written where no hook saw it:
  `task done` names it ("No hook saw") and the journal lists it.
- With the live view on, the client can select lines of the task's code and leave a remark. The next file the
  model writes hands it the remark; the model cannot stop while a remark has no reply
  (`quality-gate task reply <n> "<…>"`), and `task done` waits for them too. Remarks and replies go in the journal.
