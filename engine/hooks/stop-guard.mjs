// Stop hook: refuses to let a driver-started session end without the
// LOOP-RESULT block (UNATTENDED-L3.md section 4). Exit 2 blocks the stop and
// hands the reason on stderr back to the model. Allows the stop on the second
// attempt so a stuck session cannot loop forever; the driver then treats the
// missing block as FAILED.
import { readFileSync } from 'node:fs';

let input = {};
try {
  input = JSON.parse(readFileSync(0, 'utf8') || '{}');
} catch {
  process.exit(0);
}

const last = String(input.last_assistant_message || '');
if (/```LOOP-RESULT[\s\S]*?```/.test(last)) process.exit(0);
if (input.stop_hook_active) process.exit(0);

process.stderr.write(
  'This is an L3 unattended session: nobody will answer. Do not stop here. ' +
    'If you are waiting on a decision, write the escalation block to the active file and end with status NEEDS_DECISION. ' +
    'Otherwise continue the pipeline until DONE, PARTIAL or BLOCKED. ' +
    'Your final message must end with the ```LOOP-RESULT fenced JSON block from UNATTENDED-L3.md section 4.',
);
process.exit(2);
