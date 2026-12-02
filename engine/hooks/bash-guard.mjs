// PreToolUse hook (matcher Bash): denies shell commands the L3 protocol forbids.
// Part of the unattended loop (.patternflow-ai-factory/loop). Reads the hook input from stdin
// and denies with a reason the model sees (same mechanism as pack-guard.mjs).
// Rules live in ../lib/bash-policy.mjs (shared with emit-event.mjs): `npm run lint`,
// `eslint --fix`, `git push`, `--no-verify`, and `git commit` / `cherry-pick` /
// `revert` while the target repo is on develop or master. Heredoc bodies and quoted
// strings are ignored so a commit message that mentions "git push" does not trip it.
import { readFileSync } from 'node:fs';
import { denyReason } from '../lib/bash-policy.mjs';

function readStdin() {
  try {
    return readFileSync(0, 'utf8');
  } catch {
    return '';
  }
}

function deny(reason) {
  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
        permissionDecisionReason: reason,
      },
    }),
  );
  process.exit(0);
}

let input;
try {
  input = JSON.parse(readStdin() || '{}');
} catch {
  process.exit(0);
}

if ((input.tool_name || '') !== 'Bash') process.exit(0);

const reason = denyReason(input.tool_input?.command, input.cwd || process.cwd());
if (reason) deny(reason);

process.exit(0);
