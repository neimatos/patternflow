# packs

Block packs: the catalogs a project starts from. A pack lists blocks of three
kinds:

| Group | Examples |
|---|---|
| `ui` | Button, text field, select, data table, filters, form, dialog, drawer, navigation |
| `layout` | Sign-in page, console shell, settings page, list and detail, error pages |
| `style` | Text, colours, backgrounds, borders, lines and separators, spacing, shadows, icons |
| `backend` | Login, session refresh and logout, password reset, current user, private CRUD resource, route protection, API proxy, health check |

A pack is stack-neutral: it says what a block is, what it is made of, its
options and, for backend blocks, the layers attached to it. PatternFlow ships
no stack: each project defines its own languages and frameworks, and its
agents build the blocks in that stack.

The kit ships `core`. A project may add its own packs in
`.patternflow-ai-factory/packs/<id>/pack.json`; a project pack with the same id replaces
the kit's. A block is referenced as `<pack>/<block>`, for example
`core/data-table`.

```bash
patternflow packs
```

```bash
patternflow packs show core/crud-resource
```

```bash
patternflow packs validate
```

## Format

`<id>/pack.json`:

| Field | Meaning |
|---|---|
| `id`, `name`, `version`, `description` | Identity of the pack; `id` is kebab-case |
| `layers` | Layers backend blocks can carry, by id |
| `blocks` | The blocks, each with the fields below |

A layer:

| Field | Meaning |
|---|---|
| `kind` | `security` or `performance` |
| `name`, `description` | What it does, in one sentence |
| `baseline` | Security only: the risk ids of `SECURITY-BASELINE.md` it covers |
| `options` | Optional settings, in the option format below |

A block:

| Field | Meaning |
|---|---|
| `id` | kebab-case, unique in the pack |
| `group` | `ui`, `layout`, `style` or `backend` |
| `level` | `primitive`, or `composite` when it is made of other blocks |
| `uses` | Composite only: the blocks it is made of; no cycles |
| `name`, `description` | What it is, in one sentence |
| `tokens` | UI and style only: the token groups it reads (`color`, `typography`, `border`, `line`, `spacing`, `shadow`, `icon`); a style block names the groups it edits |
| `options` | Choices for the block |
| `layers` | Backend only: `{ "<layer id>": { "default": true or false } }` |

An option: `{ "type": "boolean" | "enum" | "multi" | "text", "values": [...], "default": ... }`.
`values` is required for `enum` and `multi`, and the default must fit the type.

## Agents for the blocks

Each group of blocks has an agent that builds it; a task's spec names the
blocks of each unit, and the pipeline dispatches the agent that owns them.

| Group | Agent | Builds |
|---|---|---|
| `layout`, `style` | `layout-builder` | Sign-in page, console shell, settings, list and detail, error pages; styles from the design tokens |
| `ui` (lists) | `crud-builder` | Data table, filters, row and bulk actions, list states |
| `ui` (forms) | `form-builder` | Forms, fields, validation from the input schema, submit states |
| `backend` (client side) | `api-integrator` | The typed client of a backend resource |
| `backend` | `backend-builder` | Auth, CRUD resource, route protection, API proxy, health check, with every security layer on |
| `backend` (review) | `backend-reviewer` | Reads the backend diff against the security baseline and the layers of each block |

They are in `.patternflow-ai-factory/agents/` after `patternflow init`, written for no
particular stack: each builds in the project's own stack and conventions.

## Rules

- **Security comes with the block.** A security layer is always on by
  default. Turning one off is a choice the owner makes, with a reason.
- **The core layers.** Security: authentication, authorization, CSRF
  protection, input validation, output shaping, rate limiting (off in local
  development unless `in-development` is on), data isolation, audit log.
  Performance: pagination, cache.
- **One catalog, one vocabulary.** Block ids are what the pattern registry's
  `block` field and the agents' contracts refer to.
- `patternflow packs validate` checks every rule above; `patternflow doctor`
  runs it too.
