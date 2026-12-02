# Architecture

**English** | [Português (Brasil)](pt-BR/architecture.md)

## Two places

| Place | Holds |
|---|---|
| **The kit** (this package, or `.patternflow-ai-factory/kit/` when vendored) | Code only: `engine/` (driver, hooks, libraries, prompts, decision modules), `bin/` (CLI), `server/` (dashboard), `skills/` (plugin skills), `cloud-skills/` (skills for a provider's cloud session), `template/` (what `init` copies), `packs/` (block catalogs). |
| **The project** (`<primary repo>/.patternflow-ai-factory/`) | Everything the project owns: config, registry, docs, agents, design tokens, its own packs, and under `loop/` the run data (journals, lane stats, gates, state). |

"The kit is read-only", in the guards and the other documents, means the
kit's files inside the project: config, agents, rules and protocols, not the
task records.

The kit never stores state in itself, so one install serves many projects and
a plugin update changes no project data.

## Repositories

A project has one **primary repo**, which contains `.patternflow-ai-factory/`, and
optionally one **secondary repo**. Each has an id set in `loop.config.json`
(`repos.primary.name`, `repos.secondary.name`). The ids are what the registry
and the plans use in their `repo` field. When a task touches both, the
secondary repo is built and committed first.

## The loop, step by step

1. **Start.** The driver takes a run lock, fast-forwards the base branch when
   it is behind its remote, and opens the journal and the event ledger.
2. **Plan.** A persistent planning session (the Sr. PE) reads the backlog and
   returns a `LOOP-PLAN` block: the task, its parts and units, and the lane.
3. **Route.** The driver validates the lane against the registry. A plan with
   no valid lane goes to a small fallback router. An optional decision module
   can re-read the evidence, and a `novel` proposal can be held at a lane gate
   for the owner.
4. **Branch.** The driver checks out one task branch per repo the task touches.
5. **Execute.** One fresh session of the coding CLI runs the task (Claude Code
   by default; any CLI set as the [provider](providers.md)):
   - `mechanical`: a single session with one verify command;
   - `pattern`: a single session given the exemplar, the delta and an allow-list;
   - `novel`: the task's pipeline skill, one agent per phase.
6. **Guard.** Hooks injected into each session confine reads to the allow-list,
   deny writes to the kit, deny `git push` and commits on protected branches,
   and emit one event per tool call. With a CLI that has no hooks, the driver
   checks the kit after the session instead: changed files are put back, and
   each change is a `violation` event.
7. **Close.** The session ends with a `LOOP-RESULT` block. The driver checks
   that `DONE.md` on the base branch carries the task, records cost and time
   for the lane, and optionally calls a publisher script. Before the next
   plan, when `DONE.md` is over `done.maxLines` or a milestone was just
   approved, the driver moves older entries to
   `docs/20-tasks/archive/DONE-<label>.md` in a commit of its own, so no agent
   has a large `DONE.md` to read; `patternflow history <T-ID>` finds an entry
   in either.
8. **Recover.** A usage limit pauses and resumes the same session. A lane that
   fails falls back to `novel`. A decision nobody anticipated is escalated to
   the planning session, or parked for the owner.

## Glossary

| Term | Meaning |
|---|---|
| Sr. PE | Senior Principal Engineer: the loop's planning session. It plans each task, proposes its lane and decides what nobody anticipated, by `PRODUCT-VISION` and `DECISION-POLICY`; it never writes code or runs anything. It started as an agent persona and became part of the loop. A project can name it (`srpe.name`, `patternflow srpe name <name>`). See the README, "The Sr. PE" |
| Lane | How much freedom a task gets: `mechanical`, `pattern` or `novel` |
| Gate | A point where the loop waits for the owner: the lane gate, milestones |
| Block | A piece a project starts from, in a pack: UI, layout, style or backend |

## Where things are written

| File | Written by | Tracked in git |
|---|---|---|
| `.patternflow-ai-factory/loop/journal/<run>.md` | driver | yes |
| `.patternflow-ai-factory/loop/journal/<run>.ndjson` (event ledger) | driver, event hook | yes |
| `.patternflow-ai-factory/state/events/current.ndjson` (live stream) | driver, event hook | no |
| `.patternflow-ai-factory/loop/state/state.json` | driver | no |
| `.patternflow-ai-factory/loop/gates/<task>.lane.md` and `.answer.json` | driver, owner | no |
| `.patternflow-ai-factory/loop/lane-stats.json` | driver | yes |
| `.patternflow-ai-factory/state/control/*.json` | CLI, dashboard | no |
| `docs/20-tasks/TODO.md`, `DONE.md`, `plans/`, `active/` | sessions | yes |
| `docs/20-tasks/archive/DONE-<label>.md`, `archive/plans/` | driver (DONE rotation), `docs-scribe` (plans at close) | yes |
| `.patternflow-ai-factory/design/tokens.json` | owner (read-only in a run) | yes |

## Extension points

- **Agents:** `patternflow new-agent <name>` creates one from the template in
  `.patternflow-ai-factory/agents/`; `patternflow sync-agents`, and the driver at the start of
  every run, write it to `.claude/agents/` with every kit path absolute for that machine.
  That copy is not tracked by git. Plans, specs and briefs use absolute paths too; the
  driver reports relative ones in a plan.
- **Prompts:** a file in `.patternflow-ai-factory/loop/prompts/<name>.md` replaces the
  engine prompt of the same name for that project. What each prompt is for and
  the rules they follow: [prompts.md](prompts.md).
- **Publisher:** set `FACTORY_PUBLISH_TASK` to a script; the driver calls it
  after a task closes (`<script> <task-id>`, then `<script> --bookkeeping`) and
  journals its output. Without it nothing is pushed.
- **Decision provider:** `engine/decisions/client.mjs` is the one file that
  talks to a provider. `ask({ state, questions })` returns typed answers.
