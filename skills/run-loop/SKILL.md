---
name: run-loop
description: Runs the PatternFlow unattended loop from a Claude Code session (local or cloud) - preflight, the background run, lane gates answered by the owner in chat, reporting and resume. Use when the owner asks to run, start, resume or continue the loop, or when a loop run stops with LANE GATE PENDING.
---

# Run the loop from a Claude Code session

Commands run from the primary repo root. `patternflow` is the kit CLI; when it
is not on PATH, use `node "${CLAUDE_PLUGIN_ROOT}/bin/patternflow.mjs"` in its
place everywhere below.

## Response style - terse by default

Applies to every message to the owner in a loop session.

General
- Lead with the result. No preamble ("Now doing X..."), no recap at the end.
- Don't restate plans or next steps already stated earlier in the session.
- Explain reasoning only when a decision is new or reversed.
- Reference tasks by ID only; add a description only if the owner asks.
- No unsolicited offers, suggestions or side issues. Flag one in one line at
  most, and only if it blocks work or is urgent.
- Report only failed checks; skip the ones that passed.

Hook re-prompts / idle checks
- Nothing changed since the last report: one line, e.g.
  "Loop WIP uncommitted; still running."
- Never repeat the no-commit justification.

Launch / restart / recovery
- Max 3 lines: what happened, current state, current task/subtask.

Status reports (when asked)
- Counts (closed/open), running task, cost, urgent items, decisions needed.
- Full item lists only on request ("details").

Lane gates: only the sections in section 3.

## The kit is read-only while the loop runs

This session never edits the kit (`.patternflow-ai-factory/agents`, `checklists`,
`context-packs`, the factory config, `loop/loop.config.json`, `docs/00-product`,
`docs/50-standards` except the pattern documents, `.claude/`, `.github/`) and
never departs from it: branch names and bases, commit format and merges are
exactly as the kit writes them. A rule that looks wrong, conflicts with
another or blocks the run: one message to the owner, then wait. No hook holds
this session; the rule does.

It never changes code either, however small: the agent that the
`task-orchestrator` assigns does. A small change that is not worth a TODO
entry goes through section 7.

## Silent mode

- While the loop runs, send nothing. Speak only for: a lane gate, a finished
  task, a milestone stop, a stop or error that needs the owner, or an answer
  to the owner's own message.
- No per-subtask progress, no monitor-expiry notes, no journal replays.
- Stop-hook re-prompts during a run get one line at most ("Loop WIP
  uncommitted; still running."). Loop WIP stays uncommitted (the driver
  commits it) and loop commits are never amended or rebased.
- Send a PushNotification, when available, at every lane gate, finished
  task, milestone stop and stop that needs the owner.

Owner decisions
- Never answer a lane gate or approve a milestone for the owner.
- "Stop after this task" means run with `--once`.
- New owner tasks: describe them first, register them in TODO.md only after
  the owner confirms.

## 1. Preflight

Run `patternflow doctor` once per session and before every rerun after a
stop. A failing check: report it in one line and wait; never fix the kit to
make it pass. A milestone is approved with `patternflow run --approve
<milestone>` only when the owner asks.

## 2. Run

Start `patternflow run` with the flags the owner gave (`--once`,
`--task T-ID`, `--target-base-branch <base>-<name>`, ...) plus
`--lane-gate-exit` (no terminal to type into: a lane gate stops the run and
the owner answers in chat), detached, so the session's background time limit
cannot kill it:
`setsid nohup patternflow run <flags> --lane-gate-exit > <scratchpad>/loop-run.log 2>&1 < /dev/null & echo $! > <scratchpad>/loop-run.pid`.
Watch it with a Monitor that waits for that PID to exit (re-armed on expiry)
and one that tails `.patternflow-ai-factory/loop/journal/` for `LANE GATE`, `MILESTONE`
and `run finished` lines. Then read the end of the log.

## 3. Lane gate

If the output contains `LANE GATE PENDING <T-ID>`, the run stopped because
the Sr. PE proposed a lane the owner must approve.

1. Show the owner a reduced gate report with only these sections, taken
   from the printed report (between `----- gate report -----` and
   `----- end of gate report -----`):
   - `Lane gate:` task ID and the Sr. PE's lane
   - `Sr. PE proposal:` the proposal section
   - `Sr. PE lane analysis:` the lane analysis section
   - `How to answer:` `Confirmed`, or considerations naming a lane
   If the output says `previous answer rejected`, show that reason first.
2. Stop and wait for the owner's reply. Never answer the gate yourself.
3. Write the answer:
   - The owner says `Confirmed`:
     `patternflow gate-answer <T-ID> confirmed`
   - Anything else: the owner's text is the reasoning and must name a lane
     (`mechanical`, `pattern` or `novel`); if no lane is named, ask for it.
     Pass the text exactly as the owner wrote it on stdin:
     `patternflow gate-answer <T-ID> <lane> --reasoning - <<'EOF'`
     ... owner's text ...
     `EOF`
4. Rerun `patternflow run` with the same flags. It resolves the gate first,
   then runs the task on that lane.
5. When the owner asks for the task to be split, add `--subtasks
   <file.json>` to the gate answer with the agreed split
   (`[{ "id": "<T-ID>.N", "scope": "..." }]`, written to the scratchpad).

## 4. What to report

At every task end, at every loop exit and at session start:
1. A task finished: one message headed `<T-ID> - DONE` (or `PARKED` /
   `BLOCKED` with the reason in one line), the task branch in each repo it
   touched, and one line for any owner action the result names (env key,
   migration, manual check). The driver never pushes; pushing and pull
   requests are the owner's.
2. With `--target-base-branch`, say the task's code is on `<base>-<name>`.
3. Check that each closed task left TODO.md, has its DONE.md entry, and
   that the SUMMARY backlog count equals the open `### [` entries. Report
   drift in one line; do not fix it.

## 5. Other stops

Any other stop (usage limit, milestone waiting for approval, driver error):
report the last lines of the output and the journal entry to the owner and
wait for instructions.

## 6. Resume

A new or resumed session, or a restarted machine (background processes are
gone): run the preflight, read `.patternflow-ai-factory/docs/20-tasks/active/` and the
end of the newest journal, report the state in at most 3 lines, then rerun
`patternflow run` with the same flags when the owner asks. The driver resumes
from its state; a pending lane gate is resolved first. Never start a second
driver while the recorded PID is still alive.

## 7. Ad hoc change

The owner sends a small change as exactly this block, in chat or in a file:

```
exec --adhoc-task
[text of the change]
end exec;
```

1. Write the block to a scratch file verbatim, never reworded or completed, and
   run it like any run (section 2) with `--direct-change-adhoc <file>`, plus
   `--target-base-branch <base>-<name>` when the owner named a milestone branch.
   A request that is not in this shape: ask for the block, change nothing.
2. The driver hands it to the `task-orchestrator`, which assigns the agent that makes
   the change, and adds the task straight to DONE as `T-ADHOC-<YYYYMMDD>-<n>`. This
   session edits nothing.
3. Report it like any other task (section 4). `PARKED` (not small, no DONE entry, no
   result): report the reason in one line and wait.

## Dashboard

`patternflow serve` starts the web interface. In a cloud session no browser
reaches it: use the `patternflow-dashboard` skill, which publishes the same
dashboard as a snapshot.
