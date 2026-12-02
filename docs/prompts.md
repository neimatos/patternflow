# Prompts and agent instructions

**English** | [Português (Brasil)](pt-BR/prompts.md)

What the driver says to each session, how the Sr. PE, the pipeline session
and the agents hand work to each other, and the writing rules behind that
text. Read it before you change a prompt or an agent, or write your own.

The prompts and agent definitions are written in English, for the reasons in
[languages.md](languages.md).

## Who talks to whom

Knowledge flows one way. Only the Sr. PE reads the product vision and the
decision policy; everyone after it reads the plan and the task's files.

1. **Driver to Sr. PE.** The driver starts the Sr. PE once (`srpe-bootstrap`)
   and resumes the same session for every plan (`srpe-plan`) and every
   escalation (`srpe-gate`). The Sr. PE never writes code.
2. **Sr. PE to driver.** The Sr. PE writes the plan file
   (`docs/20-tasks/plans/<task>.md`) and replies with a `LOOP-PLAN` block: the
   task, its subtasks, the lane, the files the task may read.
3. **Driver to task session.** The driver starts one fresh session per task
   or subtask with the prompt for its lane: `task-start` (novel: run the
   pipeline skill), `pattern-task` or `mechanical-task`. When the plan has no
   usable lane, the fallback router (`router`) picks one first.
4. **Task session to agents.** In the novel lane the session runs the
   pipeline skill and is the orchestrator: it dispatches `task-orchestrator`,
   `feature-spec`, the builders, `e2e-verifier`, `diff-reviewer` and
   `docs-scribe`, one phase each. Every dispatch starts with the same brief
   block (below), then the task text.
5. **Back up.** An agent returns only its result. A question nobody
   anticipated becomes an escalation block in the active file, never a
   question in the chat; the session stops with `NEEDS_DECISION`, and the
   driver hands it to the Sr. PE (`srpe-gate`). The session ends with a
   `LOOP-RESULT` block, which the driver parses.

The roles and both blocks are specified in
[`UNATTENDED-L3.md`](../template/docs/50-standards/UNATTENDED-L3.md); the
lane fields in [`LANES.md`](../template/docs/50-standards/LANES.md).

## The prompts

The templates are in [`engine/prompts/`](../engine/prompts).

| Prompt | Sent to | When |
|---|---|---|
| `_conventions` | every session (see below) | in front of each prompt |
| `srpe-bootstrap` | Sr. PE | once, when its session starts: what to read, its rules, reply `READY` |
| `srpe-plan` | Sr. PE | for each unit of work: pick the task, split it, decide the lane and the CI tier ([ci.md](ci.md)), write the plan |
| `srpe-gate` | Sr. PE | a task escalated a decision |
| `srpe-resume-limit` | Sr. PE | after an account usage limit |
| `router` | the fallback router | the plan carries no usable lane |
| `task-start` | task session, novel lane | start a task or subtask through its pipeline skill |
| `pattern-task` | task session, pattern lane | copy an existing exemplar |
| `mechanical-task` | task session, mechanical lane | apply the TODO item literally, no design |
| `adhoc-task` | task session | one change asked for directly (`--direct-change-adhoc`), no plan, no Sr. PE |
| `task-resume-limit` | task session | after a usage limit or a session cap |
| `task-resume-failed` | task session | after a failed session |
| `task-resume-decided` | task session | the Sr. PE answered its escalation |
| `task-resume-parked` | task session | the decision was parked for the owner: close as blocked |
| `task-close` | task session | the task stopped before its close ran |
| `task-lane-fallback` | task session (fragment) | appended when a pattern or mechanical attempt stopped and the task goes to another lane |
| `provider-note` | task session (fragment) | appended when the coding CLI has no subagents: follow the agent files yourself |
| `smoke` | a test session | `patternflow run --smoke` |

## What every prompt shares

`_conventions.md` is placed in front of every prompt, so each session gets
the same run rules without each prompt repeating them:

- **Lean output.** No preamble, no restating the request, no summary of what
  was read, no praise, no narration of tool calls. Artifacts go to files; the
  reply carries only what the driver parses.
- **Silent mode.** No narration; report only what is needed, short, nothing
  said twice.
- **The kit is read-only** during a run, and its procedures are followed.
- **No push.** Merges stay local; the owner pushes.
- **Task branches** only; never commit on the base branch.
- **Absolute paths** in everything written for another session or agent:
  briefs, plans, specs, active files, Context Packs.
- **Signed commits** when signing is on ([signing.md](signing.md)): git is
  already set to the project's `task` policy; the message ends with its lines.
- **The subagent brief.** Every agent dispatch starts with this block:
  ```
  Workspace: primary <root>, secondary <secondary>, kit <kit>.
  Start with `cd <root>`; never search outside these repos.
  Task files: plan <path>, active <path>, spec <path or "none">, manifest <path> (e2e-verifier only).
  ```
  Only the files the agent's phase needs.
- **The lint gate** and **the verification scope**: scoped checks once, one
  e2e sample per task, never the full suite.

Exceptions: the `router` prompt is sent without it (it only classifies), and
the two fragments are appended to a prompt that already has it.

## Agent definitions

Agents are not sent a driver prompt and do not receive `_conventions.md`.
Each one reads its own definition, in `.claude/agents/`, plus the brief. That
is why the agent files repeat the silent and concise rules: the repetition is
on purpose, not a duplicate to remove.

Every agent is built from
[`template/agents/_TEMPLATE.md`](../template/agents/_TEMPLATE.md):

| Section | What it holds |
|---|---|
| `Workspace` | every path in the agent and the brief is absolute (the runtime copy is written for the machine); a missing file is reported, never searched for |
| `ROLE` | one sentence: the agent's single decision domain |
| `CONTRACT` | job, blocks it may use, the exact files it reads, the paths it may write, security, what it must never do, what it returns. "none" is a decision, not a gap |
| `NEVER` | negative constraints, including what to hand back to the orchestrator |
| `ALWAYS` | positive rules that can be checked |
| `EXECUTION` | work silently between the context and the result; speak once, at the output or when a decision is needed |
| `OUTPUT` | the result and nothing else; a table or list over a paragraph |
| `CHECKLIST` | self-check before replying |

## The writing rules

| Rule | Where | Why |
|---|---|---|
| Lean output, silent mode | `_conventions`, every agent's `EXECUTION` and `OUTPUT` | Narration costs tokens on every turn and nobody reads it; the driver parses only the blocks |
| Closed context | the brief, `CONTRACT`, the read allow-list hook | An agent reads the files it is given and nothing else; when one is missing it stops with `NEEDS_CONTEXT` and the path instead of searching or guessing |
| One decision-maker | `task-start`, `srpe-gate`, `DECISION-POLICY.md` | Sessions never ask; an unanticipated decision is an escalation to the Sr. PE, or parked for the owner |
| Negative constraints | `NEVER` in each agent | What must not happen changes the result more than what should |
| One job per agent | `ROLE`, `CONTRACT` | A narrow domain keeps the context small and the output checkable |
| Machine-readable replies | `LOOP-PLAN`, `LOOP-RESULT`, `READY` | The driver parses the reply; free text around it is waste |
| Copy what exists | `pattern-task`, the registry, the template's `ALWAYS` | Replicating a pattern already in the code is cheaper and safer than designing |
| English, short, each rule once | all of it | [languages.md](languages.md); [CONTRIBUTING.md](../CONTRIBUTING.md) |

## Changing a prompt in a project

- **Replace a template.** Put a file of the same name in
  `.patternflow-ai-factory/loop/prompts/`, for example
  `loop/prompts/task-start.md`. The project's file wins. Replacing
  `_conventions.md` changes what every session gets.
- **By configuration.** `lanes.pattern.prompt` and `router.prompt` in the
  factory config take a path to a prompt file for the pattern lane and the
  fallback router.
- **Placeholders.** The driver fills `{{name}}` placeholders. Always available:
  `{{kit}}` (the `.patternflow-ai-factory` folder), `{{root}}` (primary repo),
  `{{secondary}}` (secondary repo, or empty), `{{base}}` (base branch),
  `{{cli}}` (the `patternflow` command), `{{project}}`. Each prompt also gets
  its own, such as `{{task}}`, `{{subtask}}` or `{{escalation}}`; see the
  engine's template of the same name. A placeholder the driver does not fill
  stays in the text as written.
- **Upgrades.** A replaced prompt no longer gets the engine's changes to it.
  After upgrading the kit, compare it with the new one in `engine/prompts/`.
- **Agents.** Edit `.patternflow-ai-factory/agents/` and run
  `patternflow sync-agents`; create one with `patternflow new-agent <name>`.

To improve the kit's own prompts, see
[CONTRIBUTING.md](../CONTRIBUTING.md): text for agents is product, keep it
short and state each rule once.
