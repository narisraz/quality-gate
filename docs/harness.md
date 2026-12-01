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
- With the live view on, the client can select lines of the task's code and leave a remark. The next file the
  model writes hands it the remark; the model cannot stop while a remark has no reply
  (`quality-gate task reply <n> "<…>"`), and `task done` waits for them too. Remarks and replies go in the journal.
