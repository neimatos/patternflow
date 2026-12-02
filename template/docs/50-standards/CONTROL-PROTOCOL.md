# Control Protocol

The driver polls .patternflow-ai-factory/state/control/ every poll_ms. Each file is
one command. The driver processes, applies, writes a control.applied
event and deletes the file.

Filename: <unix-ms>-<cmd>-<uid>.json. The uid suffix keeps two commands
issued in the same millisecond distinct. Ordering is by name, so by time.

## Commands

| cmd         | args                       | effect                                    |
|-------------|----------------------------|-------------------------------------------|
| pause       | { reason? }                | finish current session, stop before next  |
| resume      | {}                         | continue                                  |
| kill        | { session_id? }            | SIGTERM process tree of the running session |
| skip        | { task }                   | mark SKIPPED, continue with next          |
| retry       | { task, attempt? }         | re-queue a failed/parked task             |
| set_cap     | { scope, key, value }      | override a budget at runtime              |
| approve     | { milestone }              | resume after milestone stop               |
| start_task  | { task }                   | run this task next                        |

## Guarantees

- Idempotent: replaying the same file is a no-op if already applied.
- Atomic: write to <name>.tmp then rename.
- Auditable: every command emits control.received and one of
  control.applied / control.rejected.

## Producer contract (client)

A client (the CLI or an event viewer) writes commands to the same directory. It never mutates driver
state directly. It never writes a command whose schema doesn't match this
document.

## Consumer contract (driver)

The driver drains the directory at the top of each loop iteration, before
picking the next task. A pause observed mid-session completes the current
session, then stops.

While the run waits at a lane gate (LANES.md, "Lane gate and lane-router")
the driver keeps draining the directory on every poll: `pause` holds the
wait (an answer that arrives is consumed after `resume`), `skip { task }`
for the gated task drops it and its gate files, and `kill` with no session
running ends the run with the gate still pending.
