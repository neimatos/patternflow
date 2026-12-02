# Definition of Done - per phase

Mandatory checklist before presenting any GATE. If an item fails, the gate
is not presented - fix it first.

## Resuming a task

- [ ] `active/` checked first: a file there means a task is mid-flight;
      state read from the active file (falling back to TODO.md only for
      tasks that predate the mechanism), not re-derived or re-narrated
- [ ] One line reported: task, phase, what was already approved - not a
      full re-briefing of prior phases

## Every phase

- [ ] The phase's stated goal was fully accomplished
- [ ] The phase's verification command ran and passed
- [ ] Nothing outside the spec was changed; `out of scope` was respected
- [ ] Lint gate `patternflow lint-new <repoRoot>` passes for each repo changed
- [ ] No construct `CODING-STANDARD.md` forbids, and no empty `catch {}`, introduced
- [ ] No emoji in code, comments or documentation
- [ ] Code comments per `CODING-STANDARD.md`
- [ ] No package boundary violation
- [ ] No design decision made outside the spec - any that came up became a
      gate and was written back into the spec before continuing
- [ ] Artifact whitelist respected: no file created beyond the spec's list
      and the task's own artifacts (active entry, journal, design-refs,
      e2e evidence, DONE/CHANGELOG at close)
- [ ] Task state updated in the active file (and TODO SUMMARY on
      transitions)
- [ ] If the task closed as DONE: its 6-line entry appended to DONE.md,
      its entry removed from TODO.md, the plan moved to archive/plans/
- [ ] Gate decision made per `SKILL.md`'s "When a gate fires": open one only
      for an undocumented verify failure, an out-of-scope finding, or an
      unanticipated decision - otherwise fold the result into the closing
      summary and continue without stopping
- [ ] Lean output - none of: a preamble ("I will now...", "Let me..."),
      restating the request, narrating each tool call or command batch,
      a summary of your own work outside the GATE 7 closing checkpoint,
      redundant explanation, praise. The one exception, and it is
      mandatory: the agent activity indicator - exactly two lines per
      dispatch, `-> {agent} start: PHASE {n} - {work}` and
      `<- {agent} done: {result}` (variants `gate:` / `blocked:`)
- [ ] Whatever was left pending or out is explicitly declared

## PHASE 1 (spec)

- [ ] Every schema field traceable to the API contract
- [ ] Files to create and modify listed explicitly and finitely
- [ ] Implementation plan covers every listed file (what is added/changed/
      removed - signatures and blocks, not prose)
- [ ] Design decisions listed exhaustively, each with its why
- [ ] Security section complete: every SECURITY-BASELINE item addressed or
      justified "n/a"
- [ ] Test plan present; verification tier set (full | scoped)
- [ ] Acceptance criteria observable, not subjective
- [ ] Gaps became questions to the user, not assumptions
- [ ] Feature pattern deviations justified in writing

## Build phases (2, 3, 4)

- [ ] The `PATTERNS.md` section of the pattern followed; omissions justified
- [ ] `PACKAGE-BOUNDARIES.md` respected (where schemas and API calls live)
- [ ] No import between features
- [ ] Route declares its permissions
- [ ] No permission check by role

## PHASE 5 (functional verification)

- [ ] Applicable to this task: `feature`, `fix`, or any task touching UI/API
      behavior. A chore with no such surface skips this phase - confirm
      that's stated in the spec, not assumed
- [ ] Services confirmed running and their health check returning ok
      (`API-CONTRACT.md`; only verified - never started, restarted or
      stopped by an agent)
- [ ] Application served from the production build and actually navigated
- [ ] Tier from the spec applied (`full | scoped`) - never changed mid-run
- [ ] Every acceptance item has a recorded result, designed error paths
      included
- [ ] CRUD with confirmed persistence after reload (scoped: on what the
      task changed)
- [ ] Every user profile the spec names validated (scoped: only where the
      spec says that surface changed)
- [ ] Loading, empty, error and forbidden states verified (scoped: only
      where the spec says that surface changed)
- [ ] Console and network tab inspected, no new error
- [ ] Explicit verdict: APPROVED or REJECTED

## PHASE 7 (closing) - always required

- [ ] TODO updated: task state and SUMMARY block
- [ ] CHANGELOG updated in the correct section
- [ ] Concise closing summary presented: what was done, where, whether
      acceptance criteria were met - covering every phase in one pass, not
      repeating what earlier gates (if any) already showed
- [ ] Commit message presented to the user BEFORE executing, together with
      the summary above
- [ ] No emoji, no `Co-Authored-By`

## L1 tasks (autonomous)

- [ ] The automatic verify covers the **entire** acceptance criteria
- [ ] If it doesn't, the task was downgraded to a user gate and this was
      reported
- [ ] No autonomy level promotion was made by the agent
