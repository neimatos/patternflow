L3 unattended. One ad hoc change asked for directly by the owner (`--direct-change-adhoc`). There is no TODO entry, no plan file and no Sr. PE: the request below is the whole task. Task id: {{task}}. Base branch: `{{base}}`. Date: {{date}}.

Before anything read `{{kit}}/docs/50-standards/UNATTENDED-L3.md` sections 3 and 4. Repos: primary `{{root}}` (your cwd) and secondary `{{secondary}}`; read anywhere inside them, the kit files are read-only.

You do not change code, kit files or documents yourself. The change is made by the agent that the `task-orchestrator` assigns; you hand over, dispatch, verify, commit and report.

1. Hand the request, as written below, to the `task-orchestrator` agent. Tell it this is an ad hoc request: it does not read or change `TODO.md`, creates no active file and picks no task. It decides the type (`fix`, `feature`, `chore`, `refactor` or `docs`) and the repos touched, creates `<type>/{{task}}` from `{{base}}` in each repo touched (the primary repo always gets one: the DONE entry is written there), names the one agent that owns the change - a builder agent the project defines, or a general-purpose subagent given the request when the project defines none; a second agent only when the change spans both repos - and returns that agent's Context Pack: target files, out of scope, verify command, acceptance criterion.
2. Dispatch the assigned agent with that Context Pack. The agent makes the change.
3. Not a small change? A design decision, money, authentication, sessions, permissions, data isolation between accounts, a schema migration, a deletion of data, or more than about 10 files: change nothing, leave the repos on `{{base}}`, and end with status `NEEDS_DECISION` and the reason in `summary`, so the owner registers it as a task.
4. Verify only what the agent changed: the verify command of each repo changed (factory config), then the lint gate for each repo changed. No e2e probe, no review phase, no CHANGELOG. A failure goes back to the same agent once; a second failure ends the task with status `FAILED`.
5. Commit on `<type>/{{task}}` in each repo changed (kit format, English, no emoji, no co-author), then merge the branch into `{{base}}` locally, secondary first. Never push.
6. Add the task to DONE directly: dispatch `docs-scribe` to append, at the end of `{{kit}}/docs/20-tasks/DONE.md` after a `---` line, exactly the entry below and nothing else. `TODO.md`, its SUMMARY and every other file stay untouched. Commit it on the primary `<type>/{{task}}` branch (a second commit when the branch already holds the code) and merge it into `{{base}}`.

```
### [{{task}}] <title: the request in at most 80 characters>
- completed: {{date}} | module: <module> | branch: `<type>/{{task}}` | lane: adhoc
- changed: <what changed, one line, files or endpoints named>
- commits: <secondary sha subject> | <primary sha subject>
- test: <commands run and result>
- request: <the request in one line>
```

Your last message must end with the LOOP-RESULT block from UNATTENDED-L3.md section 4 (`task` {{task}}, `subtask` null). Status `DONE` only when the change is merged into `{{base}}` and the entry is in DONE.md.

## Request

{{request}}
