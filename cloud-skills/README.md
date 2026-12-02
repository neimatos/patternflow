# cloud-skills

Skills for a provider's cloud session, where the owner's browser cannot reach
a server in the session's machine. They are not part of the plugin:
`patternflow init --vendor`, the setup for cloud sessions, copies the ones of
the project's coding CLI to its skills folder (`.claude/skills/` for Claude
Code).

| Provider | Skill | Purpose |
|---|---|---|
| Claude Code | [`patternflow-dashboard`](claude/patternflow-dashboard/SKILL.md) | Publish the dashboard as a private Artifact: a snapshot written by `patternflow serve --snapshot` |

The snapshot command belongs to no provider: a skill for another coding CLI
publishes the same file its own way.
