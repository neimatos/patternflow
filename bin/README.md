# bin

| File | What it is |
|---|---|
| `patternflow.mjs` | The command line: dispatches each command |
| `patternflow` | Launcher without extension, so a Claude Code plugin puts the command on PATH |
| `ops.mjs` | Operations shared by the CLI and the web server: `init`, agent sync, `doctor`, control commands, and the read-only views of a project's run data |

The CLI never imports the driver. `run`, `validate-registry`, `gate-answer` and
`lint-new` start the matching script in [`../engine`](../engine/README.md) as a
child process; `serve` starts [`../server`](../server/README.md).

Run `node bin/patternflow.mjs --help` for the command list.
