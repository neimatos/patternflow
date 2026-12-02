# FAQ

**English** | [Português (Brasil)](pt-BR/faq.md)

**Is PatternFlow ready for production?**
No. It is experimental (`0.x`). It is used to build real projects, but its
formats may still change ([stability.md](stability.md)) and its guards are
best effort. Run it in a disposable environment ([security.md](security.md)).

**Does it only work with Claude?**
Claude Code is the default and the most complete. Any coding CLI that reads a
prompt on stdin can run the sessions through the `command` provider
([providers.md](providers.md)); some guards then run after the session instead
of before each tool call.

**Does it call a model API itself?**
No. Each session is a run of the coding CLI, with that CLI's own login or key.
The only API the kit calls is the optional decision module
(`decisions.laneRouter`), off by default.

**What does a run cost?**
What the sessions cost on your provider. The driver records the cost of each
session when the CLI reports it, keeps a reference per lane
(`lane-stats.json`), warns at 80 % of a run cap and stops at the caps you set
(`caps.*`). Pattern and mechanical tasks are the cheap ones: that is the point
of the registry.

**What is a lane?**
How much freedom a task gets. `mechanical`: no decisions. `pattern`: copy an
exemplar from the registry and apply a delta. `novel`: the full pipeline, with
a gate where a person confirms. See the README and `LANES.md`.

**What is read-only in a run, and why?**
The kit's files inside the project: everything in `.patternflow-ai-factory/`
except the task records, that is config, agents, rules and protocols. Sessions
may not change the rules they run under; the owner changes them between runs.
This is what "the kit is read-only" means in these docs.

**Can I use it on an existing project?**
Yes. `patternflow init` in the repository, then fill the product docs, the
standards, the verify commands and the backlog, and register the patterns the
code already has. `patternflow doctor` says what is missing. A project on the
old kit (`.ai-factory/`) runs `patternflow migrate` instead
([stability.md](stability.md)).

**Can I start a project from nothing?**
Pick blocks on the dashboard's Box page (layouts, UI, backend with its
security layers) and your stack; they become `seed` entries the first tasks
build ([packs/README.md](../packs/README.md)).

**Does it work on Windows?**
Untested. The code handles Windows paths and processes, but CI runs on Linux
and macOS only, and the driver tests use POSIX shell features. Reports and
fixes are welcome.

**Where are my runs?**
`.patternflow-ai-factory/loop/journal/` (journal and event ledger per run), and on the
`patternflow-records` branch for runs made on other machines. The dashboard's
Runs view lists both.

**How do I see the dashboard of a run in a cloud session?**
Ask for it in that session. No browser reaches `patternflow serve` there, so
the `patternflow-dashboard` skill (installed by `patternflow init --vendor`,
Claude Code for now) publishes the same dashboard as a private Artifact: a
snapshot that only shows, refreshed when you ask or on a timer
([running.md](running.md#in-a-cloud-session)). On your own machine the runs of
that session appear after **Fetch history from remotes**.

**How do I see it without setting up a project?**
`npm run demo` in a clone: a throwaway project with one generated run, on the
dashboard.
