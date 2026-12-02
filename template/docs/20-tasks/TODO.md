# TODO - feature-based backlog

Rules:

1. Tasks are defined **by feature**, named `T-<FEATURE>-<NNN>`. A task closes
   only when its feature-completion checklist is fully checked - "feature
   works end to end" is the unit of progress, not "defect fixed".
2. Execution runs in a continuous loop per task: GATE 0 and GATE 1 (and
   trigger gates) apply as the pipeline defines; subtasks are implemented
   and checkpoint-committed one by one with no per-subtask gates; GATES
   5/6/7 (basic e2e checks + review + docs) consolidate at the end of the
   whole task.
3. Full E2E script suites are separate future tasks, not part of feature
   tasks.

Entry format: `_TASK-TEMPLATE.md`.

## SUMMARY

| State | Count |
|---|---|
| BACKLOG | 0 |
| IN_PROGRESS | 0 |
| DONE | see `DONE.md` (older entries in `archive/`) |

## IN_PROGRESS

## BACKLOG

## FUTURE REVISIONS (registered, not yet prioritized - promote to BACKLOG with a priority to make eligible)
