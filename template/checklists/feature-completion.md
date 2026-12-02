# Feature Completion Checklist

The definition of "complete" that every agent, the orchestrator and the
session share. This is the **closure instrument**: used by
`module-closure-pipeline` PHASE 2, once per module at the end of the
program, one row per item with `OK` or `GAP (evidence)`. Completion tasks
(`feature-completion-pipeline`) do not fill it - the Sr. PE plan states
what is missing and the task closes exactly that.

Each row's check must be cheap and observable - a file to open, a request
to make, a screen to load. The check is a verification pass against the
module's reconciled spec, not a re-read of the whole module.

| # | Item | What OK means |
|---|------|---------------|
| 1 | Pages / CRUD | every screen the roadmap names exists; create, list, edit, delete work with persistence confirmed after reload |
| 2 | Caching | lists use the project caching pattern; mutations invalidate; TTL per standard |
| 3 | Endpoints | every screen action maps to a live endpoint; the contract matches the shared types field by field |
| 4 | Error handling | errors follow the project's error pattern; four screen states (loading, empty, error, forbidden); designed error paths behave as specified |
| 5 | Boundaries and interfaces | no cross-feature import; no package boundary violation; interfaces with other modules go through documented contracts |
| 6 | Permissions | route permissions declared and confirmed against the service; field-level visibility applied per profile; the wrong profile gets the forbidden path, never a blank page |
| 7 | Security | the applicable `SECURITY-BASELINE.md` items hold for this feature |

## Output format (PHASE 2 of module-closure-pipeline)

```markdown
### Closure verification: <module> (YYYY-MM-DD)
| # | Item | Result |
|---|------|--------|
| 1 | Pages/CRUD | OK / GAP: <evidence, file, probe or request> |
| ... | | |
```

- Written into `.patternflow-ai-factory/docs/20-tasks/closure/{module}.md`, below the
  reconciled checklist and the probe/test table.
- **All rows OK** - the module closes; the pipeline proceeds to review and
  docs.
- **Any GAP** - the gap becomes a `feature-completion-pipeline` task in
  `TODO.md` with the evidence; the closure records it and continues. Never
  fixed inside the closure run.
