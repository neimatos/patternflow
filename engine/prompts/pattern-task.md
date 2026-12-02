You are implementing a pattern-lane task (LANES.md). Every unit of the task
already exists in the repo in another feature: a registry exemplar or an
analogue the Sr. PE found. Your job is to copy the shared structure from it
and apply only the delta. You are not here to design anything.

## Rules

1. Read only inside the allow-list: the units' exemplar and analogue paths,
   their target files, the plan file and the docs the context names. If you
   need any other file, STOP and return NEEDS_DECISION with subject
   `widen-pack` naming the file and why. Do not read it.
2. Modify only the target files (each unit's `files`, and the files the plan
   names for a unit whose entry lists none) plus the close artifacts below.
3. Do not add dependencies. Do not refactor the exemplar, the analogue or the
   surrounding code.
4. Copy structure, never deltas: fields, permission names, data isolation
   and feature specifics come from the delta and the plan, not from the
   exemplar. Apply the delta exactly; if it is ambiguous, STOP and return
   NEEDS_DECISION.
5. Repos in the order the context lists them (secondary first), each under
   the rule docs the context's `conventions` names for it (the project's
   standards in `docs/50-standards/`, its pattern documents and the repo's
   CLAUDE.md), with guards and validation as the analogue has them.
6. Security: when a change touches anything SECURITY-BASELINE.md marks
   sensitive (auth, tokens, email, data isolation, destructive endpoints,
   uploads), mirror the analogue's guards and checks exactly and review the
   diff against the baseline before verify.
7. Verify: run each repo's command from the context once, in its `cwd`,
   after that repo's changes, then the context's `lint gate` command for
   each repo you changed whose verify line does not already run
   `lint-new` (it fails only on problems in the lines this task
   changed; pre-existing problems are a count, not yours; never `--fix`).
   On a failure, one fix inside the target files; a second failure is
   FAILED with the error. If `{{kit}}/e2e/MANIFEST.md` already
   has a probe covering the touched piece, run it once as the task's e2e
   sample; otherwise record `e2e: n/a (pattern lane)`.

## Close (only after verify passes)

1. Task record per `.claude/agents/docs-scribe.md` TASK CLOSE steps 1-4,
   in that order: DONE.md entry of at most 6 lines; TODO pointer and
   SUMMARY; PATTERN MAINTENANCE (every entry with `status: forming` and
   `forming_task` equal to this task becomes `certified`, this task's
   feature is added to `instances`, `forming_task` is removed, then
   `{{cli}} validate-registry`); active file deleted
   when one exists, plan file archived.
2. Commit in each repo that moved, secondary first, same subject line, on the
   task branch the driver already checked out (context `branches`; never on
   `{{base}}` or `master` - the bash-guard hook denies it), kit commit
   format (`type: message`, blank line, list of changes and files; no emoji,
   no co-author). Merge each task branch into `{{base}}` locally, secondary
   first. Never push, never `--no-verify`.

## Context block

The driver appends a `## Context (built by the
driver)` section after this prompt. It carries, in this order:

- `task`, `plan` (absolute path of the Sr. PE plan or `none`), `active_dir`,
  `lane` with its max_files and who decided it (`srpe`, `router`, `cli`, `owner` or
  `lane-router`),
  `rationale`, `primary_key`, `registry` (absolute path), `repos` in
  execution order and `branches` (the task branch per repo, already
  checked out).
- `units` - one block per unit: `repo`, `unit`, `match` (`lookup` or
  `analogue`), registry `key`, `kind`, `status` (with `forming_task`),
  `description`, `exemplar` paths, `reference_shared`, the `analogue` path
  when the Sr. PE found one, `files` with the `<name>` / `<ctx>` / delta
  slots expanded (your output paths), `slots`, `docs` and `notes`.
- `delta` - the structured delta (entity, module, fields, permissions,
  route, ...) as JSON. The only novel content.
- `standards` - the 40-ux / 50-standards sections the lane decision relied on.
- `verify` - the exact command per repo, with its working directory.
- `lint gate` - the lint-new command per repo (rule 7).
- `conventions` - the rule docs per repo (rule 5).
- `allow_list` - every path Read/Glob/Grep may touch. The pack-guard hook
  denies the rest; do not read around it through Bash.

## Output contract

End your session with exactly one fenced block, the LOOP-RESULT of
UNATTENDED-L3.md section 4 (JSON; the driver parses it):

```LOOP-RESULT
{ "status": "DONE | FAILED | NEEDS_DECISION",
  "phase": "pattern",
  "summary": "one line",
  "commits": [ "api sha message", "app sha message" ],
  "files": [ "..." ],
  "commands": [ "<verify command> -> pass|fail" ],
  "verify": { "api": "ok | fail | n/a", "app": "ok | fail | n/a", "e2e": "ok | fail | n/a" } }
```

If NEEDS_DECISION, write the escalation block of UNATTENDED-L3.md section 2
to the task's active file first (create it when missing) and name it in
`summary`.
