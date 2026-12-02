# Event Schema

Append-only NDJSON. One line per event. Never rewrite. Never delete.

## Where events go

Two sinks, written to by both the driver and the `emit-event` hook:

- **Live stream**: `.patternflow-ai-factory/state/events/current.ndjson`. Truncated at
  the start of every run. Listed in `.gitignore` - never committed. This is
  what an event viewer tails while a run is in progress.
- **Per-run ledger**: `.patternflow-ai-factory/loop/journal/<runId>.ndjson`. One file
  per run, append-only, never truncated. Tracked in git and committed by
  the owner alongside that run's `journal/<runId>.md`. This is the durable
  record of a run once it's over.

`.patternflow-ai-factory/state/` as a whole stays in `.gitignore` - only the per-run
ledger under `.patternflow-ai-factory/loop/journal/` is tracked, because it lives
outside `state/`.

Config: `loop.config.json` `events = { current, perRunDir, perRunLedgerDir:
'.patternflow-ai-factory/loop/journal' }`; the factory config `events` carries
`per_run_ledger_dir: .patternflow-ai-factory/loop/journal`.

## Common envelope

| field      | type   | notes                                             |
|------------|--------|---------------------------------------------------|
| ts         | string | ISO-8601, UTC                                     |
| runId      | string | one per driver run                                |
| parentId   | string | session/agent that spawned this, or runId         |
| sessionId  | string | unique per agent session, or absent for run events|
| kind       | string | dotted name, see below                            |
| payload    | object | kind-specific                                     |

Field names are camelCase on the wire, matching the driver's `emit()` and
the hook's own writer.

## Who emits what

Two writers put events on the two sinks above: the driver process itself,
and the `emit-event` hook running inside each Claude session (`PreToolUse`
and `PostToolUse`, no matcher - see Session below). Everything else in
this document that isn't listed under either writer is a schema kind that
exists for event consumers but that nothing in the current contract
emits yet - marked **reserved** below.

### Driver-emitted

Run lifecycle
- run.started       { lane_set, budgets, project, laneGate, laneGateSource }
  - `laneGate`: `open | closed`, the lane gate for this run (LANES.md, "Lane
    gate and lane-router"); `laneGateSource`: `cli` (`--lane-gate`), `env`
    (`FACTORY_LANE_GATE`) or `config` (`loop.config.json`
    `decisions.laneRouter.humanGate`).
- run.paused        { reason: 'user' | 'usage_limit' | 'lane_gate', label?, until?, resetLabel?, task?, file?, answer? }
  - `lane_gate`: a lane gate is pending; the run waits in place, polling
    `answer` (the owner's answer file) for `task`; `file` is the report.
  - `usage_limit`: `label` is the session label that hit the limit, `until`
    the ISO instant the driver sleeps to (CLI reset time + 90 s, or the
    `usageLimitPollMinutes` fallback), `resetLabel` the parsed
    `HH:MM (zone)` text.
- run.resumed       { reason?: 'usage_limit' | 'lane_gate', label?, task?, skipped? }  (empty payload after a user pause)
  - `lane_gate`: the owner's answer was accepted (the task runs next), or
    `skipped: true` when a `skip` control command dropped the gated task.
- run.stopped       { reason, by }
  - `by: 'driver'`: before planning a new task a repo sits on a branch other
    than the base branch with uncommitted tracked changes (a parked task's leftovers); the
    run stops instead of planning on that branch. Also `lane gate pending:
    <task>` when a lane gate wait ends without an answer (`--lane-gate-timeout`
    elapsed, or a `kill` control command with no session running); the next
    run resumes the wait.
- run.completed     { status, total_usd, minutes, tasks_done }

Budget
- budget.warn       { scope: 'run', spent, cap } | { scope: 'account', kind: 'usage_limit', label }
  - `account`/`usage_limit` fires on every usage-limit hit, before `run.paused`.
- budget.exceeded   { scope: 'task', task, session, action, lane? }
  - only when a global cap of `loop.config.json` `caps` is hit (the CLI's
    `error_max_budget_usd`/`error_max_turns`). Lanes have no cap of their own.
- budget.reference_exceeded { task, lane, fallback, metric: 'usd' | 'minutes', value, reference, basis, session }
  - informational only; the session continues. Fires once per metric per
    task when the task passes its lane reference (see `task.picked`).
    `minutes` is the sum of the task's session minutes, checked live every
    30 s; `usd` is checked when a session ends (the CLI reports cost only at
    exit). `lane` is the routed lane; `fallback` is true once the task runs
    the novel path after a failed lane session.

Task lifecycle
- task.picked       { task, lane, laneSource, pipeline, resumed, repos, shape, reference, caps }
  - `laneSource` is the `source` of the task's `router.classified`
    (`srpe` | `router` | `cli` | `owner` | `lane-router`), or null for a
    routing saved before it existed.
  - `repos`: the repos the task touches (the primary repo always, the
    secondary when a unit - or, without units, a plan `allow` path - is in
    it). `shape`: `{ kind, repos }` - `kind` is the registry `kind` of the
    exemplar (`page` | `extension`, `none` without one), `repos` is a repo
    id or `both`.
  - `reference`: `{ usd, minutes, basis, samples }` - the running average of
    the `.patternflow-ai-factory/loop/lane-stats.json` samples of the same lane and shape, falling
    back to lane + repos, then lane, then `lanes.<lane>.reference_seed`
    (`basis`: `avg of N <lane>:<kind>:<repos>`, `avg of N <lane>:<repos>`,
    `avg of N <lane>` or `seed`). A reference, never a cap. `caps`: the
    global `loop.config.json` caps every lane runs under.
- task.started      { task, attempt, pipeline, lane?, resumed, ci }
  - `ci`: the CI tier of the task's pull request `{ tier, workspaces }`, from the
    Sr. PE's plan (`docs/ci.md`), or the default tier when the plan has none.
- task.resumed      { task, session, lane }
  - driver restarted with the task in flight: its saved plan and lane are
    reused, the Sr. PE and the router are skipped, `session` is the session
    id that will be resumed (or null when only the active file existed).
- task.completed    { task, status, lane, fallbackFrom?, usd, minutes, leftOn }
  - `usd`/`minutes`: the task's sessions summed. `leftOn`: `{ repo: branch }`
    where each touched repo was left (the base branch after a merged DONE, the task
    branch otherwise); null when a session was left RUNNING.
- task.failed       { task, reason, last_error }
- task.parked       { task, status, lane, fallbackFrom?, usd, minutes, leftOn }  (park() emits an earlier task.parked with reason)
- task.retried      { task, attempt }

Router
- router.classified { task, lane, confidence, exemplar, delta, standards, rationale, source, units?, planIssue?, decision? }
  - `source`: `srpe` - the lane came from the Sr. PE's `LOOP-PLAN` (no router
    session; `confidence` is null, `rationale` is the plan's `lane_rationale`,
    `units` is the plan's unit list `[{ repo, unit, match, key, path }]`);
    `router` - the fallback router decided because the plan had no valid lane
    (`planIssue` says why: `plan has no lane`, `plan lane <x> unknown`,
    `unit "<unit>" names no registry key`, `plan exemplar <key> not in
    registry`, ...); `cli` - `--lane` override; `owner` - the owner's answer
    at the lane gate (`rationale` `owner at lane gate: <reasoning>`);
    `lane-router` - the lane-router overrode the Sr. PE lane with the gate
    closed (`rationale` names the score and vetoes).
  - `decision`: the lane-router's brief (see `gate.hit`) when the module read
    a Sr. PE lane and the reading is not concealed.
  - A plan whose lane is `pattern` but lists a unit with `match: none` is
    emitted as `lane: novel`, `source: srpe`, rationale `unit without analogue: <unit>`.
- router.fallback   { task, reason }
  - `reason`: `router disabled; <plan issue>`, `registry missing`, `router returned
    no JSON`, `router usage-limited`, `unknown lane <x>`, `exemplar <key> not in
    registry`, `confidence <c> < <floor>`, or `lane-failed` (a lane session ended
    NEEDS_DECISION/BLOCKED, hit a global cap or failed twice; the novel path runs).
  - `lane-failed` also carries `stop` (`cap` | `timeout` | `no-result` |
    `needs-decision` | `blocked` | `failed`) and `previousAttempt`
    `{ repo: { branch, changed, commits } }`: the lane's work, which the
    novel session receives as its starting point.

Branches
- git.branch        { task, repo, branch, from, created, carried }
  - the driver checked out the task branch before a task session: `created`
    when it branched from the base branch, `carried` = uncommitted tracked changes
    that moved with the checkout.

Gates
- gate.hit          { gate: 'milestone', milestone } | { gate: 'decision', task, escalation, lane? } | { gate: 'lane', task, file, answer, reason, proposed, shadow, module }
  - `milestone`: the Sr. PE reported the surface's milestone; the run stops
    until `--approve`.
  - `decision`: a task session ended `NEEDS_DECISION` (the Sr. PE answers).
  - `lane`: a Sr. PE `novel` proposal is held for the owner (LANES.md, "Lane
    gate and lane-router"). `reason`: `flag-open` (the lane gate flag is
    open) or `closed-unsure` (flag closed, the lane-router is unsure and
    `allowUnattendedNovel` is false). `file`/`answer`: the report and the
    answer file path. `shadow`: whether the report shows the module's
    reading; `module` is its brief (`{ verdict, lane, outcome, escalate,
    patternScore, confidence, vetoes, suggestions, model, storeVersion }`)
    when shown, else null. The run then waits in place (`run.paused
    { reason: 'lane_gate' }`).
- gate.passed       { gate: 'lane', task, lane, by: 'owner', storeVersion }
- records.published { status: 'committed' | 'pushed' | 'push-failed' | 'failed', branch, files, detail }
  - the run records were published on the records branch (`loop.config.json` `records`)
  - the owner's answer was valid; `lane` is final and the task runs on it in
    the same run, after `router.classified { source: 'owner' }`.
    `storeVersion` is the calibration store version after `calibrate()`, or
    null when calibration was skipped.

Decisions (decision modules, `engine/decisions`; every payload carries `module`)
- decision.mode     { module: 'lane-router', mode: 'calibration' | 'autonomous', gate: 'open' | 'closed', source: 'cli' | 'env' | 'config', available, reason? }
  - once per run, right after `run.started`. `available` = API key found and
    SDK importable (no API call); `reason` when not: `disabled`, `no-key`,
    `sdk-missing`.
- decision.requested { module, task, mode, questions }
  - before the decision provider call; `questions` is the number of questions asked.
- decision.resolved { module: 'lane-router', task, mode, proposed, verdict, lane, outcome, escalate, patternScore, confidence, vetoes, model, storeVersion, ms, tokensIn, concealed? }
  - `outcome`: `confirm | override | disagree | uncertain` in autonomous
    mode, `shadow` in calibration mode (the lane is always the proposal).
    `lane` is the lane the module hands back to the driver.
  - `concealed: true` with `verdict`, `escalate`, `patternScore`,
    `confidence` null and `vetoes` empty: a novel proposal held at an open
    gate before shadow mode starts; the reading is only in the case file.
  - without `module`, `decision.resolved { task, escalation, status, summary }`
    is the Sr. PE's answer to a session escalation (`gate.hit { gate:
    'decision' }`).
- decision.unavailable { module, task?, reason, status? }
  - `reason`: `disabled | no-key | sdk-missing | invalid-store | timeout |
    connection | api-error | invalid-request`; `status` is the HTTP status on
    `api-error`. The Sr. PE lane stands; nothing else changes.
- decision.calibrated { module, task, version, added, changed, cases, agreeOwner }
  - after the owner's lane-gate answer: `version` is the store version,
    `added`/`changed` count owner questions added and store keys changed,
    `cases` the labelled cases, `agreeOwner` the replay agreement (0..1 or
    null).

Session (driver side)
- session.start     { role, model, effort, task, subtask, allow_list }
- session.end       { status, cost, costDelta, costBaseline?, tokensIn, tokensOut, minutes, exitCode, timedOut, capHit, usageLimited }

`session.end`'s `tokensIn`/`tokensOut` come from the CLI JSON result's
`usage.input_tokens`/`usage.output_tokens`, or `0` when the result carries
no usage block (e.g. an error result). `cost` is the CLI's
`total_cost_usd`, which is the session's cumulative total and is restored
on `--resume`; `costDelta` is what this call added (total minus the last
total seen for the same session id, floored at 0). Sum `costDelta`, never
`cost`, to get what a run spent. A new session is recorded with a total of
0 before it spawns, so a session killed without a result and resumed later
counts all its work on the resume. A `--resume` of a session with no
recorded total at all (started before totals were tracked) sets
`costBaseline: 'unknown'`: its lifetime total becomes the baseline and that
call counts as 0.

### Hook-emitted (`engine/hooks/emit-event.mjs`)

The hook is registered as both `PreToolUse` and `PostToolUse` (no
matcher) in the per-session settings the driver writes via
`writeSessionSettings`/`--settings`. It always exits 0 and writes nothing
to stdout - it observes, it never blocks or alters a tool call. It reads
the hook JSON from stdin (`hook_event_name`, `tool_name`, `tool_input`,
`tool_response`, `session_id`, `cwd`) and the `FACTORY_*` env vars below,
and appends one line to both the current stream and the per-run ledger
for each event below, gated by `FACTORY_EMIT`.

- session.tool       { tool, phase: 'pre'|'post', args, ok, subagentType?, description?, skill? }
  - `args` is a summary of `tool_input`, truncated to 200 chars.
  - `ok` is only present on the `post` copy.
  - `subagentType` and `description` (120 chars) are present on `Agent`
    calls, `skill` on `Skill` calls; both are read from the raw input, not
    the clipped `args`.
  - emitted when `tool_calls` is in `FACTORY_EMIT`.
- session.file_read  { path }
  - Read, Glob or Grep, on `PreToolUse`.
- session.file_write { path }
  - Write, Edit, MultiEdit or NotebookEdit, on `PostToolUse`.
  - file_read/file_write emitted when `file_io` is in `FACTORY_EMIT`.
- git.commit         { repo, repoPath, message, sha?, ok }
  - `PostToolUse` on a Bash call whose command matches `/\bgit\s+commit\b/`.
  - `repo` is the primary or secondary repo id, or `unknown`: the repo the
    command targeted - `git -C <path>`, else a preceding `cd <path>` in the
    same command, else the hook `cwd` - resolved with `git rev-parse
    --show-toplevel` and matched against the repo roots of
    `loop.config.json` (`repos.primary`, `repos.secondary`); `repoPath` is
    that top-level path.
    `message` is parsed from `-m` when possible. `sha` is included only when a 7+ hex string appears right
    after a `[` in `tool_response` (git's own commit summary line).
- git.push_attempt   { repo, repoPath, command }
  - `repo`/`repoPath` resolved as for git.commit (bash-guard denies the push).
  - `PreToolUse` on a Bash call whose command matches `/\bgit\s+push\b/`.
  - git.commit/git.push_attempt emitted when `git` is in `FACTORY_EMIT`.
- verify.started     { task, profile, command }
  - `PreToolUse` on a Bash call one of whose shell segments starts with
    `tsc|eslint|npm run (lint|build|test)|npm test|jest|vitest|nest build`.
    The command is split on `&&`, `||`, `;`, `|` and newlines after heredoc
    bodies and quoted strings are dropped; each segment loses its leading
    `cd <path>`, env assignments and `npx|bunx|time` wrappers, and
    `pnpm|yarn|bun (run) lint|build|test` reads as `npm run ...`. A commit
    message that mentions `eslint` is therefore not a verify.
  - `profile` is the name of whichever alternative matched. The lint gate
    `patternflow lint-new <repoRoot>` maps to `eslint`.
  - not emitted for a command bash-guard denies; that one is a
    `policy.denied` (a denied command never runs, so it would have no
    `verify.completed`).
- verify.completed   { task, profile, status: 'pass'|'fail', summary }
  - `PostToolUse` counterpart of `verify.started`. `summary` is truncated
    to 300 chars. `lint-new: FAIL` or `lint-new: ERROR` in the output is a
    `fail`.
- policy.denied      { task, tool: 'Bash', profile, command, reason }
  - `PreToolUse` on a Bash command that `engine/hooks/bash-guard.mjs` denies
    (same rules, `engine/lib/bash-policy.mjs`): `npm run lint`, `eslint --fix`,
    `git push`, `--no-verify`, or `git commit` / `cherry-pick` / `revert`
    while the target repo is on the base branch or `master` (a commit that
    concludes an in-progress merge stays allowed). `profile` is the verify
    profile the command would have had, or null.

`FACTORY_EMIT` is a comma list built by the driver from
the factory config's `events.emit_tool_calls` / `emit_file_io` /
`emit_git` (`tool_calls`, `file_io`, `git` - only the enabled ones are
listed). `task` and `profile` on the verify kinds, and `task` alone on
the others where shown, come from `FACTORY_TASK`.

### `FACTORY_*` environment variables

Set by the driver in `runClaude`'s spawn env for every session, so both
the hook and the session's own tool calls see them:

| var | value |
|---|---|
| `FACTORY_RUN_ID` | the driver's `runId` |
| `FACTORY_SESSION_ID` | the session id the driver already computes (`sid`) |
| `FACTORY_PARENT_ID` | the spawning session's id, or `runId` for a top-level session |
| `FACTORY_EVENTS_CURRENT` | absolute path to the live stream file |
| `FACTORY_EVENTS_LEDGER` | absolute path to this run's per-run ledger file |
| `FACTORY_EMIT` | comma list among `tool_calls,file_io,git` |
| `FACTORY_TASK` | the task id this session is working, or absent for the Sr. PE session |
| `FACTORY_LANE` | `mechanical` \| `pattern` \| `novel`, or absent for the Sr. PE session |
| `FACTORY_TASK_BRANCH` | the task branch the driver checked out (bash-guard names it in its deny message), or empty |

## Reserved (not emitted yet)

These kinds are part of the event model but nothing in the current
driver or hook contract emits them. They stay in this document as a
forward declaration; consumers must handle their absence gracefully rather
than treat it as a gap.

- context.built

## Parent linkage

Sessions spawned by a session MUST inherit `runId` and set
`parentId = <spawning sessionId>`. The driver passes these via env:
`FACTORY_RUN_ID`, `FACTORY_PARENT_ID` (see table above). Any event with a
`parentId` that has no matching `session.start` is an orphan; consumers
flag it as such.
