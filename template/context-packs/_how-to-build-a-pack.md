# How to build a Context Pack

A Context Pack is the context slice for ONE task. It's the kit's central
cost-reduction mechanism: the agent reads the pack and nothing beyond it.

## Format

```markdown
## Task: <infinitive verb + concrete object>

Agent: <agent-name>
Model: <mechanical | implement | plan | review>

### Goal
Completion of <feature> per checklists/feature-completion.md - this task
covers rows: <N, N, N>.

### Docs
- .patternflow-ai-factory/docs/... (specific section when possible)

### Files in scope
- exact/path/1
- exact/path/2

### Out of scope
- (what the agent must NOT touch, explicitly)

### Verification
<exact command from the factory config (`.patternflow-ai-factory/factory.config.json`)>

### Acceptance criterion
<one objective, observable sentence>
```

## Rules

1. **Files are listed, never described by pattern.** "the form components"
   isn't a scope. A list of paths is.
1b. **The Goal line is mandatory** for tasks in the completion program - it
   is the one shared objective every agent carries. For tasks outside the
   program, one sentence stating the task's objective takes its place.
1c. **The task's own context enters as the active file**
   (`.patternflow-ai-factory/docs/20-tasks/active/{task}.md`), never as `TODO.md`.
2. **If the list exceeds ~15 files, the task is too big.** Split it.
3. **Out of scope is mandatory.** It's what stops the agent from "improving"
   things nobody asked for.
4. **Every task has automatic verification.** With no verify command, the
   task can't run in `mechanical` mode.
5. **One task, one agent.** If it needs two agents, that's two tasks.
6. **History of a completed task enters the pack as a task id, never as a
   file.** Completed tasks live in `.patternflow-ai-factory/docs/20-tasks/DONE.md` and, older ones, in
   `.patternflow-ai-factory/docs/20-tasks/archive/DONE-*.md`. When the agent needs that history, cite it under
   `### Docs` as `DONE entry of T-xxx`; the agent finds it with
   `grep -rn -A6 '^### \[T-xxx\]' .patternflow-ai-factory/docs/20-tasks/DONE.md .patternflow-ai-factory/docs/20-tasks/archive/` and reads only that entry. Never put
   `DONE.md` or an archive file in a pack.

## Example

```markdown
## Task: rename the `formatDate` helper to `formatCalendarDate`

Agent: <builder agent the project defines>
Model: mechanical

### Docs
- .patternflow-ai-factory/docs/50-standards/CODING-STANDARD.md (Naming)

### Files in scope
- src/lib/format-date.ts
- src/features/orders/OrderList.tsx
- src/features/orders/OrderDetail.tsx

### Out of scope
- behaviour of the helper (no logic change)
- any other helper in src/lib

### Verification
<the verify command of the factory config>

### Acceptance criterion
No reference to `formatDate` remains in the files in scope, and the verify
command passes.
```
