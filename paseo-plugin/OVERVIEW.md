# quality-gate for Paseo

Answer quality-gate's questions and read the task's code without leaving Paseo, on desktop, web and phone.

The plugin reads the questions waiting on the follow-up server (equipe-agents) with the human token, sends your
answer ("oui", a correction, or a free answer), shows the last diff of each file the task wrote, and sends a
notification for every new question. The agents keep running where they run: the token stays on the daemon.

Daemon environment:

- `QUALITY_GATE_HUMAN_TOKEN`: the human token of the follow-up server (required).
- `QUALITY_GATE_LIVE_URL`: the follow-up server (default `https://equipe-agents.fly.dev`).

Development: `npm install`, `npm test`, `npm run typecheck`, then `paseo plugin install <this folder>`.
