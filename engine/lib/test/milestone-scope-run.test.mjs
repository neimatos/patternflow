// A milestone, freeze or order note written in the TODO applies only to the tasks it names:
// the rule reaches the Sr. PE through the real driver and stays in the policy.
import './develop-base.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { TEMPLATE as KIT, MODULES, makeSandbox, runDriver } from './sandbox.mjs';

// Program header with a freeze, like the real TODO, and a task it does not name.
const TODO_TEXT = `# TODO

## PLATFORM BRANDS PROGRAM (owner, 2026-10-28)

- **Order:** phase 1 then phase 2. **No Shop work before phase 2 is merged.**
- **Freeze** (owner, 2026-10-29): **no other task runs until the security fixes and the Seller model are done.**
- **Milestone:** \`seller-model\` holds phases 1 and 2; it runs first.

## BACKLOG

### [T-MENU-001] Menu thing
- type: fix | priority: 4
- surface: tenant-panel | repo: frontend
`;

// Bootstrap answers READY; the plan prompt is recorded and the Sr. PE says there is no task.
const CLAUDE = String.raw`
const fs = require('node:fs');
let input = '';
process.stdin.on('data', (d) => (input += d));
process.stdin.on('end', () => {
  const reply = (t) =>
    process.stdout.write(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: t, session_id: 'stub-srpe', total_cost_usd: 0.01 }));
  if (!/Plan the next unit of work/.test(input)) return reply('READY');
  fs.appendFileSync(process.env.STUB_PLANS, input);
  reply('` + "```" + String.raw`LOOP-PLAN\n{"done":true,"notes":"x"}\n` + "```" + String.raw`');
});
`;

test('the plan prompt tells the Sr. PE that a TODO milestone or freeze binds only the tasks it names', { skip: !MODULES }, () => {
  const s = makeSandbox({ withTarget: true, claude: CLAUDE, todo: TODO_TEXT });
  try {
    const plans = join(s.dir, 'plans.log');
    const r = runDriver(s, ['--once'], { STUB_PLANS: plans });
    assert.equal(r.code, 0, r.out);
    assert.ok(existsSync(plans), 'the Sr. PE was asked to plan');
    const prompt = readFileSync(plans, 'utf8');
    assert.match(prompt, /A milestone, freeze, phase or order note written in TODO\.md/);
    assert.match(prompt, /binds only the tasks it names or lists/);
    assert.match(prompt, /never blocks, delays or reorders a task outside it/);
    assert.match(prompt, /"no other task runs until \.\.\." does not apply to the tasks it does not name/);
    // the rule comes next to the skipped list, not in place of it
    assert.match(prompt, /never chosen\./);
  } finally {
    rmSync(s.dir, { recursive: true, force: true });
  }
});

test('the decision policy carries the same rule', () => {
  const policy = readFileSync(join(KIT, 'docs/00-product/DECISION-POLICY.md'), 'utf8');
  assert.match(policy, /\*\*A milestone written in TODO\.md binds only its own tasks\.?\*\*/);
  assert.match(policy, /is void\s+for\s+the\s+tasks\s+it\s+does\s+not\s+name/);
});
