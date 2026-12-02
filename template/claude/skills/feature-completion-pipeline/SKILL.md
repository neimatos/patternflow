---
name: feature-completion-pipeline
description: Completes one module piece on the finished architecture - code-level spec, literal implementation, one e2e sample from the probe manifest, minimal close. Use for the program's completion loop, one module or feature per task, when the Sr. PE plan already states what is missing.
---

# Feature Completion Pipeline

Completes **one piece of one module** per task by fixing and improving what
is already implemented on a finished architecture. The Sr. PE plan says
what completes the module and in what sequence; this pipeline turns that
into code-level spec, literal implementation, one test sample and a minimal
close. It does not build an app from scratch and it does not audit. Paths
are relative to the primary repo root.

**Which pipeline:** `feature-pipeline` creates something new; this pipeline
closes a known gap in an existing module. **CHANGELOG, feature README and
spec-vs-implementation review belong to `module-closure-pipeline`**, run
once per module at the end of the program.

**Who orchestrates.** The session executing this skill is the orchestrator:
it runs the phases, applies the gates, and dispatches exactly one kit agent
per phase. Agents never dispatch agents. `task-orchestrator` is the PHASE 0
agent - it does not run the pipeline.

## Invariant rules

1. **Gates are decision-triggered.** GATE 0 and GATE 1 are always required;
   the closing checkpoint is required. Everything else gates only on a
   trigger: an undocumented verify failure, an out-of-scope finding, an
   unanticipated decision.
2. **One module, one piece. Nothing else.** A finding in a neighbouring
   module becomes a backlog entry, never an edit.
3. **Both repos allowed**, secondary repo commit first, same subject line.
   Primary-only tasks produce one commit.
4. **Active file.** PHASE 0 creates `.patternflow-ai-factory/docs/20-tasks/active/{task}.md`
   with the task header, a pointer to the spec and status lines - no long
   tables. Every phase reads and writes it, never `TODO.md`. When resuming,
   read `active/` first.
5. **Execution phases make no design decisions.** The spec's code is applied
   literally. An unwritten choice is a gate with write-back to the spec.
6. **Artifact whitelist.** Besides the spec's file list: the active file, the
   spec file (when separate), one probe under `.patternflow-ai-factory/e2e/<task>/`
   plus its manifest row, the DONE.md entry, and at close the pattern
   maintenance edits (registry entry, pattern-doc section). No audit tables,
   no planned-vs-executed tables, no CHANGELOG, no reports.
7. **Scope frozen by the spec. A verify failure halts. Servers belong to
   `e2e-verifier` (started and stopped by PID). Language policy, lean
   output and the agent activity indicator** (`-> {agent} start:` /
   `<- {agent} done:`, two lines per dispatch, nothing else between gates) -
   all as in `feature-pipeline`.
8. Every agent's Context Pack carries the goal line:
   `Completion of <module>: <piece> - per plan <plans/{task}.md>`.
9. **L3 unattended.** When the starting prompt says "L3 unattended", apply
   `.patternflow-ai-factory/docs/50-standards/UNATTENDED-L3.md`: GATE 0, GATE 1 and the
   closing checkpoint are answered by the Sr. PE's plan file or by an
   escalation, never by a person; the session ends with the `LOOP-RESULT`
   block (contract unchanged). Never push.
10. **Verification is minimal per task**: static checks once, the factory
    config's scoped test command for the touched module once, one e2e
    sample. Never the project-wide lint; never the full test suite (loop
    sessions carry `FACTORY_SKIP_PRECOMMIT_TESTS=1` so a pre-commit hook
    can skip it).

## PHASE 0 - Select

- Agent: `task-orchestrator`.
- Reads the plan file (`.patternflow-ai-factory/docs/20-tasks/plans/{task}.md`) and the
  TODO pointer. Clean tree(s), task branch(es), active file created with:
  task header, `spec: <path or "in this file">`, and one status line per
  phase (`phase 1: pending` ...). TODO reduced to the pointer.

**GATE 0 - always required.** Present: module, piece, task, branch(es).
Under L3 the plan file answers it.

## PHASE 1 - Spec

- Agent: `feature-spec` (effort low).
- Input: the plan's "what completes the module" lines and context. No audit
  phase: the plan already states what is missing. If the plan says "audit
  first", the agent does a targeted check of the named files or endpoints
  and lists the gaps in at most 10 lines, then specs them.
- Output: a **code-level spec** in the active file or a sibling
  `active/{task}.spec.md` (pointer in the active file). Per file: path,
  the exact code to insert or replace with its anchor, one line on what it
  means for the module, and the repo file whose pattern it mirrors. The
  spec agent reads the neighbouring code and writes the code itself; the
  builders only place it. Format: `_TASK-TEMPLATE.md`, "Completion-phase
  spec".
- Also: touched module(s) for the scoped test, the acceptance criterion the
  e2e sample must prove, out of scope.

**GATE 1 - always required.** Present the spec. Under L3 the plan's
pre-decided answers approve it; an unanswered choice is an escalation.

## PHASE 2 - BUILD

- Agents: the builder agent(s) for the units of the spec: the block
  agents of the kit (`layout-builder`, `crud-builder`, `form-builder`,
  `api-integrator`, `backend-builder`; `backend-reviewer` in review) or the
  project's own (created from `.patternflow-ai-factory/agents/_TEMPLATE.md`), one at a time, only those that own a
  unit of the spec, secondary repo units first. With no builder defined,
  one general-purpose subagent implements the spec's file list. Each
  applies the spec's code literally; code that does not fit its anchor
  stops with an escalation, never a redesign.
- Static verify **once, after all builders**: the factory config's
  `verify` commands (typecheck, build) for each repo the task changed; the
  scoped test command once, for the module(s) the spec names; then the lint
  gate for each repo the task changed, from the primary repo root:
  `patternflow lint-new <repoRoot>` (`.` or the secondary repo root). It
  fails only on problems in the lines the task added or modified;
  pre-existing problems are reported as a count and are not the task's.

**Gates on trigger only.**

## PHASE 3 - Test

- Agent: `e2e-verifier`.
- Consult `.patternflow-ai-factory/e2e/MANIFEST.md`. A probe already covering the
  piece -> run it once as the sample. None -> write one probe under
  `.patternflow-ai-factory/e2e/<task>/`, register it in the manifest, run it once.
  Real services, freshly built app.
- Record pass/fail in the active file in at most 5 lines (probe path,
  command, result, evidence pointer).

**Gate on a FAIL only** (one fix attempt inside the spec's file list, then
escalate).

## PHASE 4 - Close

- Agent: `docs-scribe`.
- `DONE.md` entry of at most 6 lines: task, module, what changed, commits,
  test evidence pointer, spawned/out-of-scope. TODO summary updated. Active
  file (and sibling spec) deleted; plan moved to `archive/plans/`.
- **Pattern maintenance** (`docs-scribe` PATTERN MAINTENANCE, before the
  active file is removed): the plan's `forming` registry entry
  (`forming_task` = this task) is promoted to `certified` with the task's
  feature added to `instances`; a `new pattern:` line in the spec is
  registered (entry, plus a pattern-doc section only for a new rule);
  `patternflow validate-registry` passes. Without it every later task drifts
  to the novel lane (LANES.md, "Pattern lifecycle").
- Commit message(s) in the standard format, secondary repo first. No
  CHANGELOG, no review phase.

**Closing checkpoint - always required.** Summary + commit message(s)
before executing; under L3 the plan file answers it. Then report the next
piece in the plan's sequence and **stop**. This pipeline never chains.

Under L3 the merge of the task branch into the base branch is local only.

## Out of scope for this pipeline

A second module in the same task. Creating a feature that does not exist
yet (`feature-pipeline`). Audit tables, planned-vs-executed review,
CHANGELOG and feature README (`module-closure-pipeline`). Dependency
updates, infrastructure, deploy.
