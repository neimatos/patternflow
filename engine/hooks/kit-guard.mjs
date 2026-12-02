// PreToolUse hook (matcher Write|Edit|NotebookEdit): the kit is read-only in a loop
// session. Part of the unattended loop (.patternflow-ai-factory/loop). Reads the hook input from stdin
// and denies with a reason the model sees (same mechanism as pack-guard.mjs). The rule and the
// path list live in ../lib/kit-guard.mjs; writes through Bash are handled in bash-policy.mjs.
import { readFileSync } from 'node:fs';
import { resolve, isAbsolute } from 'node:path';
import { kitPathReason } from '../lib/kit-guard.mjs';
import { loopRoots } from '../lib/bash-policy.mjs';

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

if (!['Write', 'Edit', 'NotebookEdit'].includes(input.tool_name || '')) process.exit(0);

const ti = input.tool_input || {};
const target = ti.file_path || ti.notebook_path;
if (!target) process.exit(0);

const abs = isAbsolute(target) ? target : resolve(input.cwd || process.cwd(), target);
const reason = kitPathReason(abs.replace(/\\/g, '/'), loopRoots());
if (reason) deny(reason);

process.exit(0);
