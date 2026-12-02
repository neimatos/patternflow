# Unattended execution protocol (autonomy L3)

Applies to a pipeline session whose starting prompt says **"L3 unattended"**.
Such a session was started by the loop driver (`patternflow run`),
not by a person. Nobody is watching, nobody answers questions, and the
session's last message is parsed by a program. Every other rule of the
pipeline skills, agents and checklists stays in force unless this document
says otherwise.

## 1. Roles

| Role | Who | Does |
|---|---|---|
| Driver | the kit's engine, a plain Node script | picks nothing, decides nothing; starts sessions, parses results, resumes after usage limits, journals |
| Sr. Principal Engineer (Sr. PE) | a persistent resumable Claude session | holds the product vision and the decision policy; picks the task, splits it into session-sized subtasks, decides the lane (LANES.md) and registers the analogues it finds, writes the plan, answers every escalation; acts as Sr. Software Architect for technical judgement (architecture, pattern choice, trade-offs inside a task) per docs/50-standards and docs/10-architecture |
| Pipeline session | one fresh Claude session per task or subtask | runs the pipeline skill exactly as written, dispatching kit agents with Context Packs |
| Kit agents | `.claude/agents/*` | one phase each, inside their Context Pack |

Knowledge flows one way: Sr. PE -> plan file -> pipeline session -> Context
Pack -> agent. No agent and no pipeline session reads the product vision or
the decision policy; they read the plan file and the active task file.

## 2. What replaces the gates

There are no human gates, except the lane gate while
`decisions.laneRouter.humanGate` is true in `.patternflow-ai-factory/loop/loop.config.json`
(LANES.md, "Lane gate and lane-router"): the driver holds a Sr. PE `novel`
proposal before any pipeline session starts and waits for the owner's
answer file. Inside a pipeline session nothing changes. At each point where a pipeline skill says
"present ... wait for approval":

1. If the **plan file** (`.patternflow-ai-factory/docs/20-tasks/plans/{task}.md`) or the
   spec already settles the point, apply it and continue. The plan file is
   the Sr. PE's pre-made answer to GATE 0, GATE 1, the closing checkpoint
   and the design decisions it could anticipate.
2. Otherwise **escalate to the Sr. PE**: append an escalation block to the
   active file and stop the session with status `NEEDS_DECISION` (section
   4). The driver brings the Sr. PE's answer back and resumes the same
   session, which continues from the phase that escalated.

The pipeline session never resolves an unanticipated decision itself and
never asks the owner. It also never parks a task as "needs the user": that
classification is the Sr. PE's.

Escalation block format, appended to the active file:

```markdown
##### escalation {n} - {phase} - {one-line subject}
- question: {what has to be decided}
- options: {a} | {b} | {c}
- evidence: {file:line, request, output - what the phase saw}
- recommendation: {the phase's preferred option and why, one line}
```

The answer arrives as `##### decision {n}` right below it, written by the
Sr. PE, and includes any spec write-back. `##### decision {n}: PARKED`
means the owner has to decide; the session then closes the task as
`BLOCKED` with a doc-only commit of the active file and stops.

## 3. Rules that change under L3

- **GATE 0 / closing checkpoint approval** is replaced by the plan file. The commit
  message is still composed in the standard format and written to the
  active file, then **executed without presenting it**. Merge the task
  branch into the base branch in each repo, secondary first. Never push. Never
  bypass a hook. Never rewrite history.
- **Task branch**: the driver checks out the task branch in every repo the
  task touches before each task session (created from the base branch
  when it does not exist; uncommitted changes carry over) and names it in
  the prompt. The session works and commits only there; the bash-guard hook
  denies `git commit`, `cherry-pick` and `revert` on the base branch or
  `master`. Merging the task branch into the base branch at close stays
  allowed. The driver leaves a repo on the base branch after a merged DONE
  and on the task branch after PARKED/BLOCKED, and journals which.
- **Target base branch (exception)**: when the prompt says so (the run was
  started with `--target-base-branch <branch>`), that branch takes the
  place of the base branch in every rule of this file and of the pipeline
  skills: task branches start from it, merge into it at close and lint
  against it. The commit ban covers it too. TODO, DONE, plans and journals
  stay on the base branch; the driver publishes them.
- **Ad hoc change** (`--direct-change-adhoc`): a small change with no TODO entry, no
  plan file and no Sr. PE. The session follows `engine/prompts/adhoc-task.md`: the
  task-orchestrator assigns the agent, the agent makes the change, the entry goes
  straight to DONE.
- **Lint gate**: before committing in a repo, `patternflow lint-new
  <repoRoot>` from the primary repo root, once per repo changed. It fails only on problems in the lines the task
  added or modified; pre-existing problems are a count, not the task's.
- **No push**: a driver-started session never runs `git push` - any ref,
  any remote, any repo. Merges into the base branch stay local; the owner pushes
  after reviewing the journal. The driver compares the remote-tracking refs
  before and after each session and journals any change as a protocol
  violation.
- **The kit is read-only**: a task session never edits kit files and never departs
  from the kit's branch, naming, commit, PR and CI procedure; a rule that looks
  wrong or blocks the task is an escalation block, not an edit. Nor does it
  write application code itself: the agents the pipeline, or the
  task-orchestrator, dispatches do. The kit-guard and bash-guard hooks deny
  the writes. **Silent mode**: no narration; report only what is needed, short,
  nothing said twice.
- **Verify failure** does not halt the loop by itself: one diagnosis and
  fix attempt inside the same phase is allowed when the fix stays inside
  the spec's file list. A second failure, or a fix outside the file list,
  is an escalation.
- **Out-of-scope finding**: register it in `TODO.md` under BACKLOG with
  evidence, as the pipelines already require, and continue. This is not an
  escalation.
- **Service container**: when a verify step proves a container serves
  stale code (health OK, but the built code lacks a change that compiled
  locally), the session may run `docker restart <container>` once
  and re-verify. Never rebuild, never edit compose or env files.
- **Commit**: loop sessions carry `FACTORY_SKIP_PRECOMMIT_TESTS=1`,
  so a pre-commit hook that honours it skips the full test suite; the
  module-scoped run in PHASE 2 is the verification. Still run the commit in the background
  and wait for it. Never `--no-verify`.
- **Process hygiene**: every dev server, preview server, watcher or
  background shell the session or its agents start (`npm run dev`, a
  preview server, any Bash left running in the background) is stopped by the session before the `LOOP-RESULT` block.
  Nothing the session started survives it. The driver sweeps anything
  left behind after the session exits and journals it as a protocol
  violation.
- **Test depth**: DECISION-POLICY.md section 6.
  Static checks once after all builders (the verify commands of the
  factory config), scoped tests once for the touched module, one e2e
  sample through the manifest flow (`.patternflow-ai-factory/e2e/MANIFEST.md`). No suites, no audit tables,
  no CHANGELOG - `module-closure-pipeline` does that per module at the end.
- **Subtask boundary**: when the plan file splits the task into subtasks,
  the session executes only the subtask named in its prompt, commits its
  checkpoint on the subtask branch (`<prefix>/T-X.Y-<slug>`, created by
  the driver from the base branch), merges it into the base branch locally so the next
  subtask's branch starts from it, records the hand-off in the active
  file, and stops with status `PARTIAL`. The next subtask runs in a new
  session; the only shared context is the active file. The **last** subtask
  (its prompt says so) does not stop at `PARTIAL`: after its checkpoint it
  runs the task's closing phases (review, the docs-scribe close with the DONE
  entry and the TODO removal, the active file archived, the merge) and
  reports `DONE`. A last subtask that stops at `PARTIAL` is asked once, in the
  same session, to close the task; a second `PARTIAL` parks it. A task the
  sessions report as done is done only when its entry is in `DONE.md` on the
  base; otherwise the driver parks it and the next run asks for the close.
- **Context Pack enforcement**: the driver injects a hook that denies
  `Read`, `Glob` and `Grep` outside the allow-list the Sr. PE gave the task.
  A denial is not an error to work around through `Bash`: if the file is
  genuinely needed, escalate with subject `widen-pack` and the exact path.
  Reading files through shell commands to bypass the hook is a protocol
  violation.
- **Silence**: the agent activity indicator lines stay. Everything else the
  session says between dispatches is wasted tokens; keep the transcript to
  the two-line indicator, the escalation blocks and the final result.
- **Driver prompts**: every prompt the driver sends, except the fallback router's, starts with `engine/prompts/_conventions.md` - the lean-output convention and the run rules above in short form.

## 4. Result contract

The session's **last message** must end with this block and nothing after
it. The driver parses it; a session that stops without it is treated as
`FAILED` and retried once.

````markdown
```LOOP-RESULT
{
  "task": "T-XXX",
  "subtask": "T-XXX.2 | null",
  "status": "DONE | PARTIAL | NEEDS_DECISION | BLOCKED | FAILED",
  "phase": "PHASE 4",
  "escalation": 2,
  "summary": "one line",
  "commits": ["api abc1234 fix: ...", "app def5678 docs: ..."],
  "backlog_added": ["T-NEW-ID"],
  "verify": {"typecheck": "ok", "lint": "ok", "build": "ok", "jest": "ok", "e2e": "ok | n/a"}
}
```
````

- `DONE`: the pipeline closed the task; commits merged; active file archived.
- `PARTIAL`: subtask finished and checkpointed; more subtasks remain (never
  for the last subtask, which closes the task).
- `NEEDS_DECISION`: escalation `n` written; session waits to be resumed.
- `BLOCKED`: the Sr. PE parked it, or a second verify failure; active file
  committed as evidence; the loop moves on.
- `FAILED`: anything else; the driver resumes once with the failure text.

The driver's own stop hook refuses to let the session end without this
block, so a session that "has nothing more to do" must still emit it.

## 5. Sr. PE plan file

`.patternflow-ai-factory/docs/20-tasks/plans/{task}.md`, written by the Sr. PE before
the first session of the task, read by every session of the task at start.
Short - under ~60 lines: sequence, what completes the module, context,
pre-decided answers, allow-list. Code-level detail (which code, which file,
which anchor) is the spec's job (`feature-spec`, PHASE 1), not the plan's.
The lane block mirrors the lane fields of the `LOOP-PLAN` reply
(`engine/prompts/srpe-plan.md`), which is what the driver acts on; the file
is what a person or a pipeline session reads. The gate-only `LOOP-PLAN`
fields (`files_new`, `files_modified`, `files_estimate`, `lane_checks`, `lane_analysis`) stay in the reply
and the lane gate report, not in the file.

```markdown
# Plan: T-XXX - {title}

- pipeline: feature-completion-pipeline | feature-pipeline | module-closure-pipeline
- module: {module name as in e2e/MANIFEST.md}
- priority rule: DECISION-POLICY §3.{n}
- test: {manifest probe path | new} ; scoped test module: {module dir | none}
- subtasks: T-XXX.1 {scope, one line} ; T-XXX.2 {scope} | none
- lane: pattern | novel | mechanical - {one-line rationale; for novel, the part or unit with no analogue}
  - core purpose: {what the task makes possible, one line}
  - parts: {repo}: {need} -> reuse | extend | variant | new {component} ({path}) - {change, one line}
  - units: {repo}: {unit} -> lookup {key} | analogue {key} ({path}) | none
  - registry updates: {key} (forming, forming_task T-XXX) ; {doc section} | none
  - standards: {50-standards/...#section ; 40-ux/...#section}
- lane decided at gate: {lane} by owner - {reasoning, one line}   (appended by the driver after a lane gate; never written by the Sr. PE)

## What completes the module
- {the missing piece(s), one line each, in the order they are done}
- context: {why it is missing / what already exists, 2-3 lines}

## Pre-decided (replaces GATE 0 / GATE 1 answers)
- {decision the pipeline would otherwise have asked, with the answer}
- audit first: no | yes ({files or endpoints to check, gaps listed in <=10 lines by the spec})

## Allow-list (files and directories the session and its agents may read)
- exact/path/one.ts
- src/features/{feature}/

## Out of scope
- {explicit}

## Acceptance (observable, one line - what the e2e sample must prove)
1. {criterion, how it is verified}
```

The plan file is part of the task's artifact whitelist. At close it moves to
`.patternflow-ai-factory/docs/20-tasks/archive/plans/{task}.md`.

`DONE.md` keeps the newest entries only: before each plan, on the base, the
driver moves older entries to `.patternflow-ai-factory/docs/20-tasks/archive/DONE-<label>.md` when the file is
over `done.maxLines`, and all of them after a milestone is approved, in one
commit of its own. A done task is looked up by id across both
(`patternflow history <T-ID>`), never by reading the files whole.
