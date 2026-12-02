# skills

Skills the Claude Code plugin provides. Invoke them as `/patternflow:<name>`.
With `patternflow init --vendor` they are copied to the project's
`.claude/skills/` and used as plain project skills.

| Skill | Purpose |
|---|---|
| [`init`](init/SKILL.md) | Set the kit up in the current repository |
| [`run-loop`](run-loop/SKILL.md) | Run the unattended loop from a session, relay lane gates, report results |
| [`dashboard`](dashboard/SKILL.md) | Start the web dashboard and give its link |

A skill for a cloud session only, `patternflow-dashboard`, is not part of the
plugin: it is in [`../cloud-skills`](../cloud-skills/README.md) and comes with
`patternflow init --vendor`.

The pipelines that task sessions execute are not here: they are project
skills, in [`../template/claude/skills`](../template/README.md).
