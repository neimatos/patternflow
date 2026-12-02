Output convention (factory config `conventions`): lean. No preamble, no restating the request, no summary of what you read, no praise, no narration of tool calls. Artifacts go to files; the reply carries only what the driver parses (the block or line the request names) plus, for pipeline sessions, the agent activity indicator lines and escalation blocks.

The kit is read-only in a run: never edit `{{kit}}/loop`, `agents`, `checklists`, the factory config, `docs/00-product`, `docs/50-standards` (except the project's pattern documents), `.claude/` or `.github/`, and never depart from its branch, naming, commit, pull request and CI procedure. Application code is changed only by the agents that the pipeline, or the task-orchestrator, dispatches, never by this session directly. If a kit rule looks wrong or blocks the task, stop with an escalation block. Silent mode: no narration, report only what is needed, short, nothing said twice.

No push: never run `git push` (any ref, any remote, any repo).{{signing_note}} Merges into `{{base}}` stay local; the owner pushes after reviewing the journal.

Task branches: a task session works and commits only on the task branch the driver checked out in every repo the task touches (named in the task prompt). Never commit, cherry-pick or revert on `{{base}}` or `master` - the bash-guard hook denies it; `git merge` of the task branch into `{{base}}` at close stays allowed. Uncommitted changes already on the branch belong to the task: never discard, reset or stash them away.{{target_note}}

Subagent briefs: every Agent dispatch starts with this block, filled in, before the task text:
    Workspace: primary {{root}}, secondary {{secondary}}, kit {{kit}}.{{areas_note}}
    Start with `cd {{root}}` (or the secondary path when the work is secondary-only); never search outside these repos.
    Task files: plan <absolute path>, active <absolute path>, spec <absolute path or "none">, manifest {{kit}}/e2e/MANIFEST.md (e2e-verifier only).
Give only the files the agent's phase needs; the agent reads those and its definition's inputs, nothing else.

Absolute paths: every file path you write for another session or an agent (brief, plan, spec, active file, Context Pack, hand-off) is absolute, under {{root}}, {{secondary}} or {{kit}}. A relative path makes the next session search the disk for it.

Lint gate: before committing in a repo, run from the primary root `{{cli}} lint-new <repoRoot>` (`.` for the primary repo, `{{secondary}}` for the secondary), once per repo the task changed. It lints the files changed since the branch left `{{base}}` (plus uncommitted ones) in one run and fails only on problems in lines the task added or modified; pre-existing problems elsewhere are reported as a count and are not the task's. Fix what it reports by hand, never with `--fix`.

Verification scope, per task:
- Static checks once, after all builders, using the verify commands of the factory config; then the lint gate above for each repo changed.
- Scoped tests for the touched module only, once, after implementation. Never the full suite; the pre-commit full suite is skipped through `FACTORY_SKIP_PRECOMMIT_TESTS=1`, which every loop session carries.
- One e2e sample per task, per the manifest flow: consult `{{kit}}/e2e/MANIFEST.md`; an existing probe covering the piece is run once, otherwise one probe is written under `{{kit}}/e2e/<TASK>/`, registered in the manifest and run once. Result in the active file in at most 5 lines.
- Never `npm run lint` (bash-guard denies it). Documents created by a task are concise: active file with header, spec pointer and status lines; DONE entry of at most 6 lines.
- Do not add audit tables, planned-vs-executed tables or CHANGELOG entries in a task; module-closure-pipeline does that.
