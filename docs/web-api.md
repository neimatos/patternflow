# HTTP API

**English** | [Português (Brasil)](pt-BR/web-api.md)

`patternflow serve` exposes the API and the dashboard on one port. Every `/api`
request needs the token printed at start (`--token <t>` or `FACTORY_TOKEN`
sets it; the default port is 4321, `--port`): send it in the `x-factory-token`
header (a `t` query parameter is accepted for `GET` only).

## Projects

The server serves every project in `~/.patternflow/projects.json`. The project
of the folder where `serve` starts is added automatically.

| Request | Body | Effect |
|---|---|---|
| `GET /api/projects` | | Registered projects with driver state, pending gates, live sessions and last run |
| `POST /api/projects` | `{ root }` | Registers a repository that has `.patternflow-ai-factory` |
| `DELETE /api/projects/<id>` | | Removes it from the registry; the repository is not touched |

Every other route is scoped to one project: `/api/p/<id>/...`, except the
kit's documents:

| Request | Effect |
|---|---|
| `GET /api/docs` | The documents by topic, and the ones each dashboard page's `?` opens |
| `GET /api/docs/<id>?lang=en\|pt-BR` | One document's Markdown, from the installed package, in Portuguese when it exists; with its path and GitHub link |
| `GET /docs-img/<name>` | An image of `docs/images/` the documents show (no token: they are public) |

## Read

| Request | Returns |
|---|---|
| `GET /api/p/<id>/project` | Name, repos, base branch, milestones, driver pid, models, lanes, lane stats |
| `GET /api/p/<id>/runs` | Runs, newest first, each with its `source`: `working tree` or the git ref that holds it |
| `GET /api/p/<id>/runs/<runId>` | Summary of one run |
| `GET /api/p/<id>/runs/<runId>/events?after=<n>` | Events of the run |
| `GET /api/p/<id>/runs/<runId>/metrics` | Tool calls by session, by agent and by tool, with failures and denials |
| `GET /api/p/<id>/runs/<runId>/gantt` | The run cut into phase segments per task, with start and end times |
| `GET /api/p/<id>/timing?tasks=<n>` | The last `n` finished tasks (15 by default, 60 at most) with minutes per phase, total and waiting time |
| `GET /api/p/<id>/runs/<runId>/journal` | The run journal (Markdown) |
| `GET /api/p/<id>/events/current?after=<n>` | Events of the live stream |
| `GET /api/p/<id>/events/stream` | Server-sent events: one message per new event; a `reset` event when a new run starts |
| `GET /api/p/<id>/sessions` | Claude Code sessions of the project on this machine |
| `GET /api/p/<id>/sessions/<sessionId>` | One session as a tree of its subagents and their calls |
| `GET /api/p/<id>/tasks` | Backlog entries of `TODO.md` with their run state |
| `GET /api/p/<id>/gates` | Pending lane gates with the report |
| `GET /api/p/<id>/registry` | Pattern registry entries |
| `GET /api/p/<id>/box` | The pack blocks with their state in the project, the design tokens, the icon set and the stack with its suggestion |

Events follow `.patternflow-ai-factory/docs/50-standards/EVENT-SCHEMA.md`.

## Act

| Request | Body | Effect |
|---|---|---|
| `POST /api/p/<id>/run` | `{ once?, task?, lane?, laneGate?, targetBase?, approve? }` | Starts the driver detached. `409` when one is already running |
| `POST /api/p/<id>/control` | `{ cmd, task?, milestone? }` | Writes a control command (`pause`, `resume`, `kill`, `skip`, `retry`, `approve`, `start_task`) |
| `POST /api/p/<id>/gates/<task>/answer` | `{ confirmed: true }` or `{ lane, reasoning }` | Answers a lane gate |
| `POST /api/p/<id>/fetch` | | Runs `git fetch --all --prune` so runs pushed from elsewhere become visible |

The API accepts only these commands and fields, each validated; anything
else is refused or dropped. It never takes a free-form command, and
`set_cap` is not accepted here (it is a control file the owner writes).

## Phases

Timing uses six fixed phases: Plan, Spec, Build, Verify, Review and Close.
Planning and routing sessions are Plan. Inside a task session, an agent's
phase runs from its launch to the next launch in that session, because agents
are usually launched in the background and the end of the call does not say
when the agent finished. Agents launched within ten seconds of each other
share one phase, named after the first. The session's own work, and any agent
a project defines beyond the core ones, is Build.

A task's total is the sum of its phases. The Timing chart draws one column
per task, stacked by phase, so the height of the column is that total.

## Where the data comes from

| View | Source |
|---|---|
| Runs, tool calls | The run ledgers (`.patternflow-ai-factory/loop/journal/<run>.ndjson`), which are tracked files: read from the working tree and from every local and remote-tracking branch |
| Live | The live stream file of the checkout |
| Sessions | Claude Code transcripts under `~/.claude/projects/`, one folder per repository root; each subagent has its own transcript, so calls are attributed exactly |

Session views can contain command output. Common credential shapes are masked
before anything is sent, and `serve --no-output` leaves command output out.

A cloud session cannot reach a dashboard on your machine. Its runs reach it
through git: the driver publishes the run records on the `patternflow-records`
branch, and the dashboard reads them after a fetch. With `records.transcripts`
on, the session trees of those runs come the same way and appear in Sessions
with the branch as their source. Sessions that are not part of a loop run stay
on the machine that ran them.

## Snapshot

```bash
patternflow serve --snapshot <file> [--runs <n>] [--sessions <n>] [--no-output]
```

Writes the dashboard of the current project as one self-contained page and
starts no server: the page `serve` sends, with the answers of every read
route above embedded in it. It is for where no browser reaches the server, a
provider's cloud session, which publishes the file its own way (in Claude
Code, the `patternflow-dashboard` skill publishes it as a private Artifact;
see [running.md](running.md)).

- Every page and document is there, with every run's summary, phases and tool
  metrics. The events and journal of the newest 10 runs and the trees of the
  newest 20 sessions are carried in full (`--runs`, `--sessions`); the page
  stays under 12 MB, leaving older ones out first.
- It only shows: no route that changes something exists behind it, so the
  buttons that run, pause, answer a gate or fetch are off or say so.
- It makes no network request and needs no token. Whoever has the file has
  its content: the same masking as the session views applies, and
  `--no-output` leaves command output out.

## Tool-call attribution

In run ledgers, each `session.tool` event carries the session id. Calls made inside a subagent
also carry `agentType` and `agentId` when Claude Code provides them. Where it
does not, the metrics attribute a call to the agent most recently launched in
that session.
