// Task bound to a develop-<name> only runs with the same --target-base-branch: the real driver,
// real git repos and a fake `claude` that plays the Sr. PE.
import './develop-base.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { MODULES, claudeCalls, journalFiles, makeSandbox, runDriver } from './sandbox.mjs';

const TODO_TEXT = `# TODO

## BACKLOG

### [T-SELLER-001] Seller schema
- type: feature | priority: 1
- surface: seller-model | repo: backend | branch: \`develop-seller\` (never \`develop\`)

### [T-STORE-001] Shop start
- type: feature | priority: 2
- surface: store | repo: backend | branch: \`develop-store\` (never \`develop\`)

### [T-SEC-010] Medium findings
- type: fix | priority: 3
- surface: security | repo: backend | branch: own fix branch from \`develop\`, merged into \`develop\` and then into \`develop-seller\`

### [T-MENU-001] Menu thing
- type: fix | priority: 4
- surface: tenant-panel | repo: frontend
`;

// STUB_PLAN: done | bound-then-done | stubborn. Bootstrap answers READY; each plan is recorded.
const CLAUDE = String.raw`
const fs = require('node:fs');
let input = '';
process.stdin.on('data', (d) => (input += d));
process.stdin.on('end', () => {
  const reply = (text) =>
    process.stdout.write(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: text, session_id: 'stub-srpe', total_cost_usd: 0.01 }));
  if (!/Plan the next unit of work/.test(input)) return reply('READY');
  fs.appendFileSync(process.env.STUB_PLANS, input + '\n=====END=====\n');
  const n = fs.readFileSync(process.env.STUB_PLANS, 'utf8').split('=====END=====').length - 1;
  const block = (o) => '` + "```" + String.raw`LOOP-PLAN\n' + JSON.stringify(o) + '\n` + "```" + String.raw`';
  const bound = { task: 'T-SELLER-001', pipeline: 'feature-evolution-pipeline', subtasks: [], allow: [], lane: 'novel' };
  const mode = process.env.STUB_PLAN || 'done';
  if (mode === 'stubborn' || (mode === 'bound-then-done' && n === 1)) return reply(block(bound));
  reply(block({ done: true, notes: 'nothing eligible' }));
});
`;

function setup() {
  const s = makeSandbox({ withTarget: true, claude: CLAUDE, todo: TODO_TEXT });
  s.plans = join(s.dir, 'plans.log');
  return s;
}
const env = (s, mode) => ({ STUB_PLAN: mode, STUB_PLANS: s.plans });
// The prompt's phrase about ineligible tasks: the rest of the prompt carries real data from the copied kit
// (lane-stats, owner decisions) that cite T-SELLER-001 and say nothing about eligibility.
const notEligible = (prompt) => /Not eligible in this run[^\n]*/.exec(prompt)?.[0] ?? '';
const planPrompts = (s) =>
  existsSync(s.plans) ? readFileSync(s.plans, 'utf8').split('=====END=====').filter((x) => x.trim()) : [];

test('a default run tells the Sr. PE which tasks are not eligible, and only those', { skip: !MODULES }, () => {
  const s = setup();
  try {
    const r = runDriver(s, ['--once'], env(s, 'done'));
    assert.equal(r.code, 0, r.out);
    const [prompt] = planPrompts(s);
    assert.match(prompt, /Not eligible in this run, whatever their priority: T-SELLER-001 \(develop-seller\), T-STORE-001 \(develop-store\)\./);
    assert.match(prompt, /carries no --target-base-branch: never choose or plan them/);
    assert.doesNotMatch(notEligible(prompt), /T-SEC-010 \(/, 'a task that starts from develop stays eligible');
    assert.doesNotMatch(notEligible(prompt), /T-MENU-001 \(/, 'an unbound task stays eligible');
    assert.match(r.journal, /has no eligible task/);
  } finally {
    rmSync(s.dir, { recursive: true, force: true });
  }
});

test('a plan for a bound task is dropped and the Sr. PE plans again; no session starts for it', { skip: !MODULES }, () => {
  const s = setup();
  try {
    const r = runDriver(s, ['--once'], env(s, 'bound-then-done'));
    assert.equal(r.code, 0, r.out);
    assert.match(r.journal, /\[base\] T-SELLER-001 ignored: its entry is bound to develop-seller, this run has base develop/);
    assert.equal(planPrompts(s).length, 2, 'planned again after the drop');
    assert.equal(claudeCalls(s), 3, 'bootstrap and two plans, no task session');
    assert.doesNotMatch(r.journal, /plan -> T-SELLER-001/, 'the dropped plan never became a task');
    const state = JSON.parse(readFileSync(join(s.fe.work, '.patternflow-ai-factory/loop/state/state.json'), 'utf8'));
    assert.equal(state.tasks['T-SELLER-001']?.plan, undefined);
  } finally {
    rmSync(s.dir, { recursive: true, force: true });
  }
});

test('a Sr. PE that keeps choosing the bound task stops the run', { skip: !MODULES }, () => {
  const s = setup();
  try {
    const r = runDriver(s, ['--once'], env(s, 'stubborn'));
    assert.equal(r.code, 0, r.out);
    assert.match(r.journal, /stopping: the Sr\. PE keeps choosing T-SELLER-001, bound to develop-seller/);
    assert.equal(claudeCalls(s), 3, 'bootstrap and two plans, then the driver stops');
  } finally {
    rmSync(s.dir, { recursive: true, force: true });
  }
});

test('with the flag the run ignores what is bound to another milestone, not its own', { skip: !MODULES }, () => {
  const s = setup();
  try {
    const r = runDriver(s, ['--target-base-branch', 'develop-seller', '--once'], env(s, 'done'));
    assert.equal(r.code, 0, r.out);
    const [prompt] = planPrompts(s);
    assert.match(prompt, /Not eligible in this run, whatever their priority: T-STORE-001 \(develop-store\)\./);
    assert.doesNotMatch(notEligible(prompt), /T-SELLER-001 \(/, 'its own task is eligible');
    assert.match(prompt, /has --target-base-branch develop-seller: never choose or plan them/);
  } finally {
    rmSync(s.dir, { recursive: true, force: true });
  }
});

test('--task for a bound task is refused with the flag to use; with the flag it is accepted', { skip: !MODULES }, () => {
  const s = setup();
  try {
    const refused = runDriver(s, ['--task', 'T-SELLER-001'], env(s, 'done'));
    assert.equal(refused.code, 2, refused.out);
    assert.match(refused.out, /--task T-SELLER-001: its entry is bound to develop-seller; run it with --target-base-branch develop-seller/);
    assert.equal(claudeCalls(s), 0);
    assert.equal(journalFiles(s), '', 'nothing ran, no journal');

    const wrong = runDriver(s, ['--target-base-branch', 'develop-store', '--task', 'T-SELLER-001'], env(s, 'done'));
    assert.equal(wrong.code, 2, wrong.out);
    assert.match(wrong.out, /\(this run has develop-store\)/);

    const ok = runDriver(s, ['--target-base-branch', 'develop-seller', '--task', 'T-SELLER-001'], env(s, 'done'));
    assert.equal(ok.code, 0, ok.out);
    assert.match(planPrompts(s)[0], /The owner asked for task T-SELLER-001 specifically/);
  } finally {
    rmSync(s.dir, { recursive: true, force: true });
  }
});

test('an unbound task and a develop-based one are never refused', { skip: !MODULES }, () => {
  const s = setup();
  try {
    for (const id of ['T-MENU-001', 'T-SEC-010', 'T-NOT-IN-TODO']) {
      const r = runDriver(s, ['--task', id], env(s, 'done'));
      assert.equal(r.code, 0, `${id}: ${r.out}`);
    }
  } finally {
    rmSync(s.dir, { recursive: true, force: true });
  }
});

test('a bound task left in flight by an earlier run is not resumed by a default run', { skip: !MODULES }, () => {
  const s = setup();
  try {
    const dir = join(s.fe.work, '.patternflow-ai-factory/loop/state');
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, 'state.json'),
      JSON.stringify({
        srpeSessionId: null,
        runs: 0,
        spentUsd: 0,
        milestones: {},
        milestoneReached: null,
        tasks: {
          'T-SELLER-001': {
            attempts: 1,
            base: 'develop-seller',
            plan: { task: 'T-SELLER-001', pipeline: 'feature-evolution-pipeline', subtasks: [], allow: [], lane: 'novel' },
            sessions: { 'T-SELLER-001@novel': { status: 'RUNNING', sessionId: 'old-session' } },
          },
        },
      })
    );
    const r = runDriver(s, ['--once'], env(s, 'done'));
    assert.equal(r.code, 0, r.out);
    assert.doesNotMatch(r.journal, /plan reused for T-SELLER-001/);
    assert.equal(planPrompts(s).length, 1, 'the Sr. PE planned instead of resuming it');
    const state = JSON.parse(readFileSync(join(dir, 'state.json'), 'utf8'));
    assert.equal(state.tasks['T-SELLER-001'].sessions['T-SELLER-001@novel'].status, 'RUNNING', 'left exactly as it was');
  } finally {
    rmSync(s.dir, { recursive: true, force: true });
  }
});
