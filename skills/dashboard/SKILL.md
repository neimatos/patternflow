---
name: dashboard
description: Starts the PatternFlow web dashboard for the current project and gives the owner its link - runs, live events, tasks, lane gates, pattern registry and tool-call metrics. Use when the owner asks to see, watch or open the factory dashboard or web interface.
---

# Open the dashboard

`patternflow` is the kit CLI; when it is not on PATH, use
`node "${CLAUDE_PLUGIN_ROOT}/bin/patternflow.mjs"` in its place.

1. Start the server in the background from the primary repo root:
   `patternflow serve --port 4321`. It prints one line with the link, which
   carries the access token. If the port is taken, use the next free one.
2. Local session: give the owner the printed link and nothing else.
3. Cloud session: no browser reaches a server in the session's machine. Do not
   start one: use the `patternflow-dashboard` skill, which `patternflow init
   --vendor` installs. It publishes the same dashboard as a snapshot.
   Anywhere, never start the server with `--host 0.0.0.0` unless the owner
   asks: anyone who reaches the link can control the loop.
4. One server shows every registered project; add another with
   `patternflow projects add <dir>` or the page's "Add project" button.
5. The dashboard only reads what the driver writes and acts through the same
   channels as the CLI (control commands, gate answers, starting a run). It
   needs no restart when a run starts or ends.

To stop it, end the background process you started; do not stop processes by
name.
