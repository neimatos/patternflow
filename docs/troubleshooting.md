# Troubleshooting

**English** | [Português (Brasil)](pt-BR/troubleshooting.md)

Start with `patternflow doctor`: it checks Node, the project files, both
config files against their schemas, the coding CLI, the repositories, the
registry, the packs and the stack.

| Message or symptom | Cause | What to do |
|---|---|---|
| `no .patternflow-ai-factory folder found` | Not inside a project | `cd` into the repository, or pass `--project <dir>`; `patternflow init` for a new one |
| `.../loop/loop.config.json is missing` | The kit was not initialised | `patternflow init` |
| `doctor` fails on a missing kit file, or the vendored `kit/` is incomplete | A kit file was deleted, or the project was scaffolded by an older PatternFlow | `patternflow repair` ([stability.md](stability.md)) |
| `schemaVersion N is newer than this PatternFlow reads` | The config was written by a newer kit | Upgrade PatternFlow |
| `loop.config matches its schema` fails in doctor | A key has the wrong type or value | The detail names the key (`$.records.publish: must be one of ...`); see [configuration.md](configuration.md) |
| `model provider: ... not found on PATH` | The coding CLI is not installed, or `provider.bin` / `provider.command` names another command | Install the CLI or fix the setting ([providers.md](providers.md)) |
| `another loop driver (pid N) is running` | A driver holds the run lock | Let it finish, or `patternflow control pause` and wait, or end that process; a lock left by a dead process is taken over automatically |
| `state.json is not valid JSON` | The run state was damaged | Move `.patternflow-ai-factory/loop/state/state.json` aside and start again; TODO, DONE, plans and journals keep the record |
| `LANE GATE PENDING <task>` | A novel task waits for the owner | Answer on the dashboard's Gates view or `patternflow gate-answer <task> confirmed` |
| The run sleeps with `usage limit` | The account hit its limit | It resumes by itself after the reset time; past `usageLimitMaxWaitMinutes` the task is parked |
| `not in English yet: ...` | The translation module is on and text you wrote is not translated | `patternflow translate`, review the diff, commit ([languages.md](languages.md)) |
| A task is parked | Attempts, caps or a failed verify | The journal line and the task's `active/` file say why; `patternflow control retry <task>` |
| `protocol violation: ... kit file` | A session changed the kit | It was put back (other CLIs) or denied (Claude Code). Read the session in the journal; tighten the task's context if it repeats |
| `protocol violation: session pushed` | A session ran `git push` | Inspect the remote branch; protect the base branch on the remote |
| Dashboard: `missing or wrong token` | The page was opened without `?t=<token>` | Use the link `patternflow serve` prints; the token is in `~/.patternflow/dashboard.token` |
| Dashboard: `unknown host` | Opened through a name other than localhost while bound to `127.0.0.1` | Open `http://127.0.0.1:<port>`; for remote access use an SSH tunnel |
| Dashboard: the link does not open in a cloud session | No browser reaches a server inside the session's machine | Use the `patternflow-dashboard` skill there, or `patternflow serve --snapshot <file>` and publish the file ([running.md](running.md#in-a-cloud-session)) |
| Snapshot: `This is a snapshot: it only shows` | A button that runs, pauses, answers a gate or fetches was used on a snapshot | Ask in the session's chat; the `run-loop` skill acts through the CLI |
| Snapshot: `Not in this snapshot` | The run or session is older than the ones carried in full | Write it again with a larger `--runs` or `--sessions` |
| Runs from another machine are missing | They are on the records branch | Runs view, **Fetch history from remotes**; check `records.publish` on that machine |
| Tool calls view is empty | The provider has no hooks, or `events.emit_tool_calls` is off | Expected with a CLI other than Claude Code ([providers.md](providers.md)) |

Still stuck: open an issue with the command, the output and `patternflow doctor`
(remove keys and private details first).
