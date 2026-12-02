# Changelog

## 0.1.0 (2026-12-02)

First public release. PatternFlow is experimental: formats may still change
([docs/stability.md](docs/stability.md)) and its guards are best effort
([docs/security.md](docs/security.md)).

### The loop

- A driver that turns a backlog into committed code, one fresh session of the
  coding CLI per task, on its own task branch.
- The Sr. PE (Senior Principal Engineer): one planning session across tasks
  that reads the backlog, the product vision and the decision policy, plans
  each task, proposes its lane, and answers questions nobody anticipated. A
  project gives it a name (`patternflow srpe name`).
- Three lanes: `mechanical`, `pattern` (copy an exemplar from the pattern
  registry and apply a delta) and `novel` (the full pipeline).
- The lane gate holds every `novel` task for the owner; each answer is a
  labelled case the Sr. PE sees in its next plans. Jev's reading shows from
  the 10th case; the gate cannot close before 100 (`minCasesToClose`, which
  a project may lower).
- The optional decision module: Jev, a decision model by TypeSafe, gives a
  second, independent reading of the lane. Off by default; `patternflow init`
  explains it and asks, `patternflow decisions on|off` changes it. Without it,
  every `novel` task waits for the owner.
- Milestones that stop the loop until the owner approves them; a task joins
  one with a `milestone:` line. Tasks in `waiting-owner` or
  `owner-in-progress` are never picked.
- Resume after usage limits, cost and time caps per task, run and planning
  session, and lane statistics that set each lane's reference.
- Pipelines (`feature-pipeline`, `feature-completion-pipeline`,
  `module-closure-pipeline`) with five core agents and six block agents, and
  an agent template for the builders a project adds.
- One or two repositories, or one repository in areas (`repos.primary.areas`,
  such as `frontend/` and `backend/`), each a side of the pattern registry.
- A lint gate that judges only the lines a task changed, per repository or
  area, with extra rules per area; it skips, and says so, where there is no
  ESLint.
- CI tiers planned by the Sr. PE and raised by the diff (`patternflow ci`).
- Commit signing with a per-project policy, off by default
  (`docs/signing.md`).
- `DONE.md` kept small: older entries move to an archive;
  `patternflow history` finds them.
- Translation module, optional: write the backlog and product docs in your
  own language; the agents read English (`docs/languages.md`).

### Providers

- Claude Code by default, with hooks that keep sessions inside their scope.
- Any coding CLI that reads a prompt on stdin, through the `command`
  provider, with weaker guards (`docs/providers.md`).
- Model tiers `strong`, `balanced` and `fast`, mapped per provider.

### Safety

- Hooks deny reads outside the task's allow-list, credential files and
  variables, `git push`, commits on the base branch and changes to the kit.
- Credentials masked in events, journals and transcripts.
- Each run seals its journal and event ledger when it ends;
  `patternflow verify-records` reports any record changed since.
- A container example with a closed network and an egress proxy
  (`examples/container`), a threat model and restore steps
  (`docs/security.md`), and `SECURITY.md`.

### Commands

- `init` (with `--vendor` for cloud sessions and CI), `doctor`, `status`,
  `run`, `control`, `gate-answer`, `serve`, `projects`, `sync-agents`,
  `new-agent`, `validate-registry`, `lint-new`, `history`, `srpe`,
  `decisions`, `signing`, `commit`, `ci`, `translate`, `packs`,
  `verify-records`, `benchmark` (numbers to publish about a project's runs,
  task names left out).
- `repair`: fixes a broken install, or brings a project to the installed
  version after an upgrade, without touching the project's own documents.
- `migrate`: moves a project made with the earlier, private version of the
  kit (`.ai-factory/`) to PatternFlow, carrying its documents, task records,
  pattern registry, own agents, probes and run records.

### Dashboard

- A web page and an HTTP API over every registered project: runs (from every
  branch, so runs made elsewhere appear), live events, tasks, lane gates with
  an answer form, the pattern registry, sessions as a tree of subagents,
  tool-call metrics, timing per task and phase, and the Box page of block
  packs previewed with the project's design tokens.
- The kit's documents inside the dashboard, in English or Portuguese.
- Bound to localhost, with a token on every API call.
- From a cloud session, where no browser reaches the server:
  `patternflow serve --snapshot <file>` writes the same dashboard as one
  self-contained page that only shows, and the `patternflow-dashboard` skill
  (installed by `init --vendor`, for Claude Code) publishes it as a private
  Artifact.

### Formats and project

- JSON Schemas for both config files, events, control commands and registry
  entries; `schemaVersion` in both config files; `doctor` validates them.
- Block packs (`packs/core`) and design tokens a project starts from.
- Documentation in English and Portuguese (Brazil).
- Claude Code plugin with the `init`, `run-loop` and `dashboard` skills.
- On npm as `@patternflow/cli`; the command is `patternflow`.
- Node.js 20.12 or later; no required dependencies.
