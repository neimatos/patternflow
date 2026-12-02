# Running the kit

**English** | [Português (Brasil)](pt-BR/running.md)

## Local

```bash
patternflow doctor
```

```bash
patternflow run --once
```

`run --once` executes one task and stops; use it first. `run` with no flag
continues until the planning session reports nothing eligible, a milestone is
reached, or a cap is hit. `patternflow run --help` lists every flag.

When a task is held at a lane gate, the driver prints the report. Answer with
`patternflow gate-answer <task> confirmed`, or with a lane and your reasoning,
and the run continues (or run again if it exited).

## As a Claude Code plugin

Install the plugin (see the README). In a session:

- `/patternflow:init` sets the kit up in the repository;
- `/patternflow:run-loop` starts the driver in the background, relays lane
  gates to you in chat and reports task results;
- `/patternflow:dashboard` starts the web interface.

The plugin puts `patternflow` on the session's PATH. Its optional dependencies
are installed by Claude Code from the lockfile.

## In a cloud session

Cloud sessions do not load plugins installed on your machine. Use skill mode:

```bash
patternflow init --vendor
```

Commit `.patternflow-ai-factory/` and `.claude/skills/` (`.claude/agents/` is
written per machine and not tracked). In the cloud session the skills
`run-loop`, `init`, `dashboard` and `patternflow-dashboard` are then
available as project skills, and the CLI is
`node .patternflow-ai-factory/kit/bin/patternflow.mjs`.

No browser reaches a server inside the session's machine, so `patternflow
serve` is for a local run or a container. In a cloud session ask for the
dashboard and the `patternflow-dashboard` skill publishes it as a private
Artifact: the same pages and data, written by
`patternflow serve --snapshot <file>` as one self-contained page. It is a
snapshot: as fresh as its last refresh, and it only shows. Running, pausing
and answering a gate stay in the chat. `--vendor` installs this skill; the
plugin and a plain `init` do not. For now it exists for Claude Code only.

To publish finished work from the cloud, either push the task branches
yourself after review, or provide a publisher script through
`FACTORY_PUBLISH_TASK`.

## Safety

- Sessions started by the driver run with `--permission-mode bypassPermissions`.
  The injected hooks limit reads to the allow-list, deny writes to the kit,
  deny `git push`, `--no-verify` and whole-repo lint runs, and deny commits on
  the base branch. They are best effort for unusual shell commands.
- The driver never pushes code. With `records.publish: "push"` it pushes one
  branch, `patternflow-records`, which holds only run records (see below). A
  session that pushes anything is journaled as a protocol violation.
- Use a disposable environment and a repository you can restore: the threat
  model, credentials and isolation are in [security.md](security.md), and a
  container example in [`examples/container`](../examples/container).
- The dashboard binds to `127.0.0.1`, requires its token on every API call,
  refuses other host names and cross-origin writes. Binding it to another
  address exposes loop control to that network.

## Run records across machines

After each task and when a run ends, the driver publishes the run's journal,
its event ledger and the lane stats on the branch `patternflow-records`. The
branch is built without touching the working tree, the current branch or the
base branch, and it holds no code. A dashboard on another machine shows those
runs after "Fetch history".

| `records.publish` | Effect |
|---|---|
| `push` (template default) | Commit to the records branch and push it |
| `commit` | Commit to the records branch, never push |
| `off` | Nothing is published |

`records.transcripts` adds the tree of each session of the run, so the
dashboard's Sessions view works for runs made elsewhere:

| Value | What is exported |
|---|---|
| `off` (default) | Nothing |
| `calls` | Prompts, tool calls, files, errors, timing, tokens; no command output |
| `full` | The same, plus command output |

Common credential shapes are masked in both. Prompts and file paths are still
included, so turn it on only for a repository whose readers may see them.

## Tests

```bash
npm test
```

The driver tests run the real driver against temporary git repositories and a
stand-in `claude` binary; they make no network calls.
