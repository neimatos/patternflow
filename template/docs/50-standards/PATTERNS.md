# Patterns

The project's pattern document. The pattern registry
(`.patternflow-ai-factory/templates/features.json`) is the single index of patterns; this
document owns their rules, constraints, the why and the behaviour.

## Convention

- A pattern is the structure common to **more than one** feature. Deltas
  (fields, permission names, data isolation, feature specifics) are never
  part of it; cross-cutting rules live in `CODING-STANDARD.md` and
  `SECURITY-BASELINE.md`, never in a pattern section.
- A section that describes a pattern begins with a line
  `Registry: <key>` (several keys comma-separated). It never lists exemplar
  paths or file lists - it names the key; the registry entry owns those.
- A registry entry's `docs` anchors (`docs/50-standards/PATTERNS.md#<slug>`)
  point at these sections. `patternflow validate-registry` checks that every
  anchor resolves and every `Registry:` line names an existing key.
- A pattern can start as a block picked from a pack: its entry has status
  `seed` and names the block (`block: "core/data-table"`). A seed needs no
  section until a task builds it (LANES.md, "Pattern lifecycle").
- The Sr. PE writes a section only when a unit carries a rule no existing
  section states; otherwise the entry links existing sections. At task
  close, `docs-scribe` writes or links the section of a pattern the task
  promoted (LANES.md, "Pattern lifecycle").

## Sections

One section per pattern, in this shape (replace the example with the project's own):

```markdown
### {Pattern name}

Registry: {key}

{The rules a clone of this pattern must follow, and why.}
```
