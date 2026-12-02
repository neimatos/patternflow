# Stability and versioning

**English** | [Português (Brasil)](pt-BR/stability.md)

PatternFlow is at `0.x`: experimental. This page says what you can build on,
what may change, and how changes reach a project.

## What is stable, what is experimental

| Surface | Status | Changes |
|---|---|---|
| CLI commands and their flags (`patternflow --help`, `patternflow run --help`) | Stable | Removed or renamed only in a minor version, with the old name kept as an alias for at least one minor version |
| Config files: `loop.config.json`, `factory.config.json` | Stable, versioned by `schemaVersion` | New keys any time; a renamed or removed key bumps `schemaVersion` and gets a migration note |
| Pattern registry entry (`templates/features.json`) | Stable | Same rule as the config files |
| Events (envelope, kinds listed in `EVENT-SCHEMA.md`) | Stable envelope; payloads may gain fields | A kind is never renamed; a removed kind is announced one minor version before |
| Control commands (`CONTROL-PROTOCOL.md`) | Stable | Same as events |
| Reply blocks `LOOP-PLAN`, `LOOP-RESULT`, `LOOP-DECISION` | Stable | Changed together with the prompts and the protocol documents |
| Dashboard HTTP API (`docs/web-api.md`) | Experimental | May change in any minor version; noted in the changelog |
| Block packs and design tokens | Experimental | The core pack may change blocks and options in any minor version |
| Provider setting (`provider`) | Experimental | New keys and providers may be added |
| Translation module (`i18n`, `patternflow translate`) | Experimental | Keys, prompt and checks may change in any minor version |
| Modules under `engine/` imported directly | Internal | No promise: use the CLI, the files and the HTTP API |

The JSON Schemas in [`schemas/`](../schemas) are the machine-readable form of
the stable formats: `loop.config`, `factory.config`, `event`,
`control-command`, `registry-entry`. `patternflow doctor` validates both config
files against them; `patternflow validate-registry` checks the registry's
deeper rules.

## Versions

Semantic versioning, with the `0.x` rule: while the major version is 0, a
minor version (`0.2.0`) may break a stable surface, and says so in the
changelog under **Breaking**; a patch (`0.2.1`) never does. From `1.0.0`, only a
major version breaks a stable surface.

## Deprecation

A stable surface is never removed without warning:

1. **Announced.** The release that deprecates something lists it in the
   changelog under **Deprecated**, with its replacement and the version that
   removes it.
2. **Still working.** The old form keeps working, unchanged, for at least one
   minor version while at `0.x` (`0.2` deprecates, `0.3` may remove), and for
   at least one major version from `1.0.0`.
3. **Named where you run it.** `patternflow doctor` lists every deprecated
   setting or folder the project still uses, with what to use instead.
4. **Removed** only in the version the changelog named, under **Breaking**.

Experimental surfaces (the table above) may change without this period; the
change is still in the changelog.

## Supported environments

| What | Supported | Tested |
|---|---|---|
| Node.js | 20.12 and later (`engines` in `package.json`) | 20, 22 and 24 on Linux, 22 on macOS, in CI on every push |
| Operating system | Linux and macOS | CI as above |
| Windows | Best effort: run it in WSL, a container or a cloud session | Not in CI |
| Git | 2.30 and later | The version of the CI runners |
| Claude Code | Current releases. The kit uses `-p`, `--output-format json`, `--permission-mode bypassPermissions`, `--model`, `--effort`, `--add-dir`, `--resume`, `--session-id`, `--settings`, `--max-budget-usd` and the `PreToolUse`, `PostToolUse` and `Stop` hooks | The tests use a stand-in binary; a real run is checked by hand before a release ([releasing.md](releasing.md)) |
| Other coding CLIs | Through the `command` provider, without hooks ([providers.md](providers.md)) | A stand-in binary in the tests |

A Node.js version leaves this table only in a minor version, announced like a
deprecation, once it is past its end of life.

## Config format versions and migrations

Each config file carries `schemaVersion` (absent means 1). A PatternFlow that
finds a `schemaVersion` newer than it reads refuses to start and says so,
instead of silently ignoring keys it does not know.

When a format changes, the release notes give the steps, and old forms keep
working for at least one minor version where possible.

### 0.1.0 (schemaVersion 1)

| Before | Now | Action |
|---|---|---|
| `claudeBin` | `provider: { "id": "claude", "bin": ... }` | Optional: `claudeBin` is still read |
| Model names `opus`, `sonnet`, `haiku` | Tiers `strong`, `balanced`, `fast` | Optional: the old names are aliases of the tiers |
| No `schemaVersion` | `"schemaVersion": 1` | Optional: absent means 1 |
| Project folder `.ai-factory/` (the kit before it was PatternFlow) | `.patternflow-ai-factory/` | Required: `patternflow migrate` (below) |

### Repair and upgrade: `patternflow repair`

The kit's files inside a project can go missing or stale: a deleted protocol,
a half-copied vendored engine, or simply a project scaffolded by an older
PatternFlow. After upgrading PatternFlow, or when `doctor` fails on a missing
kit file, run in the repository root:

```bash
patternflow repair --dry-run
```

```bash
patternflow repair
```

| What | `repair` does |
|---|---|
| A kit file the scaffold should have and is missing | Writes it again |
| The kit's own files: the protocols (`LANES.md`, `UNATTENDED-L3.md`, `EVENT-SCHEMA.md`, `CONTROL-PROTOCOL.md`), the task template, a vendored engine in `kit/` | Replaces them with the installed version |
| Agents and pipeline skills that differ from the kit's | Lists them and keeps yours; `--all` replaces them too |
| Your documents, standards, backlog, registry and config values | Never touched; a config file is written only when it is missing |
| `.claude/agents` | Written again from `.patternflow-ai-factory/agents` |

It applies what the installed version ships, like a patch; it does not
download anything. Upgrade PatternFlow first, then repair each project.

### From the old kit (`.ai-factory/`)

A project that ran the kit before it was PatternFlow moves with one command,
in the repository root:

```bash
patternflow migrate --dry-run
```

```bash
patternflow migrate
```

It makes a fresh PatternFlow scaffold and copies into it only what is the
project's own:

| Carried from `.ai-factory/` | Comes from PatternFlow instead |
|---|---|
| `docs/`: product, architecture, API, UX and standards documents; `TODO.md`, `DONE.md`, plans, specs, archive | The kit protocols (`LANES.md`, `UNATTENDED-L3.md`, `EVENT-SCHEMA.md`, `CONTROL-PROTOCOL.md`) and the task template |
| `templates/`: the pattern registry; when its sides are folders of the repository (`frontend`, `backend`), they become `repos.primary.areas` | The agents PatternFlow ships, the pipeline skills, prompts, hooks, the driver |
| The project's own agents (the ones PatternFlow does not ship), `e2e-recovered/` (as `e2e/`), `context-packs/`, `history/` | |
| `loop/`: journals, lane stats, lane gates and the labelled gate cases | |
| Settings of `loop.config.json` that keep their meaning: milestones, models, caps, limits, the decision module and its tuning, the project's own read paths | `loop.config.json` paths (events, control, the kit's read paths) |
| From the old factory config: project, scope, verify commands, lane sizes and cost references, standards documents. The old file is kept in `history/old-kit/` | The rest of `factory.config.json` |

Inside the carried files, the old commands become PatternFlow's
(`node .ai-factory/loop/lib/lint-new.mjs` is `patternflow lint-new`, and so on)
and every `.ai-factory` path is rewritten. `--rewrite-refs` does the same in the
repository's other tracked files (`CLAUDE.md`, `package.json`, skills; never the
old `.ai-factory-ide` app). `.claude/agents` is taken out of git, since it is
now written per machine. Then run `patternflow doctor`, review, commit, and
delete the old folder (`git rm -r .ai-factory`). `migrate` never changes or
deletes it. For cloud sessions add `--vendor`.

Two formats changed and are not converted: task states `FUTURO` and
`CANCELADA` are `FUTURE` and `CANCELLED`, and new DONE entries have at most 6
lines (old ones stay as they are and move to the archive by `done.maxLines`).
What did not change: `priority:`, a `milestone: <name>` line on a task, and
the `waiting-owner` and `owner-in-progress` states, which the loop never picks.

## Concurrency

| What | Rule |
|---|---|
| Drivers per project | One. The driver takes `.patternflow-ai-factory/loop/state/run.lock` (its pid); a second driver exits. A lock left by a dead process is taken over |
| Control commands | Many writers, one reader. A writer creates `<ms>-<cmd>-<uid>.json.tmp` and renames it, so the driver never reads half a file; the driver applies and deletes each file in name order |
| Run state (`state.json`) | Written only by the driver, atomically (temporary file, then rename). A file that does not parse stops the driver, and the message says what to do |
| Events | Appended a line at a time by the driver and the event hook; readers tolerate a partial last line |
| Dashboard | Reads project files; writes only control commands and `~/.patternflow/projects.json` |
| Two projects | Independent: each has its own lock, state and control folder |

## What is kept, and for how long

| Data | Where | Kept |
|---|---|---|
| Journal and event ledger of each run | `.patternflow-ai-factory/loop/journal/` (git) | Forever, like the rest of the history; prune old runs by deleting their files in a commit |
| Live event stream | `.patternflow-ai-factory/state/events/current.ndjson` (ignored) | Emptied at the start of every run |
| Run state, gates, session settings | `.patternflow-ai-factory/loop/state/`, `gates/` (ignored) | Until deleted; safe to delete between runs |
| Lane statistics | `.patternflow-ai-factory/loop/lane-stats.json` (git) | Every sample, one per finished task; delete old samples to forget them |
| Run records on other machines | branch `patternflow-records` | Until the branch is deleted or reset |
| Session transcripts | The coding CLI's own folder (Claude Code: `~/.claude/projects`) | As the CLI keeps them; exported to the records branch only with `records.transcripts` |
