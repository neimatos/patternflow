# Configuration

**English** | [Português (Brasil)](pt-BR/configuration.md)

A project has two config files. Both are plain JSON. A `.yml` version of the
factory config and of the registry is accepted when the optional `yaml`
package is installed.

## `.patternflow-ai-factory/loop/loop.config.json` (the driver)

| Key | Meaning | Default |
|---|---|---|
| `project` | Name shown in events and messages | folder name |
| `provider` | The coding CLI that runs the sessions: `{ "id": "claude" }` or `{ "id": "command", "command": [...] }`, with `models` mapping tiers to model ids. See [providers.md](providers.md) | Claude Code |
| `claudeBin` | Legacy: the Claude Code command when `provider.bin` is absent | `claude` |
| `repos.primary.name` | Id of the repo that holds `.patternflow-ai-factory` | `app` |
| `repos.secondary` | `{ name, root }` of an optional second repo, or `null`. `root` is absolute or relative to the primary repo | `null` |
| `repos.primary.areas` | One repository in parts, such as `{ "frontend": "frontend", "backend": "backend" }`: each area is a side of the pattern registry (the `repo` of entries and units), its paths relative to the area's folder; verify and the lint gate run per area, git stays per repository. `patternflow migrate` sets it when the old registry's sides are folders | none |
| `git.baseBranch` | Branch tasks start from and merge into | `main` |
| `milestones` | Ordered list of program milestones. Each stops the loop until approved. Empty disables milestone gates | `[]` |
| `srpe.name` | The name the Sr. PE goes by in journals, gate reports and `doctor`, and is told; `init` picks one, `patternflow srpe name <name>` changes it | random at `init` |
| `models.srpe`, `models.srpeEffort` | Planning session (a tier, `strong`, `balanced` or `fast`, or a model id) | `strong`, `medium` |
| `models.task`, `models.taskEffort` | Novel-lane task session | `balanced`, `medium` |
| `caps.taskBudgetUsd`, `caps.runBudgetUsd`, `caps.srpeBudgetUsd` | Hard cost caps; `null` means none | `null` |
| `caps.taskTimeoutMinutes` | Hard time cap per task session | `240` |
| `maxAttemptsPerTask`, `maxTasksPerRun` | Loop limits | `2`, `50` |
| `signing.enabled`, `.provider`, `.kinds` | Commit signing: per kind (`task`, `spec`, `kit`) the author, the signer and the message lines; the project's own policy ([signing.md](signing.md)) | `false`, `Claude <noreply@anthropic.com>`, the default policy |
| `done.maxLines`, `done.keep` | `DONE.md` over this many lines has its older entries moved to `docs/20-tasks/archive/DONE-<date>.md`, keeping the newest `keep` | `400`, `20` |
| `done.archiveAtMilestone` | Right after a milestone is approved, move every entry to `archive/DONE-<milestone>.md` | `true` |
| `usageLimitPollMinutes`, `usageLimitMaxWaitMinutes` | Waiting on an account usage limit | `30`, `480` |
| `decisions.laneRouter.enabled` | Turns the decision module (Jev) on; `patternflow decisions on` or `off` sets it. Off: every `novel` task waits at the lane gate | `false` in the config `init` writes; a config without the key counts as on |
| `decisions.laneRouter.humanGate` | `true`: the lane gate is open, every `novel` proposal waits for the owner. `false` closes it | `true` |
| `decisions.laneRouter.shadowAfterCases`, `laneFeedbackCases`, `allowUnattendedNovel` | See [unattended.md](unattended.md) | `10`, `10`, `false` |
| `decisions.laneRouter.gateConsole`, `gatePollSeconds` | Print a pending lane gate in the terminal; seconds between checks for its answer | `true`, `15` |
| `decisions.laneRouter.calibrationDir` | Folder of the labelled cases | `.patternflow-ai-factory/loop/decisions/calibration` |
| `decisions.laneRouter.minCasesToClose` | Labelled lane-gate cases needed before the gate may close and `novel` tasks run unattended; `0` removes the minimum. See [unattended.md](unattended.md) | `100` |
| `decisions.laneRouter.*` | Model, timeouts, calibration thresholds (see `LANES.md`) | |
| `records.publish` | `push`, `commit` or `off`: publish run records on their own branch | `off` when the key is absent; `push` in the template |
| `records.branch`, `records.remote` | Where they go | `patternflow-records`, `origin` |
| `records.transcripts` | `off`, `calls` or `full`: also export each session's tree | `off` |
| `events.*`, `control.*` | Paths of the event stream and the control channel | under `.patternflow-ai-factory/` |
| `alwaysAllow` | Paths every session may read, relative to the primary repo | kit docs and config |

The models of the `pattern` and `mechanical` lanes are in the factory config.
Each agent carries its own `model` and `effort` in its frontmatter.

## `.patternflow-ai-factory/factory.config.json` (the project)

| Key | Meaning |
|---|---|
| `i18n` | Translation module: you write in `i18n.language`, the agents read English; `condense`, `files`, `outputs`, `glossary`, `onUntranslated`. See [languages.md](languages.md) |
| `project`, `scope` | Descriptive |
| `stack.frontend`, `stack.backend` | The project's stack, chosen by the owner: `null` until chosen, `"none"` when the project has no such side, or an object with `language` and `framework` (plus `build` for the frontend; `orm` and `database` for the backend). Agents work in this stack only. PatternFlow sets none; the suggested standard is React, TypeScript and Vite, and NestJS, Prisma and PostgreSQL |
| `paths.features` | Folders whose tree the fallback router sees |
| `lanes.<lane>.model`, `.effort` | Model and effort of the `pattern` and `mechanical` sessions |
| `lanes.<lane>.max_files` | Planning guideline for new files |
| `lanes.<lane>.reference_seed` | Initial cost and time reference `{ usd, minutes }`; replaced by the running average once samples exist |
| `lanes.pattern.always_allow` | Extra read paths for every pattern-lane session |
| `router.enabled`, `.model`, `.effort`, `.confidence_floor` | Fallback router |
| `router.prompt`, `lanes.pattern.prompt` | Path to a prompt file that replaces the engine's `router` or `pattern-task` prompt ([prompts.md](prompts.md)) |
| `router.tree`, `router.standards_docs` | What the fallback router reads |
| `verify.scoped.template` | Default verify command of a pattern task in the primary repo |
| `secondary_repo.verify.build`, `.test_scoped` | Default verify of the secondary repo |
| `conventions.docs.<repo id>` or `.default` | Standards documents named to pattern sessions |
| `events.emit_tool_calls`, `.emit_file_io`, `.emit_git` | What the event hook emits |
| `lint_new.rules.<area>` or `.default` | Extra ESLint rules the lint gate applies to the lines a task changed, per area (or repository), such as `["@typescript-eslint/no-explicit-any: error"]`. Without an ESLint config, `lint-new` skips and says so |
| `ci.critical`, `ci.workspaces`, `ci.defaultTier`, `ci.criticalTier` | CI tiers of the loop's pull requests: critical paths, workspaces and their commands ([ci.md](ci.md)) |

Other keys in the template (`pipelines`, `budgets`, `autonomy`, `control`,
and under each lane `requires_exemplar`, `srpe` and `gates`) are read by the
agents and pipelines as documentation, not by the driver.

## `.patternflow-ai-factory/design/tokens.json` (the style)

Every style choice the UI blocks read, in the Design Tokens Community Group
format (`$value`, `$type`): colours per theme, typography, borders and
radius, lines and separators, spacing, shadows and icons.

| Group | Holds |
|---|---|
| `color.light`, `color.dark` | The same roles in both themes: `background`, `surface`, `text`, `text-muted`, `border`, `separator`, `primary`, `primary-contrast`, `success`, `warning`, `danger`, `info` |
| `typography` | Font families, sizes, weights, line heights |
| `border`, `line` | Border widths and radius; separator width and style |
| `spacing`, `shadow` | The spacing scale; elevation |
| `icon` | `library`, `style` and `size` |

Icon libraries are open-source only, and Material Icons (MUI) is the
default:

| `icon.library` | Package | License | Styles |
|---|---|---|---|
| `mui` (default) | `@mui/icons-material` | MIT | filled, outlined, rounded, sharp, two-tone |
| `lucide` | `lucide-react` | ISC | outline |
| `heroicons` | `@heroicons/react` | MIT | outline, solid, mini, micro |
| `tabler` | `@tabler/icons-react` | MIT | outline, filled |
| `phosphor` | `@phosphor-icons/react` | MIT | thin, light, regular, bold, fill, duotone |
| `bootstrap` | `react-bootstrap-icons` | MIT | outline, fill |
| `iconoir` | `iconoir-react` | MIT | regular, solid |
| `radix` | `@radix-ui/react-icons` | MIT | outline |

`patternflow doctor` checks the file. Sessions read it but cannot change it
during a run.

## Block packs

The blocks a project starts from: the kit's `packs/`, plus the project's own
in `.patternflow-ai-factory/packs/<id>/pack.json` (same id replaces the kit's). Format and
rules: [packs/README.md](../packs/README.md).

## Environment variables

| Variable | Effect |
|---|---|
| `FACTORY_PROJECT_ROOT` | Primary repo root (instead of `--project` or the working directory) |
| `FACTORY_SECONDARY_ROOT` | Overrides `repos.secondary.root` |
| `FACTORY_BASE_BRANCH` | Overrides `git.baseBranch` |
| `FACTORY_LANE_GATE` | The lane gate for a run: `open` holds every `novel` task for the owner, `closed` lets them through (only with the decision module on and after `minCasesToClose` cases) |
| `FACTORY_LANE_GATE_EXIT=1` | Stop the run at a lane gate instead of waiting |
| `OWNER_GIT_NAME`, `OWNER_GIT_EMAIL` | The owner's identity for task and spec commits ([signing.md](signing.md)); else git config |
| `GIT_SIGNING_KEY` | The owner's secret key, armored or base64; else `git config user.signingkey` |
| `PROVIDER_SIGNING_KEY` | The provider's secret key (`patternflow signing provider-key`). Not needed where git already signs as the provider, as in a Claude Code cloud session |
| `FACTORY_PUBLISH_TASK` | Path of a publisher script. It receives `FACTORY_CI_TIER`, `FACTORY_CI_WORKSPACES`, `FACTORY_CI_REASON` and `FACTORY_CI_LABELS`, the task's CI tier ([ci.md](ci.md)) |
| `TYPESAFE_API_KEY` | Key of the decision provider (or put it in `.patternflow-ai-factory/loop/.env`) |
| `FACTORY_PORT`, `FACTORY_HOST`, `FACTORY_TOKEN` | Dashboard port, bind address and token |

The driver sets the `FACTORY_*` variables that sessions and hooks read
(`FACTORY_RUN_ID`, `FACTORY_TASK`, `FACTORY_LANE` and others); see
`EVENT-SCHEMA.md`.
