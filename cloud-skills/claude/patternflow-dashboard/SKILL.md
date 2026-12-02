---
name: patternflow-dashboard
description: Publishes the PatternFlow dashboard of this project as a private Artifact from a Claude Code cloud session, where no browser reaches `patternflow serve` - the same pages (runs, timing, live events, sessions, tasks, lane gates, patterns, tool calls, docs) as a snapshot the owner opens in the Claude app. Use in a cloud session when the owner asks to see, watch, open or refresh the dashboard.
---

# The dashboard from a cloud session

`patternflow` below is the vendored CLI:
`node .patternflow-ai-factory/kit/bin/patternflow.mjs`.

1. This skill is for a cloud session. Check `echo "$CLAUDE_CODE_REMOTE"`: when
   it does not print `true`, the session runs on the owner's machine; use the
   `dashboard` skill (`patternflow serve`) instead and stop here.
2. Build the snapshot from the primary repo root, into the scratchpad
   directory of your system prompt (`/tmp/patternflow-dashboard` if there is
   none):
   `patternflow serve --snapshot <scratchpad>/patternflow-dashboard.html`.
   It is the page `patternflow serve` sends, with this project's data in it.
   Add `--no-output` when the owner does not want command output in the
   Sessions page. The newest 10 runs and 20 sessions are carried in full;
   `--runs <n>` and `--sessions <n>` change that.
3. Publish that file with the Artifact tool. The first time, give it the
   title `<project> - PatternFlow` and a one-sentence description. Every later
   refresh in the conversation republishes the same file to the same Artifact:
   the link stays, and a page the owner has open updates.
4. Reply with these three things and nothing else:

   ````
   The PatternFlow dashboard for this cloud session is ready.

   <the Artifact's link>

   To refresh it every 5 minutes, run:

   ```
   /loop 5m /patternflow-dashboard
   ```
   ````

   On a refresh (the Artifact already exists in this conversation, a timed one
   included) reply with one line: `The PatternFlow dashboard is up to date.` Add one
   more line only when a lane gate is waiting, naming the task.
5. The snapshot only shows. Its buttons that start, pause or answer are off:
   the owner asks in the chat, and the `run-loop` skill does it through the
   CLI (control commands, `gate-answer`, the run).
6. It is as fresh as its last refresh, and each refresh is one turn of the
   owner's plan.

The page holds task names, commands and, unless `--no-output`, command output.
Common credential shapes are masked before anything is written. An Artifact is
private to the owner until the owner shares it: never share it yourself.
