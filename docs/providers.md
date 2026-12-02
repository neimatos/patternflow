# Model providers

**English** | [Português (Brasil)](pt-BR/providers.md)

PatternFlow does not call a model API itself. Each session is a run of a coding
CLI: the driver gives it a prompt on stdin, waits, and reads the result. Which CLI
runs the sessions is a setting, `provider` in `.patternflow-ai-factory/loop/loop.config.json`.

| `provider.id` | What runs the sessions |
|---|---|
| `claude` (default) | Claude Code (`claude -p`) |
| `command` | Any CLI that reads the prompt on stdin and works without asking questions |

## Models are tiers

Every model name in the config (`models.srpe`, `models.task`, each lane's
`model`, `router.model`) is a tier or an exact model id:

| Tier | Used for | Claude Code default |
|---|---|---|
| `strong` | Planning (Sr. PE) | `opus` |
| `balanced` | Task sessions: novel and pattern lanes | `sonnet` |
| `fast` | Router, mechanical lane, smoke test | `haiku` |

`provider.models` maps each tier to the provider's model id. The Claude names
`opus`, `sonnet` and `haiku` are accepted as aliases of the three tiers, so
configs written before the tiers keep working. Any other name is passed to the
CLI as it is.

## Claude Code

```json
"provider": {
  "id": "claude",
  "bin": "claude",
  "models": { "strong": "opus", "balanced": "sonnet", "fast": "haiku" }
}
```

The legacy key `claudeBin` is still read when `provider.bin` is absent.

## Any other CLI

```json
"provider": {
  "id": "command",
  "name": "My CLI",
  "command": ["my-cli", "run", "--model", "{model}", "-"],
  "resume": ["my-cli", "resume", "{session}", "-"],
  "output": "text",
  "models": { "strong": "big-model", "balanced": "mid-model", "fast": "small-model" },
  "usageLimit": "rate limit|quota exceeded",
  "subagents": false
}
```

| Key | Meaning | Default |
|---|---|---|
| `command` | The command and its arguments, as a list. The prompt is written to its stdin | required |
| `resume` | The command that continues a session, used after a usage limit | none: the session starts again with the original prompt |
| `output` | `text`: stdout is the result. `json`: stdout is a JSON object, or JSON lines (the last object is read) | `text` |
| `fields` | With `json`: where `result`, `sessionId`, `cost`, `tokensIn`, `tokensOut` and `error` are, as dotted paths | Claude Code's field names |
| `models` | Tier to model id | names pass through |
| `usageLimit` | Regular expression that tells a usage limit from a failure, on stderr and stdout | the shared default |
| `subagents` | `true` when the CLI can hand work to sub-agents by name | `false` |

Placeholders in `command` and `resume`: `{model}`, `{effort}`, `{session}`,
`{budget}`. An argument that is only a placeholder with no value is dropped,
together with the flag right before it.

Examples, to adapt: check the flags of the version you have installed.

```json
"command": ["codex", "exec", "--model", "{model}", "-"]
```

```json
"command": ["gemini", "--model", "{model}", "--yolo"]
```

## What changes without Claude Code

Claude Code gives the driver hooks that run before every tool call. Another CLI
has none, so some rules move:

| Rule | Claude Code | Other CLI |
|---|---|---|
| The kit is read-only | Denied before the write (kit-guard, bash-guard) | Checked after the session: a changed kit file is put back, a new one removed, a commit to the kit reported. Each is a `violation` event |
| No `git push` | Denied before it runs (bash-guard) | Reported after the session (remote refs compared) |
| Read scope of a task | Enforced (pack-guard) | A rule in the prompt only |
| Tool-call metrics and the Tool calls view | Recorded by the event hook | Not available |
| Cost per session | Read from the CLI's JSON | Only with `output: json` and a cost field |
| Budget cap per session | `--max-budget-usd` | Only if the CLI has a flag for it (`{budget}`) |
| Session transcripts in run records | Exported | Not available |
| Agents | Claude Code sub-agents (`.claude/agents`) | The session is told to read `.patternflow-ai-factory/agents/<name>.md` and do each agent's job itself |

Run a CLI without hooks only in a disposable environment (see
[security.md](security.md)). `patternflow doctor` names the provider, checks its
binary, and says when hooks are not available.

The lane router of the decision module is a separate, optional service
(`decisions.laneRouter`) and does not depend on the provider.
