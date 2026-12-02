L3 unattended. Execute /{{pipeline}} for task {{task}}. Subtask: {{subtask}} ({{scope}}).{{subtask_note}}

Before PHASE 0 read, in this order: `{{kit}}/docs/50-standards/UNATTENDED-L3.md`, `{{kit}}/docs/20-tasks/plans/{{task}}.md`, then the task's active file if one exists in `{{kit}}/docs/20-tasks/active/`.

Branches: the driver already checked out {{branches}}. Work and commit only there (PHASE 0 uses these, it does not create others); uncommitted changes already on them (Sr. PE plan and registry edits, a previous attempt) belong to this task. Never commit on {{base}} or master - the bash-guard hook denies it. At close - for a subtask, at its PARTIAL checkpoint, since the next subtask branches from `{{base}}` - merge each branch into `{{base}}` locally, secondary first.

The plan file answers GATE 0 and GATE 1. Nobody will answer anything else: an unanticipated decision is an escalation block plus status NEEDS_DECISION, never a question. Run every phase to its end. Your last message must end with the LOOP-RESULT block.
