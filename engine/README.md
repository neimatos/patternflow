# engine

The code that runs a project's loop. It holds no project data: config and run
data live in the project's `.patternflow-ai-factory/` folder (see `lib/project.mjs`).

| Path | What it is |
|---|---|
| `run.mjs` | The loop driver: its settings, its run state and the main loop (`main`). About 1,100 lines |
| `run/` | The rest of the driver, by concern. With run state, reached through the `RUN` object `run.mjs` binds to each (`bindRun`): `control` (meter, control commands), `sessions` (one CLI session, usage limits, the Sr. PE session, run records), `branches`, `task` (the pipeline session), `planning` (registry, TODO, routing, decision module), `lane-gate`, `lanes` (pattern and mechanical sessions), `execute` (one task to its outcome), `publish`, `adhoc`. Without state: `session` (process and cost), `prompts`, `registry`, `git`, `processes`, `text` |
| `providers/` | The coding CLI that runs each session: Claude Code, or any CLI through `command` ([docs/providers.md](../docs/providers.md)) |
| `gate-answer.mjs` | Writes the owner's answer to a pending lane gate |
| `validate-registry.mjs` | Checks the pattern registry against its contract |
| `hooks/` | Hooks the driver injects into every session it starts |
| `lib/` | Libraries shared by the driver, the hooks and the CLI |
| `decisions/` | Optional decision modules and their calibration store |
| `prompts/` | Prompt templates the driver fills in |
| `env.example` | Template for the decision provider key |

## hooks

| Hook | Event | Effect |
|---|---|---|
| `pack-guard.mjs` | before Read, Glob, Grep | Confines reads to the session's allow-list |
| `bash-guard.mjs` | before Bash | Denies `git push`, `--no-verify`, whole-repo lint, writes to the kit, commits on protected branches |
| `kit-guard.mjs` | before Write, Edit | Denies writes to the kit |
| `emit-event.mjs` | before and after every tool | Appends events to the stream and the run ledger; never blocks |
| `stop-guard.mjs` | Stop | Keeps a session from ending without its result block |

## run

| File | Purpose |
|---|---|
| `session.mjs` | Spawns one session (prompt on stdin, time cap) and computes its cost delta |
| `prompts.mjs` | Loads prompt templates, project overrides first, and fills placeholders |
| `registry.mjs` | Registry entries, repos of an entry, per-repo fields, the lane a plan carries |
| `git.mjs` | Git calls that leave the driver's own files out; remote refs before and after a session |
| `processes.mjs` | Kills a session's process tree and the servers or watchers it left behind |
| `text.mjs` | Result blocks, the first JSON object of a text, directory listings |

## providers

| File | Purpose |
|---|---|
| `index.mjs` | The `provider` setting: validation, loading, model tiers |
| `claude.mjs` | Claude Code: command line, JSON result, caps and usage limits, hook settings |
| `command.mjs` | Any CLI: command template, text or JSON output, its own usage-limit text |

## lib

| File | Purpose |
|---|---|
| `project.mjs` | Finds and loads a project: roots, repos, base branch, config, registry |
| `bash-policy.mjs`, `kit-guard.mjs` | The rules behind the Bash and write hooks |
| `lint-new.mjs` | Lint gate: only the lines a task branch changed |
| `lane-stats.mjs` | Cost and time reference per lane |
| `target-base.mjs`, `task-base.mjs` | Base branch handling |
| `subtasks.mjs`, `pr-per-subtask.mjs`, `adhoc.mjs` | Subtasks, one pull request per subtask, direct changes |
| `done-archive.mjs` | DONE rotation into `docs/20-tasks/archive/`, and finding entries by task id or module |
| `usage-limit.mjs`, `run-lock.mjs` | Usage-limit waits, one driver per project |
| `records.mjs` | Publishes run records on their own branch |
| `transcripts.mjs` | Reads Claude Code session transcripts as a tree of subagents and calls |
| `session-guard.mjs` | For a provider without hooks: puts the kit back after a session and lists what it changed |
| `redact.mjs` | Masks credentials in anything the kit records |
| `schema.mjs` | Validates the config files against `schemas/` (no dependencies) |
| `i18n.mjs`, `model-call.mjs` | Translation module: owner language in, English to the agents; one tool-less model call |
| `packs.mjs`, `tokens.mjs`, `icons.mjs`, `stack.mjs`, `routing.mjs` | Block packs, design tokens, icon libraries, the project's stack, seed routing |

## Rules for changes

- No required dependency.
- A reply block (`LOOP-PLAN`, `LOOP-RESULT`), an event kind or a control
  command is a contract: change it together with the protocol documents in
  `../template/docs/50-standards/`.
- New code goes in the `run/` module of its concern, or in `providers/` or
  `lib/` when it needs no run state, with a test. `run.mjs` keeps the settings,
  the run state and `main`. A module reads or changes the run only through
  `ctx` (the `RUN` object in `run.mjs`): add a getter there, and a setter for a
  `let`, when a module needs a new name.
- Tests: `lib/test/`, `decisions/test/` and `../test/`. The `*-run.test.mjs`
  files run the real driver against temporary git repositories and a stand-in
  CLI.

See [../docs/architecture.md](../docs/architecture.md) for the loop step by step.
