# Task Template

Format of a `TODO.md` entry. The header (metadata) exists from `BACKLOG`
onward; the spec is filled in by `feature-spec` in PHASE 1 of the
pipeline.

## Header (mandatory from creation)

```markdown
### [T-000] Short, concrete title
- type: feature | fix | chore
- priority: 1..9        (lower = more urgent)
- autonomy: L0 | L1      (L2 only with per-batch authorization)
- state: BACKLOG          (waiting-owner or owner-in-progress: the loop never picks it)
- milestone: (optional) a name listed in loop.config.json "milestones"; omit when the task belongs to none
- origin: roadmap §N | test from <phase/date> | user report
- contract: /endpoint (API state)
- design-refs: (optional) path to the visual reference doc, or
  `to be requested` when the task needs a reference the user hasn't
  provided yet
- blockers: none | dependency description
```

## Spec (filled in during PHASE 1, critical gate)

```markdown
#### Spec
- context: {feature directory}/
- route: /path          permissions: [...]
- endpoints: method + path + what each one returns
- schema: {schema file} (fields)
- screens: list of screens and what each one does
- files to create: explicit list
- files to modify: explicit list
- implementation plan: per file, what is added / changed / removed -
  signatures and blocks, not prose. For modified files: the anchor
  (function/section) and the nature of the edit
- design decisions: every choice made, with a one-line why. Exhaustive by
  definition - a decision not on this list does not exist yet, and hitting
  one during execution is a gate with write-back
- security: authz (permissions/guards per endpoint or route), input validation,
  data isolation, data exposure - each mapped to SECURITY-BASELINE.md;
  "n/a" only with justification
- test plan: test files to update/create, the scoped test pattern, and
  which error paths the acceptance criteria exercise
- verification tier: full | scoped
- out of scope: what this task does NOT do
- pattern deviations: none | justification

#### Acceptance
- [ ] observable criterion 1
- [ ] observable criterion 2
```

While a task runs, its full entry lives in
`.patternflow-ai-factory/docs/20-tasks/active/{task}.md` (created at PHASE 0); the
TODO keeps only the header plus a pointer. Phases read and write the
active file, never `TODO.md`.

## Completion-phase spec (feature-completion-pipeline, PHASE 1)

Used instead of the full spec above when the task closes a known gap in an
existing module. The active file stays minimal - the
header, `spec: in this file | active/{task}.spec.md`, one status line per
phase - and the spec is code-level: every piece of code and the exact file
and anchor it goes in, written in the repo's own patterns, so builders place
it without deciding anything.

````markdown
#### Spec (completion)
- module: {module name}    service module(s): {src/<module> | none}
- probe: {manifest path | new}        acceptance: {one observable criterion}
- out of scope: {explicit}
- security: {only the rows that change: guard / validation / isolation, one line each} | n/a

##### {path/to/file}  (action: insert after | replace | delete | create)
- anchor: `{unique existing line or symbol}`
- means: {one line - what this does for the module}
- mirrors: `{repo file whose pattern this copies}`
```{lang}
{the exact code, complete and compilable in context}
```

##### {next file} ...

#### Status
- phase 1 spec: done YYYY-MM-DD
- phase 2 implement: {pending | done - build ok, lint ok, scoped tests ok}
- phase 3 test: {probe path} {PASS | FAIL} - {evidence pointer}
- phase 4 close: {commits}
````

No audit table, no planned-vs-executed table, no CHANGELOG line in the
active file. When the plan says "audit first", the gaps found go in at most
10 lines above the first file block.

## Rules

1. **An id is never reused.** A cancelled task becomes `state: CANCELLED`
   with a reason; the entry isn't deleted.
2. **`autonomy: L1` requires an automatic verify** that covers the entire
   acceptance criteria. If acceptance depends on visual inspection, it's
   L0.
3. **`state: BLOCKED` requires `blockers` filled in** with what needs to
   happen to unblock it and who it depends on.
4. **Acceptance criteria are observable**, not "works well". "Create an
   record via the form and see it in the list after a reload" is observable.
5. **`out of scope` is mandatory in the spec.** It's what stops the agent
   from expanding the task on its own.
6. A task whose spec exceeds ~15 files to create should be split.
7. **`design-refs: to be requested` requires `feature-spec` to ask the
   user for the references before describing any screen.** Never invent a
   layout in their absence.

## States

Note: the state literals below (`BACKLOG`, `FUTURE`, `CANCELLED`, etc.) are
the exact tags used as search/filter tokens across the whole TODO.md. Use
them as written.

| State | Meaning | Who moves it |
|-------|---------|---------------|
| `BACKLOG` | planned, no spec | user creates |
| `READY` | spec approved, waiting for authorization to start | PHASE 1 gate |
| `IN_PROGRESS` | in execution | orchestrator |
| `REVIEW` | implemented, waiting for validation gate | orchestrator |
| `DONE` | acceptance approved and committed; its entry is in `DONE.md` | final gate |
| `BLOCKED` | wanted now, but there's an external dependency (product, another repo, decision) | any phase |
| `FUTURE` | deliberately deferred expansion; doesn't compete for priority now | user |
| `CANCELLED` | dropped, with a reason | user |

On `DONE`, the task leaves `TODO.md`: `docs-scribe` appends a DONE entry of
at most 6 lines to `DONE.md` (newest last) and removes the task's entry from
`TODO.md`, which holds open tasks only. The driver keeps `DONE.md` short: older
entries move to `archive/DONE-<label>.md`. Look a done task up by its id
(`patternflow history <T-ID>`), never by reading the files whole.

`BLOCKED` and `FUTURE` are different: `BLOCKED` is something we want to
deliver but is stuck; `FUTURE` is something we decided not to do yet, even
if it were possible. The orchestrator ignores both when picking the next
task.
