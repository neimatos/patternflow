---
name: feature-pipeline
description: Executes the project's backlog tasks - new features, fixes and improvements - with confirmation gates and autonomy levels. Use when a task needs to start, advance, resume or verify any item from .patternflow-ai-factory/docs/20-tasks/TODO.md.
---

# Task Delivery Pipeline

Executes one backlog task end to end. The backlog lives in
`.patternflow-ai-factory/docs/20-tasks/TODO.md`. Paths are relative to the primary repo
root.

**Who orchestrates.** The session executing this skill is the orchestrator:
it runs the phases, applies the gates, and dispatches exactly one kit agent
per phase. Agents never dispatch agents. `task-orchestrator` is the PHASE 0
agent (selection, branch, active-task file, state bookkeeping) - it does not
run the pipeline.

## Invariant rules

1. **Gates are decision-triggered, not phase-triggered.** GATE 0 (start)
   and the closing checkpoint are always required and always wait for a
   direct affirmative response - silence, a generic "ok" given earlier, or
   approval of a different gate don't count. Phases in between run without
   stopping as long as the task stays inside its already-documented Spec +
   Acceptance. If the TODO states only the problem (no solution decided
   yet), the full gate ladder applies as usual - the solution still has to
   get defined, either at GATE 0 or along the way, and each of those
   decisions is a gate. See "When a gate fires" below.
2. **One task = one commit.** The message is always presented before being
   executed.
3. Before any phase, read the task's **active file**:
   `.patternflow-ai-factory/docs/20-tasks/active/{task}.md`, created at PHASE 0 by
   extracting the task's full entry out of the TODO. All phases read and
   write the active file, never `TODO.md` (whose entry is reduced to its
   header plus a pointer while the task runs). When resuming a session,
   read `active/` before anything else - a file there means a task is
   mid-flight; never assume state.
4. Before presenting a gate, apply `.patternflow-ai-factory/checklists/phase-done.md`.
5. Each agent receives a Context Pack per
   `.patternflow-ai-factory/context-packs/_how-to-build-a-pack.md`. No agent reads the
   whole project.
6. **One agent at a time, one task at a time.** No parallelism.
7. **Language policy.** Session communication, gates, questions, TODO,
   commits and all `.patternflow-ai-factory` documentation are in English. Code
   comments and UI-facing text follow `CODING-STANDARD.md`. No emoji. No
   `Co-Authored-By`. **Lean output**: deliver the result and nothing else.
8. **Servers belong to `e2e-verifier`.** No other phase starts, restarts or
   stops a server. `e2e-verifier` records the PID of every server it starts
   and stops it by that PID; a service already running is only
   health-checked.
9. **Scope frozen by the spec.** Whatever is in `out of scope` doesn't get
   done. If something beyond it seems necessary, stop and ask.
10. **A verify failure halts execution.** Don't move to the next phase or the
    next task.
11. **Looking up a completed task: go straight to its entry.** Completed
    tasks are not in `TODO.md`: their record is in `.patternflow-ai-factory/docs/20-tasks/DONE.md`, and older
    ones in `.patternflow-ai-factory/docs/20-tasks/archive/DONE-*.md` (the driver moves them there). When a
    phase needs the history of a done task, find it by id -
    `grep -rn -A6 '^### \[<T-ID>\]' .patternflow-ai-factory/docs/20-tasks/DONE.md .patternflow-ai-factory/docs/20-tasks/archive/` - and read only that entry (its
    plan, when needed, is `.patternflow-ai-factory/docs/20-tasks/archive/plans/<T-ID>.md`). Never read
    `DONE.md` or an archive file whole.
12. **Execution phases make no design decisions.** A choice not written in
    the spec's `design decisions` is a gate: the phase stops, presents it,
    and the answer is written back into the spec before execution
    continues. "Small" is not an exemption.
13. **Artifact whitelist.** A task may create, besides the spec's own file
    list, only: its TODO/active entry, its `design-refs` doc, its e2e
    evidence folder, the DONE/CHANGELOG entries and the pattern
    maintenance edits (registry entry, pattern-doc section) at close. Any
    other file - analysis reports, plans, scratch notes - is a gate, never a
    side effect.

## Autonomy levels

Defined in the factory config (`.patternflow-ai-factory/factory.config.json`,
`autonomy`); only the levels in `autonomy.enabled` apply.

| Level | Behavior | Applies to |
|-------|----------|------------|
| `L0` | gate at start and close; phases between gate only when they hit an undocumented decision | `feature`, `fix`, `chore` |
| `L1` | same, but the chore's verify alone proves every acceptance criterion, so PHASE 5 doesn't apply | `chore` |
| `L2` | chains several L1 without stopping | only with explicit per-batch authorization |
| `L3` | unattended: no human gate; the Sr. Principal Engineer session decides every gate, sessions are started by the loop driver | driver-started sessions only |

**L3 unattended.** When the starting prompt says "L3 unattended", apply
`.patternflow-ai-factory/docs/50-standards/UNATTENDED-L3.md` on top of this file. It
replaces every "present ... wait for approval" below with the plan file or
an escalation to the Sr. PE, overrides invariant rules 1, 2, 8, 9, 10 and 12
as it specifies, and requires the session's last message to end with the
`LOOP-RESULT` block. Nothing else changes.

The orchestrator **never** promotes a task's level. If an `L1` task has an
acceptance criterion the automatic verify doesn't cover, it's downgraded to a
user gate and this is reported.

## When a gate fires between GATE 0 and the close

PHASE 1 and PHASE 5 have their own explicit conditions (see each phase
below). Every other phase (2, 6) runs without stopping and opens a gate -
on the spot, scoped to just that point - only when it hits one of:

- a verify command fails and the fix is not the one already documented in
  the task's spec
- a finding falls outside the task's declared `out of scope`
- a decision comes up that the spec did not anticipate

A clean phase produces no gate. Its result folds into the closing summary
instead (e.g. "PHASE 2: 6 files, verify clean").

## Agent activity indicator

Silent execution applies **inside** an agent's work, not to the hand-off.
On every dispatch the session prints exactly two lines - and nothing else
between them:

```
-> {agent} start: PHASE {n} - {what it works on, one line}
<- {agent} done: {one-line result}
```

The closing line's variants: `<- {agent} gate: {the decision needed}` when
a trigger fires, `<- {agent} blocked: {reason}` on a halt. These two lines
are the **only** permitted narration between gates - they replace, never
add to, any other status text. The `<- done` line doubles as the phase's
one-line result that folds into the closing summary.

---

## PHASE 0 - Selection

- Agent: `task-orchestrator`.
- Reads the TODO, picks the lowest-`priority` task among the eligible ones,
  respecting `blockers`. A `BLOCKED` task never gets picked.
- Confirms a clean working tree and creates the task's branch.
- **Creates the active-task file**: extracts the task's full entry to
  `.patternflow-ai-factory/docs/20-tasks/active/{task}.md` and reduces the TODO entry
  to its header plus `state: IN_PROGRESS - full entry: active/{task}.md`.
  From here on, every phase reads and writes the active file only.

**Verify:** task eligible, autonomy level enabled, branch created, active
file created and TODO entry reduced to the pointer.

**GATE 0 - always required.** Present: chosen task, type, autonomy, verified
blockers, and whether the TODO's Spec + Acceptance are already complete
(problem identified, solution decided, files listed, acceptance criteria
observable). If they are, say so explicitly - PHASE 1 will skip its gate.
If only the problem is stated, say so too - the full gate ladder applies
from here on, since the solution still needs to be defined. Wait for
approval.

---

## PHASE 1 - Spec

- Agent: `feature-spec`.
- **Skipped as a gate if the TODO entry already has a complete Spec +
  Acceptance** (problem identified, solution decided, files listed,
  acceptance criteria observable) confirmed at GATE 0 - the task proceeds
  straight to PHASE 2 executing that already-approved plan. Otherwise the
  phase runs in full, as below.
- **First step: ask the user for design references**, whenever the task has
  `design-refs` with no path or a nonexistent path. Don't describe any screen
  before having them. A reference received becomes a document at
  `.patternflow-ai-factory/docs/40-ux/design-refs/{task}.md`.
- Fills in the `Spec` and `Acceptance` sections in the **active file**
  (`active/{task}.md`), per the template - including the sections that make
  the spec an implementation plan: `implementation plan` (per file, what is
  added/changed/removed - signatures and blocks, not prose),
  `design decisions` (every choice, one-line why - exhaustive by
  definition), `security` (mapped to `SECURITY-BASELINE.md`, "n/a" only
  with justification), `test plan` and `verification tier`
  (`full | scoped`).
- Decides the feature type per the project's standards, derives the schema
  from the contract, lists files, declares out of scope.

**Verify:** every schema field traceable to the contract; files explicitly
listed; implementation plan covers every listed file; security section
complete; acceptance criteria observable; out of scope declared;
verification tier set.

**GATE 1 - CRITICAL, required only when PHASE 1 ran** (i.e. the spec was not
already complete at GATE 0). Present: decided feature type, screens, files to
create and modify, acceptance criteria, contract gaps and open questions. All
following phases execute this spec literally. Wait for approval. Once
approved, the task moves to `READY` and then `IN_PROGRESS`.

A task whose spec reveals an unresolved dependency goes back to `BLOCKED`.

---

## PHASE 2 - BUILD

PHASE 3 and PHASE 4 are folded into this phase; the later phase and gate
numbers are kept.

- Agents: the builder agent(s) for the units of the spec: the block
  agents of the kit (`layout-builder`, `crud-builder`, `form-builder`,
  `api-integrator`, `backend-builder`; `backend-reviewer` in review) or the
  project's own (created from `.patternflow-ai-factory/agents/_TEMPLATE.md`), dispatched for the units of the spec
  they own, one agent per invocation, in the order the spec lists the
  units. With no builder defined, one general-purpose subagent implements
  the spec's file list.
- Each builder applies the spec's implementation plan; a file the spec does
  not list is not touched.

**Verify:** the factory config's `verify` commands (typecheck and build)
with no errors; lint gate `patternflow lint-new <repoRoot>` clean (only the
task's changed lines count); every file of the spec's list covered; no
boundary violation; the pattern rules of the registry key the spec names
followed.

**GATE 2 - fires only on a trigger** (see "When a gate fires"): a verify
failure with no documented fix, an invented field, a spec file omitted
without a covered reason, a boundary violation, or a pattern deviation not
already declared. A clean run needs no approval - the files created and
changed fold into the closing summary instead.

---

## PHASE 5 - Functional E2E verification

**Goal:** prove the task actually works against the real services.

**Required for:** `feature`, `fix`, and any task touching UI or API
behavior. **Skipped for:** a chore with no UI or API surface (pure
config/build fix) - there's nothing beyond `verify` to demonstrate, and
that's already been checked in the phases above. This exception must be
stated explicitly in the task's spec, never assumed by the agent.

- Agent: `e2e-verifier`.

### Verification tier

The spec declares `verification: full | scoped` at GATE 1 - approved by the
user, never chosen by an agent mid-run.

- **full** - the 7-point protocol below, in its entirety. Default for
  `feature` and for any task touching auth, access control or payment
  surfaces.
- **scoped** - default for `fix` and improvements: items 1-3 below in full
  (services check, production build, every acceptance criterion exercised
  **including the designed error paths**), item 4 limited to what the task
  changed, items 5-7 only where the spec says that surface changed. Depth
  stays deferred to the program's final sweep.

### Verify definition (task acceptance criterion)

A passing build is **not** the acceptance criterion. Build and typecheck are
a necessary but insufficient condition. PHASE 5 is only approved with a
**real E2E test**:

1. **Real services running.** Every service the task depends on answers its
   health check (factory config). A server the phase needs is started by
   `e2e-verifier`, which records its PID and stops it by that PID; a
   service already running is never stopped or restarted. If a required
   service doesn't respond and is not the verifier's to start, stop and
   notify the user.
2. **Application served from the production build, built fresh from the
   task's working tree during this phase** - never a handed-off build
   output, which can be stale - and actually accessed in the browser, not
   just `dev`.
3. **Every item of the spec's acceptance criteria** exercised, with the
   result recorded item by item.
4. **Data operations with confirmed persistence**: create, list, edit,
   delete and re-read after reloading the page, for what the task writes.
5. **Access validated per role**: each role the spec names sees only what
   it is allowed to, with its own field policy; a role without access is
   denied.
6. **Screen states** the project's standards define (e.g. loading, empty,
   error, forbidden) verified.
7. **Clean console and network tab**: no new error, no failed request.
   Direct deep link into the route exercised.

Any failed item blocks the phase. The agent points to the likely originating
phase to allow a targeted fix.

**GATE 5 - CRITICAL, task completion criterion**

Present: acceptance table item by item with evidence, console errors and
failed requests, and the explicit verdict (APPROVED / REJECTED).

**The task is only considered delivered when the user personally validates
the behavior against the real services.** Don't declare success based on
build, typecheck or code inspection. Wait for confirmation.

Once approved, the task moves to `REVIEW`.

---

## PHASE 6 - Review

- Agent: `diff-reviewer` over the task's diff.
- Boundaries, pattern, security baseline, hygiene, scope vs spec.

**Verify:** every finding with file, line and the documented rule violated.

**GATE 6 - fires only if there's a finding.** Present findings by severity;
the user decides what to fix now, what becomes a new task, and what stays.
A clean review needs no approval - "no findings" folds into the closing
summary instead.

---

## PHASE 7 - Closing

- Agent: `docs-scribe`.
- Finalizes the **active file** (state `DONE`, result, decisions), updates
  the TODO's SUMMARY block and `CHANGELOG.md`.
- **Records the task.** The task's DONE entry (at most 6 lines) is appended
  to `.patternflow-ai-factory/docs/20-tasks/DONE.md`, the task's entry is removed from `TODO.md`, the active
  file is deleted and the plan moves to `.patternflow-ai-factory/docs/20-tasks/archive/plans/`. `TODO.md`
  never holds a completed task. Full procedure in the `docs-scribe` agent
  (TASK CLOSE).
- **Pattern maintenance** (`docs-scribe` PATTERN MAINTENANCE, before the
  active file is removed): the plan's `forming` registry entry
  (`forming_task` = this task) is promoted to `certified` with the task's
  feature added to `instances`; a `new pattern:` line in the spec is
  registered (entry, plus a pattern-doc section only for a new rule);
  `patternflow validate-registry` passes. Without it every later task drifts
  to the novel lane (LANES.md, "Pattern lifecycle").

**Verify:** CHANGELOG in the correct section; TODO consistent, with no `DONE`
entry left for a closed task; the DONE entry has the 6-line format;
message in the standard format, no emoji and no `Co-Authored-By`.

**GATE 7 - always required, the closing checkpoint.** Present, together: a
concise summary (what was done, where, whether the task's acceptance
criteria were met - the only place a per-phase recap belongs, not repeated
at each gate) and the commit message, **before** executing it. Wait for
approval.

In `L1`, and in any `L0` task where every in-between phase ran clean, this
is the only interruption after GATE 0.

Under L3 the merge of the task branch into the base branch is local only:
the session never pushes (`git push` is owner-only, UNATTENDED-L3.md
section 3).

---

## Loop

After GATE 7, the `task-orchestrator` reports the next eligible task and
**stops**. Automatically chaining into the next task only happens in `L2`,
which requires explicit user authorization for that batch.

## Reversal

Every task is revertible via `git revert` of its commit. The base branch
only receives the task after GATE 5 is approved - or, for a chore where
PHASE 5 is skipped per its exception, after GATE 7.

## Out of scope for this pipeline

Changes in the secondary repo (`feature-completion-pipeline`), new automated
test suites, dependency updates, UI or architecture pattern changes, roadmap
items that are product vision without code.
