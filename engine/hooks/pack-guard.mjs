// PreToolUse hook: confines Read, Glob and Grep to the session's allow-list.
// Part of the unattended loop (.patternflow-ai-factory/loop). Reads the hook input from
// stdin, the allow-list path from argv[2]; denies with a reason the model sees.
import { readFileSync, realpathSync } from 'node:fs';
import { resolve, isAbsolute } from 'node:path';
import { isSecretPath } from '../lib/secret-guard.mjs';

const allowFile = process.argv[2];

function norm(p) {
  return p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
}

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

const tool = input.tool_name || '';
if (!['Read', 'Glob', 'Grep'].includes(tool)) process.exit(0);

let allow = [];
try {
  allow = JSON.parse(readFileSync(allowFile, 'utf8'));
} catch {
  process.exit(0);
}

const cwd = input.cwd || process.cwd();
const ti = input.tool_input || {};
const target = tool === 'Read' ? ti.file_path : ti.path;

if (!target) {
  deny(
    `${tool} without a path is a whole-project search. Give a path inside the Context Pack allow-list, or escalate "widen-pack" per UNATTENDED-L3.md section 3.`,
  );
}

const full = isAbsolute(target) ? target : resolve(cwd, target);
// A symlink is judged by where it leads: the real path must be inside the allow-list too.
const real = (p) => {
  try {
    return realpathSync(p);
  } catch {
    return p;
  }
};
const inside = (p) => {
  const abs = norm(p);
  return allow.some((a) => [norm(a), norm(real(a))].some((n) => abs === n || abs.startsWith(n + '/')));
};
const ok = inside(full) && inside(real(full));

if (isSecretPath(full) || isSecretPath(real(full))) {
  deny(
    `${target} holds credentials: a session never reads them, inside the allow-list or not (docs/security.md). Do not read it through Bash either; if the task needs a secret, escalate.`,
  );
}
if (!ok) {
  deny(
    `Path outside the Context Pack allow-list: ${target}. Stay inside the pack; if this file is genuinely needed, escalate "widen-pack" with the exact path (UNATTENDED-L3.md section 3). Do not read it through Bash.`,
  );
}

process.exit(0);
