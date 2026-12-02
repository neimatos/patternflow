# Lanes

Every TODO item runs in one of three lanes: mechanical, pattern, novel.
The lane drives routing, model, gates and budgets. The Sr. PE decides it
while planning; a cheap router session is only the fallback.

## Who decides the lane

The Sr. PE, in its plan (`engine/prompts/srpe-plan.md` step 7), in this
order:

1. **Core purpose and delta.** One line for what the task makes possible
   and what it changes beyond existing code. The planning effort goes here.
2. **Parts.** What the task needs to be built, per repo ("app: single
   select with remote lookup search", "api: permission resolution over
   the full role chain"). Each need is searched in the component library -
   UI primitives, composites built from them (tables, CRUD screens, forms,
   settings shells), feature-local components, and service modules,
   endpoints and helpers - and gets a fit:
   - `reuse` - the component covers the need as is;
   - `extend` - it needs a change (optional prop, new mode, a branch in an
     existing function) that leaves every existing use unchanged: change
     the component, never fork it;
   - `variant` - the change would alter existing uses: create a variation
     next to the original and leave it untouched;
   - `new` - nothing in the code covers the need; it is designed following
     the established coding and design patterns.
   An intentional fix inside an existing function is `extend`.
3. **Units.** For routing, the task is split into capability units, one per
   repo and kind of change, each a generic phrase: "api: endpoint on an
   existing module that sends an email", "app: switch in an existing
   edit form", "app: complex CRUD page". Deltas - fields, permission
   names, data isolation, feature specifics - are never units.
4. **Lookup.** Each unit is looked up in the pattern registry
   (`.patternflow-ai-factory/templates/features.json`) by `kind`, `repo`, `description` and `instances`, and the
   entry's `docs` anchors are followed into `docs/40-ux` and
   `docs/50-standards`.
5. **Analogue.** Only for units the lookup did not cover: "is there
   already an implementation of this kind of thing in the code, and which
   one?" - a search by reasoning, not exact matching. A module that
   already has an endpoint sending mail is the analogue of a new
   mail-sending endpoint: that unit is not novel. A unit that adjusts an
   existing feature or service, with every part `reuse`, `extend` or
   `variant`, has that feature or service as its analogue.
6. **Register.** Every analogue found is registered before the plan goes
   out: a registry entry with the existing implementation as `exemplar`,
   `status: forming` and `forming_task: <task>` (this task is the second
   instance), plus a pattern-doc section only when the unit carries a new
   rule (otherwise `docs` links existing sections). The unit then routes
   as `pattern` with that key.
7. **Lane.** A part with fit `new`, or a unit with no lookup hit and no
   analogue -> `novel`, and the plan names it. Every part `reuse`,
   `extend` or `variant` and every unit matched -> `pattern`. `mechanical`
   stays for rename, move, format or doc-only changes with no design
   decision. File count enters only as new files (`files_new`, at most
   ~15 for `pattern`); modified files never decide the lane.

**Security-sensitive changes** (auth, tokens, email, data isolation,
destructive endpoints, uploads - SECURITY-BASELINE.md) with an analogue are
`pattern`; they are `novel` only when the sensitive part itself has no
analogue. The security checklist still applies in review, in every lane.

The plan carries the decision in `LOOP-PLAN`: `lane`, `exemplar` (primary
registry key), `core_purpose`, `parts` (`repo`, `need`, `component`,
`path`, `today`, `change`, `fit: reuse | extend | variant | new`), `units`
(`repo`, `unit`, `match: lookup | analogue | none`, `key`, `path`),
`delta`, `pattern_updates`, `standards`, `lane_rationale`, `files_new`,
`files_modified`.
The driver (`route()`) uses that lane directly, without a
router session, and emits `router.classified { source: 'srpe' }`. It
validates the plan first:

- `lane` must be one of the three; otherwise the plan has no valid lane.
- `pattern`: a unit with `match: none` makes the task `novel` (the Sr.
  PE's own data says so; `lane_rationale` becomes that unit). Every unit
  must name a `key` and every key, plus `exemplar`, must resolve in the
  registry; otherwise the plan has no valid lane.

### Router (fallback)

The router (`engine/prompts/router.md`, model `router.model`) runs
only when the plan has no valid lane - a missing or unknown `lane`, a
pattern unit without a key, or a key the registry lacks. It reads the task,
the plan file, the feature tree, the registry and the standards outline,
and emits `router.classified { source: 'router', planIssue }`. It cannot
register analogues: a change whose only analogue is outside the registry
is `novel` for the router. `router.enabled: false` disables only this
fallback: a plan without a valid lane then runs `novel` and the driver
emits `router.fallback { reason: 'router disabled; <plan issue>' }`.

### `--lane` override

`patternflow run --lane <mechanical|pattern|novel>` overrides
both the plan and the router for every task in that run (`source: 'cli'`).
`--lane novel` or `--lane mechanical` skips every classification (the lane-router and the lane gate included). `--lane
pattern` uses the plan's registry keys when they all resolve, otherwise the
router with its lane forced to pattern. Use it to push a single calibration
task through a lane, or `--lane novel` for a whole run when the plan lanes
or the registry misbehave.

## Lane gate and lane-router

After the driver validates the Sr. PE's lane (above), a decision module
reads it before any session runs: `lane-router`
(`engine/decisions/lane-router.mjs`), backed by a decision provider
(TypeSafe today; the interface is in `engine/decisions/client.mjs`; key in
`.patternflow-ai-factory/loop/.env`). It never sees the Sr. PE's conclusions
(`lane`, `lane_rationale`, `lane_checks`, `lane_analysis`); it re-reads the
evidence - TODO item, plan file without its lane block, core purpose,
parts without the Sr. PE's fit, units, delta, standards, registry - with a
fixed question set (lane choice, spec clarity, design complexity, new UX /
permission / settings namespace, the 11 SECURITY-BASELINE risk areas and
whether the cited analogue already performs each, per-part fit `reuse |
extend | variant | new`, per-unit registry pick and fit) plus the owner's
own questions from the calibration store. Code, not the model, combines
the answers with the plan's `files_new` (older plans: `files_estimate`)
against `lanes.pattern.max_files`,
the task's attempts, `lane_checks.mid_flight` / `doc_only` and the pattern
fallback rate of the task's shape (`lane-stats.json`) into a pattern score,
vetoes and a verdict (`mechanical | pattern | novel | uncertain`). Weights
and thresholds live in the versioned calibration store
`.patternflow-ai-factory/loop/decisions/calibration/lane-router.json`.

It never runs on the fallback-router path, on `--lane`, or on resume.

### The flag

`loop.config.json` `decisions.laneRouter.humanGate` (default `true`); one
run can override it with `--lane-gate open|closed`, or
`FACTORY_LANE_GATE=open|closed` (CLI > env > config).
`decisions.laneRouter.enabled: false` removes the module; the gate still works, with a report that says the module is
disabled.

The gate closes only after `decisions.laneRouter.minCasesToClose` labelled
gate cases (code default 100; `0` removes the minimum). Below it, a closed flag
from any source is kept open, and the journal line says so: `lane gate open
(<source> asked closed, kept open until <n> labelled cases, now <k>)`.

**Gate open (calibration).** Every `novel` proposal from the Sr. PE (a
pattern plan with a `match: none` unit included) is held for the owner.
The module still reads it (outcome `shadow`: the final lane is always the
proposal) and records its reading in the case file. Pattern and
mechanical proposals are read in shadow and run as today.

**Gate closed (autonomous).** The module confirms the Sr. PE lane or
overrides it, strictly:

- `novel -> pattern` only when every unit resolves to a registry key (the
  module may fill a `match: none` unit with a registry pick of probability
  >= `thresholds.suggestKey`; the driver's own `laneFromPlan` validates the
  keys, so no exemplar is invented), the pattern score >=
  `overridePattern` and the lane confidence >= `overrideConfidence`;
- `pattern | mechanical -> novel` only on a veto (a unit below
  `unitFloor`, a part read as `new` with probability above
  `1 - unitFloor`, new files above `max_files`, a new UX/permission/settings rule,
  an uncovered sensitive risk, mid-flight, previous attempts, or an owner
  question's veto).

Anything else keeps the Sr. PE lane. When the module is unsure about a
`novel` proposal (`uncertain`, or it disagrees without the evidence to
override) the task is held at the gate exactly as with the flag open,
unless the owner set `decisions.laneRouter.allowUnattendedNovel: true`; then
the novel lane runs unattended and the journal marks the line `escalate`.

Any module failure - no key, SDK missing, API error, timeout, invalid
store, malformed answer - emits `decision.unavailable` and keeps the Sr.
PE lane; with the gate open the task is still held and the report says
`module: unavailable (<reason>)`.

### Shadow mode

Below `decisions.laneRouter.shadowAfterCases` labelled gate cases (code
default 10) the gate report says "calibration only": the module's reading is in
the case file, not in the report, the `gate.hit` event, the
`decision.resolved` event or the journal line, so the owner answers
unanchored. From that count on (and always for a task held with the flag
closed) the report shows the module's verdict, score, confidence, vetoes,
suggested keys, what closed mode would have done, the module's fit for
each part next to the Sr. PE's, and its top readings only - choices, yes/no
answers at 0.5 or above and scores in the upper half, at most 12; every
answer stays in the case file. Every report carries the agreement so
far: module verdict at gate time vs the owner, Sr. PE proposal vs the
owner, and the replay agreement with the current store. The gate closes
only when the owner sets `humanGate: false`.

### Waiting in place

A held task pauses the run where it is - it neither stops nor skips. The
driver writes `.patternflow-ai-factory/loop/gates/<TASK>.lane.md` (report) and the pending case
`.patternflow-ai-factory/loop/decisions/calibration/lane-router/cases/<TASK>.json`, appends the
report to the journal as `### LANE GATE for the owner: <TASK>`, emits
`gate.hit { gate: 'lane' }` and `run.paused { reason: 'lane_gate' }`,
prints the answer file path, then polls for
`.patternflow-ai-factory/loop/gates/<TASK>.lane.answer.json` every
`decisions.laneRouter.gatePollSeconds` (default 15). There is no timeout
unless the run was started with `--lane-gate-timeout <min>`; on timeout
the run stops (`run.stopped`) with the gate pending, and the next run
resumes the wait before planning anything. While waiting the driver keeps
draining the control channel: `pause`/`resume` hold and release the wait,
`skip { task }` drops the task and its gate (the base branch may still carry the
Sr. PE's plan and registry edits for it), and `kill` with no session
running ends the run with the gate pending. Ctrl+C does the same.

The report holds the Sr. PE proposal and `lane_rationale`, the TODO item,
the units table, the registry lookup of each key, the Sr. PE's
`lane_analysis`, the checks (files estimate vs `max_files`, the Sr. PE's
`lane_checks` next to the module's answers when shown, attempts, shape
history), the module reading (or "calibration only" / "unavailable"), the
agreement summary and a pre-filled answer skeleton.

### The owner's answer

```json
{
  "task": "T-ID",
  "lane": "pattern",
  "reasoning": "why, in the owner's words (required)",
  "exemplar": "api_email_side_effect",
  "units": null,
  "delta": null,
  "parameters": [
    { "id": "reuses_existing_mail_template", "type": "noul",
      "instructions": "Does the task send an email whose template and sending code already exist, only with a new trigger?",
      "criteria": { "true": "An existing template and send call are reused.", "false": "A new template or a new mail flow is needed." },
      "effect": { "toward": "pattern", "weight": 0.15, "veto": null } }
  ],
  "weights": { "history": 0.05 },
  "risks": { "email": { "weight": 0.8 } },
  "thresholds": null
}
```

`lane` is final. For `pattern`, `exemplar` / `units` / `delta` override the
plan's (null keeps them) and every unit must resolve to a registry key
through `laneFromPlan`. `parameters` become owner questions in the store
(`id` `^[a-z][a-z0-9_]{2,40}$`, not a base id; `effect.weight <= 0.5`; a
`veto` only toward novel; a `choice` question carries
`effect.options.<label>`). `weights`, `thresholds` and `risks.<id>.weight`
are partial overrides in [0, 1] over known keys. An invalid answer is
journaled (`answer rejected: <reason>`), the gate stays pending and the
driver re-reads the file when it changes.

A valid answer is consumed in the same run: `calibrate()` labels the case,
applies the parameters and bumps the store `version`, backfills answers the
case lacks (module down at gate time, new owner questions) with one API
call, replays every labelled case to refresh `stats.agreeOwner` /
`agreeSrpe`, and emits `decision.calibrated`. The driver appends `- lane
decided at gate: <lane> by owner - <reasoning>` to the plan file, emits
`gate.passed` and `router.classified { source: 'owner' }`, deletes both gate
files and runs the task on the owner's lane. A calibration failure never
blocks the gate: the owner's lane stands.

### Feedback to the Sr. PE

`srpe-plan.md` step 7 carries `{{lane_feedback}}`: the last
`decisions.laneRouter.laneFeedbackCases` (code default 10) resolved gates, newest
first - Sr. PE proposal and rationale, the owner's lane (agreed or
overruled), the owner's reasoning and the parameters added - so the planner
calibrates as well as the module. The plan's `LOOP-PLAN` carries three
fields for the gate: `files_new` / `files_modified` / `files_estimate`, `lane_checks` and `lane_analysis`
(novel only).

`router.classified.source` is `srpe`, `router`, `cli`, `owner` (lane
decided at the gate) or `lane-router` (closed-mode override).

## Pattern lifecycle

A pattern is the structure common to **more than one** feature. Deltas
(fields, permission names, data isolation, feature specifics) are never
part of it; cross-cutting rules live in the project's standards docs
(`50-standards/CODING-STANDARD.md`, `SECURITY-BASELINE.md`, `PATTERNS.md`).
The registry is the single index; docs hold the rules and point back with
`Registry: <key>`.

| Status | Meaning | Written by |
|---|---|---|
| `seed` | a block picked from a pack (`block`: `<pack>/<block>`) that no task has built yet: no code, instances or rules section | the owner, when choosing the project's blocks |
| `forming` | one existing instance plus `forming_task`, the task that will be the second | Sr. PE, at plan time, for an analogue |
| `certified` | two or more `instances` | promotion at task close |
| `unverified` | reference implementation not yet proven end to end; usable, read its `notes` | registry maintenance |

A plan that names a `seed` entry runs in the `novel` lane: a pattern task
copies existing code, and a seed has none yet. The task that builds the block
turns the entry into `forming` (its first instance), and the usual promotion
follows.

At task close (`docs-scribe` PATTERN MAINTENANCE, or the pattern session's
own close):

- a `forming` entry whose `forming_task` is the closing task is promoted
  to `certified` and the task's feature is added to `instances`;
- a spec that flagged a new pattern, or a novel task whose shape now has
  two or more instances, gets its entry (and a doc section when there is a
  new rule) registered.

Without this upkeep every task drifts back to the novel lane. A `forming`
entry whose task is parked stays `forming`; it still points at real code
and remains a lookup hit.

## mechanical

When. Rename, move, format, codemod, comment/doc update with no design
decision.

Flow. One haiku session. No Sr PE. No orchestrator. One verify command.
One commit.

Reference seed. usd 0.30, minutes 15 (see "Cost and time reference"). files <= 30.

## pattern

When. Every part of the task is `reuse`, `extend` or `variant` of code that
already exists, and every unit already exists in the repo in another
feature: a registry entry (lookup) or an analogue the Sr. PE registered as
`forming`. The plan (or, as fallback, the router) names the registry keys.
The delta (schema fields, permission scopes, route entry, i18n keys,
module, the extensions and variants the parts name) is the only novel
content.

Flow. One session, model `lanes.pattern.model`, effort `lanes.pattern.effort`.
The prompt (`engine/prompts/pattern-task.md`) plus a context block the
driver builds: task id, plan file path, who decided the lane, then one
block per unit (repo, match, registry key, kind, status, description,
exemplar paths, analogue path, files with `<name>`/`<ctx>`/delta slots
expanded, slots, docs, notes), the delta JSON, the standards relied on, the
verify command per repo with its working directory, the rule docs per
repo and the allow-list (unit paths, the plan's `allow`, the registry, the
UX and standards docs). A rule in the prompt: "read only inside the
allow-list; if you need another file, stop and return NEEDS_DECISION."

Repos. An entry has `repo: <repo id> | both` (the ids of
`repos.primary.name` / `repos.secondary.name`); a plan unit names its repo.
Units run secondary first, then primary, as the pipelines do. Each unit
follows the rule docs of its repo (the project's standards and the repo's
CLAUDE.md); its verify is the entry's `verify` for that repo, else the
repo's verify commands in the factory config (build plus the scoped test
command, `<module>` from the delta), run in that repo.

Spec, implement, test, review, close collapse into this one session.
Review is a static diff check inside the same session (no separate
session), against SECURITY-BASELINE.md when a sensitive area is touched.
Close is the `docs-scribe` task close (DONE entry, TODO pointer, plan
archived), the pattern maintenance of the lifecycle above, and one commit
per repo, secondary first, merged into the base branch locally.

Reference seed. usd 2.00, minutes 45 (see "Cost and time reference"). **new files <= 15** (`files_new`; modified files do not count), fix_loops <= 2.

Why 15 new files. A CRUD page exemplar (the most common pattern task
built from scratch) typically touches about 15 files, all new except the
route entry - the feature directory, a schema file, an API client file,
and the one appended route entry. A cap below the exemplar's own count would make
the reference pattern itself fail the lane. Modified files are not
counted: adjusting an existing feature touches many files with little new
design, and the parts' fit already says how much is new. (The cap is a
planning rule for the Sr. PE; the driver enforces no per-lane limit.)

## novel

When. At least one part has fit `new`, or one unit has no registry entry
and no analogue in the code (the plan names it): new subsystem, cross-package refactor, ambiguous
requirements, a security-sensitive part with no analogue, or a failed
implementation that needs analysis.

Flow. Existing pipeline: Sr PE plan, orchestrator, subtasks, phase
sessions, gates.

Reference seed. usd 10.00, minutes 180 (see "Cost and time reference"). fix_loops <= 3.

## Cost and time reference

No lane has a cap of its own (a lane cap can kill a session with its work
uncommitted). Every task session runs under the same global
`loop.config.json` `caps`. Each lane has a **reference** instead: the
running average cost and minutes of the tasks that completed in that lane
with the same shape, read from `.patternflow-ai-factory/loop/lane-stats.json`. Shape = the registry
`kind` of the exemplar (`page` | `extension`, `none` without one) plus the
repos touched (a repo id or `both`) - a full CRUD feature on both repos,
an extension of an existing feature on both repos and a single-repo
change cost differently. Fallback chain: lane + kind + repos,
lane + repos, lane, then `lanes.<lane>.reference_seed` in
the factory config (the numbers above). Only a task DONE in its own lane
adds a sample; a lane that fell back to novel is recorded under
`fallbacks` for visibility and never feeds the average. Passing the
reference emits `budget.reference_exceeded` and a journal line; the
session continues.

## Effort tiers

The Claude CLI's `--effort` flag only accepts `low | medium | high | xhigh
| max`. The kit's own `ultracode` tier - accepted wherever an effort is set
(`models.srpeEffort` and `models.taskEffort` in `loop.config.json`, a lane's
`effort` in the factory config) - maps to two things applied together, never
`--effort ultracode` alone:

- CLI flag `--effort max`.
- The session prompt is prefixed with a first line containing exactly
  `ultracode` - the Claude Code keyword that enables multi-agent
  orchestration inside that session.

Every other effort value in config (`low`, `medium`, `high`, `xhigh`,
`max`) passes straight through to `--effort` with no prompt prefix.

Per-lane effort, unaffected by the `ultracode` mapping above:

| Lane | Model source | Effort |
|---|---|---|
| mechanical | `lanes.mechanical.model` (haiku) | `low` |
| pattern | `lanes.pattern.model` | `high` |
| novel | `models.task` / `loop.config.json` `models.taskEffort` | whatever that config says, including `ultracode` |

## Routing contract

Neither the Sr. PE nor the router invents an exemplar: every `pattern`
key resolves in the registry. The Sr. PE turns an analogue into a key by
registering it (`forming`); the router cannot, so for the router no
registry match means novel, and confidence < confidence_floor also routes
to novel.

**Standards are a routing input.** The lane choice weighs three sources,
not the registry alone: the registry, the UX conventions in `docs/40-ux`
and the product standards in `docs/50-standards`. pattern requires every
unit matched and a change that stays inside those conventions and
standards; a change that needs a new UX pattern or a new permission or
settings namespace is novel even when an entry matches. A
security-sensitive area is novel only when the sensitive part has no
analogue (see "Who decides the lane"). The Sr. PE reads the docs through
the entries' `docs` anchors; the driver builds the heading outline the
fallback router reads from `router.standards_docs` in
the factory config. Kit-internal docs are not classification inputs.

## Resume

`state.tasks[task].plan` keeps the `LOOP-PLAN` (lane fields included) and
`.routed` the serializable routing: `lane`, `source`, `exemplar`, `units`
(without registry entries), `delta`, `standards`, `verify`, `confidence`,
`rationale`. A driver restart re-reads the entries from the live registry
(a key that left it turns the task `novel`) and never re-plans or
re-routes; a task whose plan was saved but not yet routed takes the plan's
own lane, else novel.

## Lane fallback

A pattern or mechanical task falls back to `novel` when:

- the lane session ends `NEEDS_DECISION` (any ambiguity the lane's prompt
  told it to stop on instead of deciding), or
- the lane session ends `FAILED` twice - the lane gets one retry on
  `FAILED` before the fallback triggers, or
- the lane session hits a global cap (`loop.config.json` `caps`).

On fallback the driver emits `router.fallback { task, reason: 'lane-failed',
stop, previousAttempt }` and runs the task through the existing novel path
(`runTask(plan)`), on the same task branch. The novel session's start
prompt carries the "previous lane attempt" block
(`engine/prompts/task-lane-fallback.md`): per repo the branch, `git status
--porcelain`, `git diff HEAD --stat` and the task branch's commits not on
the base branch, plus the lane's last summary, output tail and stop reason. That
work is the novel session's starting point: verify and complete it, never
redo, discard, reset or stash it.
`state.tasks[task].lane` and `.laneAttempts` record which lane(s) a task
went through and how many attempts each one took, so a task that fell
back is visible in the state file, not just the journal.

## What lane classification is NOT

- It is not a quality gate. All three lanes require automatic verify
  (the verify commands of the factory config and the lint gate
  `patternflow lint-new` per repo changed).
- It is not a permanent label. A pattern or mechanical task that hits
  `NEEDS_DECISION` or fails verify twice is re-classified as novel and
  re-enters the loop at autonomy L0 (a gate at start and close; the levels
  are defined in `feature-pipeline`).
