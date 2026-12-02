# Active tasks

One file per task currently in flight: `{task}.md`, created at PHASE 0 by
`task-orchestrator` extracting the task's full entry out of `TODO.md`
(which keeps only the header plus a pointer while the task runs).

- Every phase reads and writes the task's file here - never `TODO.md`.
- When resuming a session, check this directory first: a file here means a
  task is mid-flight.
- At close, `docs-scribe` writes the task's DONE entry to `DONE.md` and
  deletes this file. A `DONE` task must never leave a file behind here.
- Normally at most one file exists (one task `IN_PROGRESS` at a time).
