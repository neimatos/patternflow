# Coding Standard

Applies to all project code. Owned by the project: replace each prompt line
below with the project's rules. Where a repository's `CLAUDE.md` states a
convention, name which of the two prevails.

## Language

- {Language of code comments, and how narrowly to comment.}
- **Documentation, TODOs, commits, `.patternflow-ai-factory` content, session output,
  gates and questions**: English.
- {Language of interface-visible text.}
- **Technical identifiers** (variables, functions, types): English.
- Emoji forbidden in code, comments, documentation and commit messages.

## Types

{Type-system rules: forbidden constructs, how types are derived, contracts vs composition.}

## Naming

| Element | Convention |
|---------|------------|
| {element} | {convention} |

## Commits

Mandatory format, no emoji and **no `Co-Authored-By`**:

```
type: short descriptive message

- what was done
- relevant files
```

Types: `feat`, `fix`, `refactor`, `test`, `docs`, `chore`.

The commit message is **always presented to the user before executing**.

## Before any commit

{The build and check commands that must pass; keep them in line with the verify commands of the factory config.}

A broken build doesn't get committed.

## Errors

- {How errors are mapped to user-facing messages.}
- Never swallow an error with an empty `catch {}`.

## Don't

- {Project-specific anti-patterns, one per line.}
- A comment that describes the obvious; comment the **why**, not the **what**.
