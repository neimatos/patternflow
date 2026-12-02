---
name: module-closure-pipeline
description: Closes one module at the end of the program - reconciles what the module is supposed to do from its specs, verifies implementation and test results against that (every manifest probe plus the module's scoped test), reviews the cumulative diff, then writes CHANGELOG and feature README. Run once per module after its completion tasks are DONE; gaps become new feature-completion-pipeline tasks, never edits here.
---

# Module Closure Pipeline

Runs **once per module** at the end of the program. It checks the module
against **what it is supposed to do** (the reconciled spec), not against
what any task planned, and only then writes the docs. This is the only
pipeline that writes CHANGELOG entries and feature READMEs. Paths are
relative to the primary repo root.

**Who orchestrates.** The session executing this skill is the orchestrator,
one kit agent per phase, agent indicator lines as in `feature-pipeline`.
Agents never dispatch agents. Under L3 the plan file answers the gates and
the session ends with the `LOOP-RESULT` block. Never push.

## Rules

1. **Doc-only.** This pipeline edits no application code and no test. A gap
   found here becomes a `feature-completion-pipeline` task in `TODO.md`
   with the evidence, never a fix.
2. **One module per run.** The modules are the ones named in
   `.patternflow-ai-factory/e2e/MANIFEST.md`.
3. **Inputs are the record, not memory:** the module's DONE entries (by
   `module:`, in `DONE.md` and `archive/DONE-*.md`), `docs/features/*` for the module, the roadmap
   line(s), the manifest, and the cumulative diff since the safe point
   (the tag or commit the plan names).
4. **Artifacts:** the closure file `.patternflow-ai-factory/docs/20-tasks/closure/{module}.md`
   (checklist, verification table, review rows), CHANGELOG entries, the
   feature README, the program status row, backlog entries for gaps.
   Nothing else. Concise.
5. Servers belong to `e2e-verifier`: it builds and serves the app, records
   the PID of every server it starts and stops it by that PID before the
   result block; a service already running is only health-checked.

## PHASE 0 - Select module

- Agent: `task-orchestrator`.
- Inputs: the module name from the plan, the ids of its done tasks
  (`patternflow history --module <module>`, or
  `grep -rn 'module: <module>'` over `DONE.md` and `archive/DONE-*.md`), the
  manifest rows for the module. Creates the closure file with the module
  header and those task ids.

**GATE 0.** Module, task ids, probe count.

## PHASE 1 - Spec reconciliation

- Agent: `feature-spec`.
- Rebuilds the module's "supposed to do" from its DONE entries and their
  archived plans (`archive/plans/<T-ID>.md`), `docs/features/*` and the roadmap into a short checklist of
  observable criteria (screens, endpoints, permissions, error paths, mobile
  width) - target 10 to 25 lines, written into the closure file. Conflicts
  between sources are listed, not resolved.

**GATE 1.** The checklist. Under L3 the plan approves it.

## PHASE 2 - Verify against spec

- Agent: `e2e-verifier`.
- Instrument: `.patternflow-ai-factory/checklists/feature-completion.md`.
- Runs every manifest probe registered for the module (its run command,
  built app, real services) and the factory config's scoped test command
  for the module. Produces the table `criterion -> evidence -> PASS/FAIL`
  covering the PHASE 1 checklist plus the seven checklist rows.
- A FAIL becomes a `feature-completion-pipeline` task entry in `TODO.md`
  (module, criterion, evidence). No edit here.

**GATE 2 fires only when a FAIL exists**: present the gap tasks; the
closure continues with the FAILs recorded.

## PHASE 3 - Review

- Agent: `diff-reviewer`, over the module's cumulative diff since the safe
  point in every repo that moved (secondary first), vs the reconciled
  checklist. Output: findings table plus the SECURITY-BASELINE rows that
  apply to the module, each `holds | finding`.
- Findings of severity high or above become gap tasks like PHASE 2 FAILs;
  lower findings are recorded in the closure file.

**GATE 3 fires only on a high finding.**

## PHASE 4 - Docs

- Agent: `docs-scribe`, invoked with `mode: closure`.
- `CHANGELOG.md` entries for the module (one Added/Changed/Fixed block
  built from the module's DONE.md entries and commits, not from memory),
  the module's feature README refreshed (or created under
  `docs/features/` when the module has none), and the module's row in the
  program status (`.patternflow-ai-factory/docs/20-tasks/TODO.md` SUMMARY or the
  status table the plan names): `closed YYYY-MM-DD | probes N pass / M
  fail | gaps: T-...`.

## PHASE 5 - Close

- Commit(s), doc-only, standard format, secondary repo first when its
  CHANGELOG moved. Under L3 merge into the base branch locally, never push.
- Report the module's verdict (`CLOSED` or `CLOSED WITH GAPS: T-...`) and
  stop. This pipeline never chains.

## Out of scope

Fixing anything. A second module. Full e2e suite authoring (the registered
end-of-program stage). Dependency updates, infrastructure, deploy.
