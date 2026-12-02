# template

What `patternflow init` copies into a repository. Existing files are kept, so
a project keeps its own edits; only `init --force` overwrites them.

| Path | Copied to | Purpose |
|---|---|---|
| `factory.config.json` | `.patternflow-ai-factory/` | Lanes, router, verify commands, conventions |
| `loop.config.json` | `.patternflow-ai-factory/loop/` | Driver settings: repos, base branch, models, caps |
| `agents/` | `.patternflow-ai-factory/agents/`, then written to `.claude/agents/` with absolute paths (not tracked by git) | The core and block agents, and `_TEMPLATE.md` |
| `claude/skills/` | `.claude/skills/` | The pipelines: `feature-pipeline`, `feature-completion-pipeline`, `module-closure-pipeline` |
| `docs/00-product/` | `.patternflow-ai-factory/docs/` | Product vision and decision policy, to fill in |
| `docs/10-architecture/`, `docs/30-api/` | `.patternflow-ai-factory/docs/` | Skeletons |
| `docs/20-tasks/` | `.patternflow-ai-factory/docs/` | `TODO.md`, `DONE.md`, task template |
| `github/patternflow-ci.yml` | Not copied: you copy it to `.github/workflows/` | The CI tiers workflow ([docs/ci.md](../docs/ci.md)) |
| `docs/50-standards/` | `.patternflow-ai-factory/docs/` | Kit protocols and standards skeletons |
| `templates/features.json` | `.patternflow-ai-factory/templates/` | The pattern registry, empty |
| `checklists/`, `context-packs/`, `e2e/` | `.patternflow-ai-factory/` | Definition of done, context-pack rules, e2e manifest |
| `design/tokens.json` | `.patternflow-ai-factory/design/` | The style: colours, text, borders, icons |

## Protocols and what the project writes

In `docs/50-standards/`:

- **Kit protocols**, which the driver and the agents follow: `LANES.md`,
  `UNATTENDED-L3.md`, `EVENT-SCHEMA.md`, `CONTROL-PROTOCOL.md`.
- **Project standards**, which each project writes: `CODING-STANDARD.md`,
  `SECURITY-BASELINE.md`, `PATTERNS.md`.

Text in this folder is read by agents on every task. Keep it short and state
each rule once.
