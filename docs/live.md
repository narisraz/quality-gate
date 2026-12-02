# Live view

Each event says where the agent runs (`cloud`, `Mac` or the machine's name) and on which branch, and each task has its own id, so parallel sessions stay apart. A file written comes with its diff since the task started, the whole file (up to 4,000 lines, for the side-by-side old/new view of the page), and the list of every file the task changed (added, modified, deleted, lines added and removed).

With `QUALITY_GATE_LIVE_URL` (or `"live": { "url" }`) and `QUALITY_GATE_LIVE_TOKEN` (an agent token, never committed)
set, each step of the task and each file written (with its new lines) is sent to that server, where the client
watches the work as it happens (equipe-agents serves the page on `/suivi`). A `task ask` question shows up there;
the client answers on their screen and `quality-gate task wait`, run in the background, ends on the answer and wakes the agent with it
(the stop hook keeps the agent from stopping while a question is open and no wait runs). With live on, the agent
cannot answer its own questions. Sending uses a short timeout and never blocks the work.

One token serves all your repositories: each event names its repository (`"repo"` in `quality.config.json`, else the `origin` remote), and the page groups the tasks by project. A new project needs no new token.
