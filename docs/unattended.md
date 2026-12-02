# Unattended runs

**English** | [Português (Brasil)](pt-BR/unattended.md)

How far the loop can run without you, how it earns more autonomy, and what real
runs have shown.

## What runs without you, by lane

| Lane | Runs unattended | Why |
|---|---|---|
| `mechanical` | Always | No decisions: renames, moves, boilerplate, with an automatic verify |
| `pattern` | Always | The session copies an exemplar from the registry and applies a delta; no exploration |
| `novel` | Only with the decision module on, after calibration (below) | Part of the task has no analogue in the code: the most likely to go wrong and the most expensive |

Milestones and decisions nobody anticipated also stop the loop: see the
README's "Gates" section.

## Earning unattended `novel` work

The Sr. PE (the planning session) proposes a lane for every task. Jev, the
decision model of [TypeSafe](https://typesafe.ai) behind the optional
lane-router module, re-reads the same evidence on its own, without seeing the
Sr. PE's conclusion: the TODO entry, the plan, the parts and units, the delta,
the standards, the registry, and how often tasks of the same shape fell back
from `pattern` before. You teach both, one gate at a time.

The module is off by default: `patternflow init` explains it and asks, and
`patternflow decisions on` turns it on later. **Without it, every `novel`
proposal waits for you, whatever the gate setting below**: the loop does not
run `novel` work on the Sr. PE's reading alone. Steps 1, 2 and 4 work without
the module, so the cases you label before turning it on still count.

Two words used below: the lane gate is **open** while it holds `novel` tasks
for you, and **closed** once you let them through.

1. **Every `novel` proposal waits at the lane gate** (`humanGate: true`, the
   default). The report shows the Sr. PE's evidence: proposal, rationale,
   units, registry lookup, checks.
2. **You agree or contradict it, with a reason.** Your answer is final for the
   task, and it becomes a labelled case.
3. **Jev is calibrated on your answer.** The questions, weights and
   thresholds you add with it (`parameters`, `weights`, `thresholds`) change
   what Jev asks and how its answers are combined, and every labelled case is
   replayed to measure how often Jev and the Sr. PE agree with you.
4. **The Sr. PE learns too.** Its next plans carry your last resolved gates
   (`laneFeedbackCases`, default 10): its proposal, your lane, your reasoning.
5. **Jev's reading is shown from case 10** (`shadowAfterCases`). Before that it
   is recorded but hidden, so your first answers are your own and not anchored
   by the model. From then on each report shows both readings side by side,
   with how often each agreed with you.
6. **After 100 labelled cases** (`minCasesToClose`, default 100), with the
   module on, you may close the gate: `humanGate: false`, or
   `--lane-gate closed` for one run. Below the minimum the driver keeps it
   open whatever you set, and the journal says so:
   `lane gate open (config asked closed, kept open until 100 labelled cases, now 12)`.

### How many cases

| Cases | What changes |
|---|---|
| 1 to 9 | Every `novel` task waits for you. Jev's reading is recorded in each case but not shown, so your first answers are your own |
| 10 (`shadowAfterCases`) | Jev's reading appears in each gate report beside the Sr. PE's, with how often each agreed with you. It still decides nothing |
| 100 (`minCasesToClose`) | You may close the gate. The default is sized for safety: by then Jev and the Sr. PE have been checked against a hundred of your decisions |

A project can lower the minimum, for example to 25 for a benchmark whose
projects already have well-defined patterns; the gate then closes on less
evidence, and the benchmark reports it. `patternflow benchmark` shows how
often Jev and the Sr. PE matched your lane in each band of 25 answers (1 to
25, 26 to 50, 51 to 75, 76 to 100), which is the evidence for choosing when
to close the gate in your project.

With the gate closed, Jev confirms the Sr. PE's lane or overrides it, strictly
(a `novel` task becomes `pattern` only when every unit resolves to a registry
key with high confidence; a `pattern` task becomes `novel` only on a veto). When
Jev is unsure, the task still waits for you, unless you also set
`allowUnattendedNovel: true`; then it runs `novel` unattended and the journal
marks it `escalate`.

| Setting (`loop.config.json`, `decisions.laneRouter`) | Meaning | Default |
|---|---|---|
| `enabled` | Turns the module on (needs `TYPESAFE_API_KEY` and the optional `@typesafe-ai/sdk`). `patternflow decisions on` or `off` sets it | `false` in the config `init` writes; a config without the key counts as on |
| `humanGate` | `true`: every `novel` proposal waits for you | `true` |
| `minCasesToClose` | Labelled cases before the gate may close; `0` removes the minimum | `100` |
| `shadowAfterCases` | Cases before Jev's reading is shown at the gate | `10` |
| `laneFeedbackCases` | Resolved gates the Sr. PE sees in each plan | `10` |
| `allowUnattendedNovel` | With the gate closed, run `novel` when Jev is unsure instead of waiting | `false` |

Check the key and the service before a long run: `npm run smoke:live`, or the
manual **Live smoke test** workflow in CI. The protocol in detail:
[LANES.md](../template/docs/50-standards/LANES.md).

## Milestones: many tasks, one approval

A milestone groups the tasks of one surface of the product. When its spec is
written before its tasks, the loop can run the whole milestone without you:

1. **Write the milestone's spec first**: in
   `.patternflow-ai-factory/docs/00-product/DECISION-POLICY.md` section 3, the milestone and
   the observable condition that completes its surface; what the surface must
   do, in the product docs; then its tasks in `TODO.md`.
2. **List the milestones in order** in `loop.config.json`:
   `"milestones": ["tenant-panel", "marketplace"]`.
3. **Run the loop.** The Sr. PE plans only tasks of the current milestone. When
   none is left it writes `.patternflow-ai-factory/loop/journal/MILESTONE-<name>.md` (tasks
   closed with their commits, parked items, what the next milestone needs) and
   the loop stops.
4. **Approve** with `patternflow run --approve <name>`, or a line
   `Status: approved` in that file, and the next milestone starts.

A milestone that needs its own branch until it closes runs with
`--target-base-branch <base>-<name>`: its tasks start from, merge into and
publish to that branch, while the base branch keeps only the records.

## What real runs show

PatternFlow was built on the author's production projects. The numbers below
come from the run journals and event ledgers of one of them, made with the
kit as it was before this standalone release; task names are left out.

| Measure | Value |
|---|---|
| Runs with an event ledger (Sep 23 to Nov 9, 2026) | 190 |
| Tasks closed in those runs | 119 |
| Lane gates answered | 103 |
| Longest continuous unattended run | About 15 hours, 4 tasks planned by the Sr. PE, 6 units closed, no gate and no owner step |
| Most units closed in one unattended run | 19 subtasks of one task in 3.3 hours, no failed session |

The cost of the earliest runs is not shown: that driver counted a resumed
session's running total again on each resume, which the current one does not.
Any project can produce its own numbers: `patternflow benchmark` reads every
run's event ledger (the working tree and the records branch, so runs made in a
cloud session count once fetched) and prints a Markdown section ready to
publish: tasks closed per lane with their cost and minutes, sessions, tokens,
lane gates and escalated decisions, verify results, and the longest run with
no stop for the owner. Task names are left out. `--since <date>` limits it,
`--json` gives the raw numbers. The Runs and Timing views of the dashboard show
the same per run.

## Before you leave it alone

- Run it in a disposable environment ([security.md](security.md)).
- Set the caps: `caps.taskBudgetUsd`, `caps.runBudgetUsd`, `caps.taskTimeoutMinutes`.
- Let the gate collect its cases with you present; most of the value is in
  your reasons.
- Read the journal of the first unattended runs; a parked task says why.
