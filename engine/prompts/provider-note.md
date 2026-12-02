Note on agents: this session runs in a tool without sub-agents. Wherever these instructions
say to hand work to an agent (for example `task-orchestrator`, `feature-spec`, `diff-reviewer`
or a builder agent), read that agent's file in `.patternflow-ai-factory/agents/<name>.md` and do its job
yourself, in order, following its contract: the same context, the same writes, the same
output. Do not change files of the kit (`.patternflow-ai-factory/` outside the task records, `.claude/`,
`.github/`); the driver puts them back after the session and reports it. Never run `git push`.
