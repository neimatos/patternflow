# CI tiers

**English** | [Português (Brasil)](pt-BR/ci.md)

How much a pull request the loop opens is tested in CI. The Sr. PE decides it
when it plans the task; the diff can raise it, never lower it. A feature that
is not finished yet gets no CI; a finished one is retested only as deep as the
change goes; the full suites run when work is promoted to the deploy branch.

## The tiers

| Tier | When | What CI runs |
|---|---|---|
| `0` | The feature is not complete yet | Nothing. The task's own checks in the loop (typecheck, build, scoped tests, one e2e probe) are enough |
| `1` | A complete feature, shallow change with no effect on other models or business rules: a nullable column or one with a default and no relation, a label, an isolated component | Per workspace touched: setup, check, and the tests related to the changed files only |
| `2` | A complete feature, change to business logic or rules, or to critical code | The full suite of the workspaces touched and of the workspaces that use them |
| `3` | A promotion to the deploy branch (for example `develop` into `staging`) | Every workspace, full |

A feature is complete once its module closure ran
(`docs/20-tasks/closure/<module>.md`) or the owner declared it complete.
Dropping or retyping a column, a new constraint or relation, and anything in
auth, permissions, tenant isolation, payments or credentials is tier 2, not 1.

## Who decides what

1. **The Sr. PE plans the tier.** Its `LOOP-PLAN` carries
   `"ci": { "tier": 1, "workspaces": ["backend"], "reason": "..." }`
   ([prompts.md](prompts.md)). The driver records it in the journal
   (`[ci] T-ID: tier ...`) and in the `task.started` event. A plan without a
   valid `ci` block gets `ci.defaultTier`, with the reason.
2. **The publisher labels the pull request.** The driver gives the publisher
   script (`FACTORY_PUBLISH_TASK`) the decision as environment variables:
   `FACTORY_CI_TIER`, `FACTORY_CI_WORKSPACES`, `FACTORY_CI_REASON` and
   `FACTORY_CI_LABELS` (`ci:1,ci-ws:backend`). It adds the labels when it
   opens the pull request, with its own token: labels added by a workflow's
   built-in token do not start other workflows.
3. **CI runs `patternflow ci`.** It reads the labels, compares the plan with
   the diff against the base, and raises the tier where the diff went further:
   - a changed file matches `ci.critical`: at least `ci.criticalTier` (2);
   - a changed file belongs to a workspace the plan did not name: that
     workspace is added, and tier 0 becomes 1;
   - no label at all (a pull request opened by hand): `ci.defaultTier`;
   - `--promotion`: tier 3.

   Then it runs the commands of the final tier and writes a report: planned,
   final, every reason it was raised, each command's result and seconds. In
   GitHub Actions the report goes to the run summary; `--json <file>` keeps it
   as an artifact. How often the plan matched the diff, and what each tier cost
   in minutes, is the benchmark.

## Configuration

`factory.config.json`:

```json
"ci": {
  "defaultTier": 2,
  "criticalTier": 2,
  "critical": [
    "backend/prisma/**",
    "backend/libs/security/**",
    "backend/apps/api/src/auth/**",
    "frontend/packages/shared-auth/**",
    "package-lock.json"
  ],
  "workspaces": {
    "backend": {
      "paths": ["backend/**"],
      "root": "backend",
      "setup": "cd backend && npm ci",
      "check": "cd backend && npm run build",
      "related": "cd backend && npx jest --findRelatedTests {files} --passWithNoTests",
      "full": "cd backend && npx jest"
    },
    "shared-api": {
      "paths": ["frontend/packages/shared-api/**"],
      "root": "frontend",
      "setup": "cd frontend && npm ci",
      "full": "cd frontend && npx turbo run test --filter=@app/shared-api"
    },
    "tenant": {
      "paths": ["frontend/apps/tenant/**"],
      "root": "frontend",
      "uses": ["shared-api"],
      "setup": "cd frontend && npm ci",
      "check": "cd frontend && npx turbo run typecheck --filter=@app/tenant",
      "related": "cd frontend && npx vitest related --run {files}",
      "full": "cd frontend && npx turbo run test --filter=@app/tenant"
    }
  }
}
```

| Key | Meaning |
|---|---|
| `critical` | Path patterns (`**` any folders, `*` within one) of code whose change is never shallow |
| `workspaces.<name>.paths` | The files the workspace owns |
| `workspaces.<name>.root` | Folder `{files}` is relative to |
| `workspaces.<name>.uses` | Workspaces it depends on: a tier 2 change to one of them also runs this one |
| `setup`, `check`, `related`, `full` | Commands, run from the repository root. `related` gets `{files}`: the changed files of that workspace, quoted |
| `defaultTier`, `criticalTier` | See above |

`patternflow doctor` checks the section (workspace names, `uses`).

## The workflow

Copy [`template/github/patternflow-ci.yml`](../template/github/patternflow-ci.yml)
to `.github/workflows/` and set `DEPLOY` (the branch a promotion goes to) and
`KIT` (the vendored CLI, or `patternflow`). It runs on pull requests into the
base and deploy branches, reruns when a label changes, cancels a run made stale
by a new push, and keeps the report as an artifact.

Locally, `patternflow ci --base origin/develop --labels ci:1,ci-ws:backend
--dry-run` shows the decision and the commands without running them.

## What CI never does

- Run the full suites on every pull request into the base branch: only tier 2
  for what the change reaches, and tier 3 on promotion.
- Lower the Sr. PE's tier.
- Replace the loop's own checks: the e2e probe of each task still runs in the
  loop, against the stack the environment starts.
