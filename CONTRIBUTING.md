# Contributing to PatternFlow

**English** | [Português (Brasil)](docs/pt-BR/CONTRIBUTING.md)

Thank you for considering a contribution. This page is all you need to get a
change merged.

## Ways to help

- **Report a bug** or a confusing behaviour, with the command you ran and
  what you expected.
- **Improve the text agents read**: prompts, agent definitions, pipelines and
  protocol documents. A shorter, clearer rule is a real improvement. How they
  fit together: [docs/prompts.md](docs/prompts.md).
- **Add a starter pack**: a seed pattern registry and standards for a stack,
  or blocks for the core pack ([packs/README.md](packs/README.md)).
- **Try another coding CLI** with the `command` provider and share a working
  `provider` setting ([docs/providers.md](docs/providers.md)).
- **Pick a roadmap item** from the [README](README.md#roadmap). Open an issue
  first so the approach is agreed before you write code.

### Good first contributions

| Area | Example | Where |
|---|---|---|
| Docs | A clearer step, a missing example, a Portuguese translation that is pending | `docs/`, `docs/pt-BR/` |
| Tests | A case the driver handles but no test shows | `test/`, `engine/lib/test/` |
| Driver modules | A unit test for one module of `engine/run/` (its `ctx` is a plain object in the test) | `engine/run/` |
| Dashboard | A view or a chart that reads data the API already returns | `server/public/index.html` |
| Packs | A block preview, an option, a layer | `packs/core/pack.json` |
| Providers | A tested `provider` example for a coding CLI | `docs/providers.md` |

Issues labelled `good first issue` are ready to pick.

## Setup

```bash
git clone https://github.com/neimatos/patternflow
```

```bash
cd patternflow && npm install
```

```bash
npm test
```

Requirements: Node.js 20.12 or later and git. CI runs the tests on Node 20,
22 and 24 (Linux) and Node 22 (macOS). The tests run the real driver against
temporary git repositories and a stand-in CLI; they need no network and no
model account.

| Command | What it does |
|---|---|
| `npm test` | Every test (`npm test -- providers` runs the files whose name matches) |
| `npm run lint` | Formatting (LF, final newline, no trailing spaces), JSON and syntax, then ESLint |
| `npm run test:coverage` | Tests with a coverage report (Node 22 or later) |
| `npm run check` | The CLI's help texts and the core pack |
| `npm run smoke:plugin` | Installs this checkout as a Claude Code plugin with the real `claude`, in a throwaway home folder, and checks the installed copy; not part of `npm test` |
| `npm run smoke:live` | One real call to the decision service (needs `TYPESAFE_API_KEY`); not part of `npm test`. In CI: Actions, **Live smoke test**, run by hand |
| `npm run demo` | A throwaway project with one run, on the dashboard at `http://127.0.0.1:4390/?t=demo` |

`npm install` brings ESLint for development only; the kit itself needs no
package to run.

To try your change on a project, run the CLI from your clone:

```bash
node /path/to/patternflow/bin/patternflow.mjs doctor
```

## Where things are

Each folder has a short guide: [engine](engine/README.md),
[bin](bin/README.md), [server](server/README.md), [skills](skills/README.md),
[cloud-skills](cloud-skills/README.md),
[template](template/README.md), [docs](docs/README.md).

## Rules

- **Tests and lint.** Run `npm test` and `npm run lint` before sending a change. Add a test when you
  change the driver, a hook, a library under `engine/lib`, the CLI operations
  or the server's data sources.
- **No required dependency.** The engine, the CLI and the server run on Node
  alone. An optional dependency needs a clear reason.
- **Contracts.** Never rename an event kind, a control command, a registry
  field, a config key or a field of the `LOOP-PLAN` and `LOOP-RESULT` blocks
  without updating the protocol documents in `template/docs/50-standards/` and
  the schemas in `schemas/` in the same change. What is stable and how it may
  change: [docs/stability.md](docs/stability.md).
- **Provider-neutral.** The driver talks to the coding CLI only through
  `engine/providers/`. Code outside it does not assume Claude Code.
- **Text for agents is product.** Keep it short, state each rule once, and
  do not add a rule the kit cannot check or an agent cannot follow.
- **Comments.** In English. The files of the driver (`engine/run.mjs`,
  `engine/run/`) also carry a pt-BR version of their opening comment and
  section headers, marked `pt-BR:`; change both together.
- **No project data.** Nothing from a private project goes into the kit:
  names, paths, task ids, credentials. Examples use neutral names.
- **English for code and for the text agents read. No emojis.** User
  documentation is written in English first and translated to Portuguese
  (Brazil) under `docs/pt-BR/` and `README.pt-BR.md`; a change to one should
  update the other, or say in the pull request that the translation is pending.

## Pull requests

1. Branch from `main`, and open the pull request against `main`.
   Each release is a tagged commit on it.
2. Keep one concern per pull request; a small one is reviewed faster.
3. Describe what changed, why, and how you checked it.
4. Commit messages: `type: message` (`feat`, `fix`, `docs`, `chore`,
   `refactor`, `test`).
5. Add a line to `CHANGELOG.md` under **Unreleased**.
6. CI must pass. A maintainer reviews; expect a first answer within a week.

Releases: [docs/releasing.md](docs/releasing.md).

By contributing you agree that your contribution is licensed under the
[Apache License 2.0](LICENSE), and to follow the
[Code of Conduct](CODE_OF_CONDUCT.md).

## Security

Do not open a public issue for a vulnerability. See [SECURITY.md](SECURITY.md).
