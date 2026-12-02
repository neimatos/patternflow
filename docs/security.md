# Security

**English** | [Português (Brasil)](pt-BR/security.md)

PatternFlow is experimental. It runs coding agents unattended: a session reads
and writes code, runs shell commands and calls a model, with no person
approving each step. The guards in this kit reduce mistakes; they do not make
an untrusted session safe. **Isolation comes from where you run it.**

## Threat model

| Asset | What could go wrong | What the kit does | What you do |
|---|---|---|---|
| Your machine and files | A session runs a harmful command or reads files outside the project | Claude Code: reads limited to the task's allow-list, writes to the kit denied, risky Bash denied (hooks, best effort). Other CLIs: nothing is checked before a command runs, and what a session reads is not limited | Run in a container, VM or cloud session that holds only the project |
| Your credentials | A session reads a key and prints it, commits it or sends it out | Claude Code: secret files and credential variables are denied to the session (hooks). Credentials are masked in events, journals and transcripts. The decision provider key is removed from the sessions' environment | Give the environment only the keys the run needs, with the narrowest scope; never put keys in the repository or in prompts |
| The repository | A session rewrites history, pushes, or changes the kit's rules to get around them | No push from sessions (denied, or reported); commits on the base branch denied; the kit is read-only (denied, or put back after the session); every change is on a task branch | Protect the base branch on the remote; review before merging; keep a remote you can restore from |
| The network | A session downloads and runs code, or sends data out | Nothing in the session. [`examples/container`](../examples/container) has a closed network with an egress proxy that allows listed hosts only | Allow only the hosts the work needs (package registry, model API, git remote) |
| The dashboard | Someone else controls the loop or reads run data | Bound to `127.0.0.1`; a token on every API call (compared in constant time); writes need the token in a header and the page's own origin; other host names refused (DNS rebinding); no external resources; strict security headers | Keep the default binding. To reach it from elsewhere, use an SSH tunnel, not `--host 0.0.0.0` |
| Your budget | A session loops and spends | Per-session time cap, per-task and per-run cost caps (when the CLI reports cost), attempts per task, tasks per run | Set `caps.*`; watch the first runs |
| Prompt injection | Text in the repository, an issue or a dependency tells the session to do something else | The task contract: narrow context, declared writes, a result block the driver checks; novel work stops at a gate. What an injected instruction could try (read secrets, escape the allow-list, push, change the kit) is denied by the hooks, and `test/injection.test.mjs` checks each case | Do not run the loop on content you do not trust |

## Run it in a disposable environment

Use one of:

- a cloud coding session (it is created for the run and discarded after);
- a container: see [`examples/container`](../examples/container), which also
  has a closed network whose only way out is a proxy that allows listed hosts;
- a virtual machine or a separate user account with access to the project only.

In every case:

1. Clone the repository fresh. Do not mount your home folder.
2. Give it only the environment variables the run needs.
3. Limit outbound network to the git remote, the package registry and the
   model provider.
4. Push only from outside the session, after review. With
   `records.publish: "push"`, the driver pushes one branch,
   `patternflow-records`, which holds run records and no code.

## Credentials

| Credential | Needed by | Scope |
|---|---|---|
| Model provider (Claude Code login or API key, or the key of another CLI) | The sessions | The narrowest plan or key the provider offers; a spending limit on the account |
| Git remote | `git fetch` in the driver, the records branch | Read for fetching; write to `patternflow-records` only if records are pushed. A deploy key or a fine-grained token on this repository only |
| `TYPESAFE_API_KEY` (optional decision module) | The driver only | Removed from every session's environment |
| A dashboard snapshot (`serve --snapshot`) | Whoever has the file, or the page it is published as | No token: the file is the data. Common credential shapes are masked and `--no-output` leaves command output out; publish it privately |
| Dashboard token | Your browser | Generated per machine, stored in `~/.patternflow/dashboard.token` with mode 600 |

Never commit `.patternflow-ai-factory/loop/.env` (it is ignored by the template). Rotate a
key that appeared in a journal or a transcript even though it was masked: the
masking is best effort.

## What the guards cover

With Claude Code (hooks before each tool call):

- reads outside the task's allow-list are denied, including through `../` or a
  symbolic link that leads outside it;
- credentials are never read: secret files (`.env`, `.env.*` except templates
  such as `.env.example`, keys and certificates, `.npmrc`, `.netrc`,
  `~/.ssh`, `~/.aws` and other credential folders) are denied to Read, Glob and
  Grep even inside the allow-list, and Bash commands that name one, expand a
  credential variable (`$..._KEY`, `$..._TOKEN`, `$..._SECRET`...) or print the
  whole environment (`env`, `printenv`, `export -p`) are denied;
- writes to the kit (`.patternflow-ai-factory/` outside the task records, `.claude/`,
  `.github/`, `.husky/`) are denied;
- `git push` in any form (`git -C <dir> push` too), `--no-verify`,
  whole-repository lint and commits on protected branches are denied;
- every tool call is recorded.

With another CLI ([providers.md](providers.md)), only after the session:

- a kit file the session changed is put back, a new one removed;
- a commit that touched the kit, or a push, is reported as a violation.

Each violation is an event (`violation`) and a journal line. None of this is a
sandbox: a shell command can do things the guards do not parse.

## Restore and reset

| Situation | What to do |
|---|---|
| A task went wrong | Delete its task branch (`fix/`, `feature/`, ... `/<task id>`); the base branch was not touched. `patternflow control retry <task>` runs it again |
| The run state is confused | Stop the driver, delete `.patternflow-ai-factory/loop/state/` (run state, ignored by git), start again. Plans, journals and the registry are in git |
| The Sr. PE session is lost or stale | `patternflow run --reset-srpe` |
| A violation was reported | Read the journal line; inspect the branch and `git reflog`; revert from the remote if needed |
| You doubt a run's records | `patternflow verify-records`: every run seals its journal and event ledger when it ends (SHA-256, chained to the previous run's seal), and the command names any file changed, removed or reordered since. It shows a change, it does not prevent one: compare with the copies in git and on the records branch |
| The kit itself changed | `git checkout <base> -- .patternflow-ai-factory/` restores it from the base branch |
| Everything | Re-clone from the remote |
