# E2E probes - manifest

Library of every e2e probe kept under `.patternflow-ai-factory/e2e/`. A probe is one
script run against the freshly built app and the real running services.
`feature-completion-pipeline` PHASE 3 looks a probe up here before writing a
new one and appends a row for every probe it writes;
`module-closure-pipeline` PHASE 2 runs every row of the module being closed.

Rules: one row per script; helpers (shared setup, login, cleanup scripts)
are listed with run command `n/a`; new probes go under `<task>/probe.<ext>`
(or `probe-<n>.<ext>`) with a header comment naming the task and the
criterion; the row's `module` is one or more of the project's modules
{list them here}. Module `unknown` means the header did not say; fix the
row when the probe is next touched.

Most probes need a session: read the sibling helpers for the env vars they
expect. Credentials live only in a git-ignored env file, never in a probe
or in this manifest; probes carry no in-source defaults and fail fast when
a credential variable is unset.

## Probe environment (dev data only, never staging or production)

{The numbered steps that prepare a run: env file, seed commands, fresh
build, state to clear before each probe, the apps and ports to serve.}

| probe path | module | screens/endpoints covered | task | date | run command |
|---|---|---|---|---|---|
