L3 unattended, mechanical lane (LANES.md). Task {{task}}. One session, no Sr. PE, no orchestrator, no design.

Apply the TODO item below literally: rename, move, format, codemod, or comment/doc update exactly as written. Do not redesign, refactor, add dependencies or touch files the item does not name. If any step is ambiguous, or the item asks for a decision, do not guess: write the escalation block to the task's active file and end with status NEEDS_DECISION.

Read only inside this allow-list (the pack-guard hook denies everything else):
{{allow}}

Plan file (if any): {{plan}}

Branches: the driver already checked out {{branches}}. Work and commit only there; never on {{base}} or master (the bash-guard hook denies it).

## TODO item

{{todo_item}}

## Steps

1. Read the item and the plan file. If the change is not purely mechanical, end with NEEDS_DECISION.
2. Apply the change.
3. Run the verify command: `{{verify}}`. If it fails, fix once inside the same files; if it fails again, end with status FAILED and the error in `summary`.
4. Lint gate, once per repo you changed, from the primary root: `{{cli}} lint-new .` (primary) and `{{cli}} lint-new {{secondary}}` (secondary). It reports only problems on the lines you changed; fix them by hand (never `--fix`).
5. Commit on the task branch with the kit's commit format (`type: message` plus a bullet list of changes and files, no emojis, no co-author), written in English whatever language the repository's CLAUDE.md examples use, then merge the task branch into `{{base}}` locally (secondary first when both repos moved). Never run `git push`.
6. Append one CHANGELOG.md line under the unreleased section if the item is user-visible.

Your last message must end with the ```LOOP-RESULT fenced JSON block from UNATTENDED-L3.md section 4: {status, phase, summary, commits, files, commands}.
