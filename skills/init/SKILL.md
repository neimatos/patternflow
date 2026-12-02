---
name: init
description: Sets up PatternFlow in the current repository - scaffolds .patternflow-ai-factory (config, docs, agents, pattern registry), the pipeline skills and the agent copies, then walks the owner through what must be filled in. Use when the owner asks to install, set up or initialise the factory kit in a project.
---

# Set up the kit in this repository

`patternflow` is the kit CLI; when it is not on PATH, use
`node "${CLAUDE_PLUGIN_ROOT}/bin/patternflow.mjs"` in its place.

1. Ask only what cannot be read from the repository: whether a second
   repository takes part (its path and a short id), and whether the kit must
   run without the plugin (a cloud session, CI). Everything else has a default.
2. Run, from the repository root:
   - `patternflow init` for a single repository;
   - add `--secondary-name <id> --secondary-root <path>` for a second one;
   - add `--vendor` when the kit must run without the plugin: it copies the
     engine to `.patternflow-ai-factory/kit/` and the kit skills to `.claude/skills/`.
   Existing files are kept. Add `--decisions off`: the owner answers the
   decision-module question in step 4, not the command.
3. Run `patternflow doctor` and report only the lines marked FAIL.
4. Run `patternflow decisions` and show the owner its text as it is (what the
   optional decision module, Jev by TypeSafe, does, needs and sends). Ask
   whether to turn it on. Only on a yes, run `patternflow decisions on`; it
   stays off otherwise. Never decide this for the owner.
5. Tell the owner what is theirs to write, in this order, and stop:
   - `.patternflow-ai-factory/docs/00-product/PRODUCT-VISION.md` and `DECISION-POLICY.md`;
   - the standards in `.patternflow-ai-factory/docs/50-standards/` (`CODING-STANDARD.md`,
     `SECURITY-BASELINE.md`, `PATTERNS.md`);
   - the verify commands in `.patternflow-ai-factory/factory.config.json`;
   - the backlog in `.patternflow-ai-factory/docs/20-tasks/TODO.md`;
   - optionally, builder agents: `patternflow new-agent <name>`, then
     `patternflow sync-agents`.

Do not write product or standards content for the owner unless asked. Do not
start the loop from this skill.
