# Package boundaries

The repository's dependency contract. Normative document for
`diff-reviewer` and the builder agents. Owned by the project: fill in each
section.

## Dependency graph

```
{app or package}
   |-> {packages it may import}
```

{One line per rule the graph implies, e.g. which packages may never
import which.}

## What goes in each package

### {package}

{What belongs here and what does not.}

## Tie-breaking rule

{Where a file goes when it is unsure between a shared package and an app.
Promoting it later is cheap; demoting it breaks consumers.}

## Aliases

{The import alias of each package.}

Deep relative imports (`../../../`) are forbidden between packages. Within
the same package, short relative imports are fine.

## Verification

`diff-reviewer` validates in every phase:

- {each forbidden import direction, one line}
- no relative import crossing a package boundary
