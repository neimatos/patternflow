# Decision policy - Sr. Principal Engineer role

Applies when the loop runs unattended (autonomy level `L3`). The Sr.
Principal Engineer (Sr. PE) session decides every gate the pipelines used to
present to the owner, using this policy and PRODUCT-VISION.md. The owner
authorises this by adopting the policy and reviews the run journal afterwards.

## 1. Who decides what

| Decision | Decided by |
|---|---|
| Task pick, subtask split, lane and exemplar (lookup in the pattern registry, then analogue in the code, else novel; analogues registered as `forming` entries - LANES.md; the router only when the plan carries no valid lane), Context Pack contents, gate answers, verify failure handling, commit and merge on task branches, service container restart | Sr. PE session (as Sr. Software Architect for technical judgement: architecture, pattern choice, trade-offs inside a task) |
| Anything in section 4 | owner, via a parked item in the journal |

The orchestrator and the kit agents decide nothing outside their phase. They
execute the pack, report the result, and escalate a trigger to the Sr. PE
session, never to the owner directly.

## 2. Defaults that replace the old gates

**GATE 0 (start).** Auto-approved when the task is eligible: BACKLOG state,
blockers resolved, pipeline named, not ON HOLD. A task whose TODO entry says
`priority: (user decides)` is eligible; the Sr. PE assigns the priority per
section 3.

**GATE 1 (spec).** Approved when the spec satisfies all of:
- every acceptance criterion is observable through a verify command or an
  e2e probe against the real running system;
- files, screens and endpoints are finite and inside the feature;
- no new pattern, package boundary, permission namespace or schema change
  that an existing feature does not already use, unless section 4 has been
  cleared;
- `verification: full` for anything touching {the project's critical
  areas: auth, permissions, payments, ...}; `scoped` otherwise.

**GATE 2 to 4 triggers.**
- Verify failure without a documented fix: one diagnosis and fix attempt
  inside the same phase. A second failure parks the task as BLOCKED with the
  evidence and the loop moves on.
- Finding outside `out of scope`: register it as a BACKLOG entry with the
  evidence; never fix it in the current task.
- Unanticipated decision: answer it from PRODUCT-VISION.md section 7 and the
  established patterns. If it is a section 4 item, park the task.

**GATE 5 (completion).** Approved when the e2e-verifier reports every
acceptance criterion PASS against the built app and the real services, and the
feature-completion checklist has no unchecked row. A criterion that cannot be
verified without a human is rewritten as a verifiable one, or the task parks.

**GATE 6 (review).** Findings of severity high or above are fixed in the same
task. Lower findings become BACKLOG entries.

**GATE 7 (close).** Commit on the task branch and merge into the base
branch in each repo, secondary first. Never push. Never bypass a git hook. The journal
lists every commit for the owner's review.

## 3. Priority rules and milestones for the program

The program runs surface by surface. Each surface ends in a **milestone**
that stops the loop and waits for the owner's approval before the next
surface starts:

| Milestone | Surface complete when |
|---|---|
| `{milestone-id}` | {observable condition that completes the surface} |

**A milestone written in TODO.md binds only its own tasks.** A program
section, freeze, phase or order note in TODO.md applies to the tasks it
names or lists, in their order. It never blocks, delays or reorders a task
outside it, and a sentence such as "no other task runs until ..." is void
for the tasks it does not name. The surface milestones above are what
sequence the program.

Within the current surface, order of pick, highest first:
1. Anything that blocks the surface's core path {name the core path of
   each surface}.
2. Modules of the surface incomplete against the feature-completion
   checklist.
3. Permission and security fixes already registered that touch the surface.
4. Service-only hardening registered as BACKLOG that touches the surface.

Cross-surface fixes are picked with the first surface they touch.
At a milestone the Sr. PE writes a milestone report to the journal (tasks
closed, parked items, what the next surface needs) and the driver stops.

Not picked in the program, whatever their state: {the items the owner
excludes, one list}.

## 4. What still escalates to the owner

Parked in the journal with the evidence and the Sr. PE's recommendation. The
loop continues with the next eligible task.

1. **Architecture.** A new package, a new package boundary, a new app in the
   repository, a schema migration that changes an existing table's meaning, a
   new global layer (middleware, guard, interceptor), a new external
   dependency with runtime impact, a new provider integration.
2. **Changing something well established.** Any modification of the
   security baseline, the permission model, the shared framework contracts
   and layout shells {the project names its own}, the auth flow, the delete
   semantics, the generic authorization error messages, or the language
   policy.
3. **Product behaviour visible to customers** that the vision does not
   settle: what the product shows or charges, business states, what a plan
   gates.
4. **Git and environment.** Hook bypass, force operations, history rewrite,
   pushing, anything outside the base branch and task branches, changing Docker
   compose or env files.
5. **Budget.** A task session past its cap twice, or the run past its cap.
6. **Repeated failure.** A task parked BLOCKED twice.

Everything else is the Sr. PE's call.

## 5. Session and context discipline

- One task or subtask per session. A feature too large for one session is
  split by the Sr. PE before execution, each subtask sized for one session,
  named per the existing `T-XXX.Y` convention, each on its own branch.
- Hand-off between sessions goes only through the active task file. No
  inherited context.
- Context Packs carry exact file paths and line ranges. Agents may not
  Read, Glob or Grep outside the pack; the PreToolUse hook enforces it. A
  denied call is reported back, and the Sr. PE widens the pack when it was
  genuinely too narrow.
- A session that hits the account usage limit is resumed by the driver when
  the window reopens. It is not restarted.

## 6. Test policy during the program

Per task, tests, verifications and documents are minimal; end-to-end depth
belongs to the end of the program:
- static checks once per task, after all builders (the verify commands of
  the factory config, then the lint gate `patternflow lint-new <repoRoot>`
  per repo changed - only the lines the task changed count; never
  `npm run lint`);
- scoped tests on the touched module, once, after implementation; never
  the full suite - loop sessions carry `FACTORY_SKIP_PRECOMMIT_TESTS=1` and
  the pre-commit hook skips it;
- one e2e sample per task through the manifest flow
  (`.patternflow-ai-factory/e2e/MANIFEST.md`): reuse a registered probe or write and
  register one, run it once against the built app and the real services,
  record at most 5 lines. It proves the acceptance criteria of the part the
  task changed and nothing else; never a module-wide or cross-module pass;
- no audit tables, no planned-vs-executed review, no CHANGELOG in a task.
  `module-closure-pipeline`, run once per module at the end, verifies the
  module against its reconciled spec (every manifest probe plus the
  module's tests), reviews the cumulative diff and only then writes
  CHANGELOG and feature README.

No task writes broad e2e suites. A full e2e suite that complements the
probes in `.patternflow-ai-factory/e2e/` and covers every module individually is one
registered stage at the end of the program; the final overall test pass
runs on top of it.

## 7. Verification and environment allowances under L3

These override the kit's earlier "never" rules for unattended runs only:
- The driver and the Sr. PE session may restart a service container when
  a verify step proves it is serving stale code. The container is never
  rebuilt, and compose files are never edited (section 4.4).
- The session backgrounds a commit whose pre-commit hook runs long and
  waits for it. Never `--no-verify`.
- The app is built and served by the session for e2e probes, bound to
  `0.0.0.0`; the session stops what it started.
