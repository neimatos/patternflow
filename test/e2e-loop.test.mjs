// The whole loop end to end, without a model: the real driver, real git repositories, and
// a stand-in CLI that plays the Sr. PE and the task sessions. One backlog goes through the
// three lanes, the lane gate, a milestone and its approval; the run is then read back the
// way the dashboard reads it, and every event is checked against the schema.
import '../engine/lib/test/develop-base.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DONE, ENGINE, ENV, g, makeSandbox, runDriver } from '../engine/lib/test/sandbox.mjs';
import { loadSchema, validate } from '../engine/lib/schema.mjs';
import * as ops from '../bin/ops.mjs';

const KIT = '.patternflow-ai-factory';
const TODO_TEXT = `# TODO

## BACKLOG

### [T-1] Rename the order status labels
- type: chore | priority: 1
- surface: tenant-panel | repo: frontend

### [T-2] Orders list like the users list
- type: feature | priority: 2
- surface: tenant-panel | repo: frontend

### [T-3] Order timeline with a new chart
- type: feature | priority: 3
- surface: tenant-panel | repo: frontend
`;

// The stand-in CLI. Planning: the next task not in DONE, with its lane; then the milestone;
// after the approval, done. A task session: one file of work, the DONE entry, merged into
// develop, then LOOP-RESULT DONE, as a real session closes a task.
const CLI = String.raw`
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');
let input = '';
process.stdin.on('data', (d) => (input += d));
process.stdin.on('end', () => {
  const fence = '` + '```' + String.raw`';
  const reply = (text, sid) =>
    process.stdout.write(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: text, session_id: sid, total_cost_usd: 0.02, usage: { input_tokens: 1000, output_tokens: 100 } }));
  const block = (name, o) => fence + name + '\n' + JSON.stringify(o) + '\n' + fence;
  const fe = process.env.FACTORY_FRONTEND_ROOT;
  const git = (...a) => execFileSync('git', ['-C', fe, ...a], { encoding: 'utf8', stdio: 'pipe' }).trim();
  fs.appendFileSync(process.env.STUB_LOG, input.slice(0, 200).replace(/\n/g, ' ') + '\n');
  if (/Plan the next unit of work/.test(input)) {
    const done = fs.readFileSync(fe + '/` + DONE + String.raw`', 'utf8');
    const plans = [
      { task: 'T-1', lane: 'mechanical' },
      { task: 'T-2', lane: 'pattern', exemplar: 'users_list', units: [{ repo: 'frontend', unit: 'list page', match: 'lookup', key: 'users_list', path: null }], delta: { entity: 'order' } },
      { task: 'T-3', lane: 'novel', units: [{ repo: 'frontend', unit: 'timeline chart', match: 'none', key: null, path: null }], lane_analysis: 'no chart exists' },
    ];
    const next = plans.find((p) => !done.includes('[' + p.task + ']'));
    const base = { done: false, milestone: null, pipeline: 'feature-completion-pipeline', subtasks: [], allow: [], notes: 'n', units: [], delta: {}, standards: [], lane_rationale: 'stub', files_new: 1, files_modified: 0, files_estimate: 1, lane_checks: { new_ux_pattern: false, new_rbac_namespace: false, new_tenant_setting: false, sensitive: [], sensitive_without_analogue: [], mid_flight: false, doc_only: false }, lane_analysis: null, exemplar: null };
    if (next) return reply(block('LOOP-PLAN', { ...base, ...next }), 'srpe');
    if (/milestones already approved by the owner: tenant-panel/.test(input)) return reply(block('LOOP-PLAN', { ...base, done: true, task: null, lane: null }), 'srpe');
    fs.writeFileSync(fe + '/` + KIT + String.raw`/loop/journal/MILESTONE-tenant-panel.md', '# Milestone tenant-panel\n\n- T-1, T-2, T-3 closed\n');
    return reply(block('LOOP-PLAN', { ...base, milestone: 'tenant-panel', task: null, lane: null }), 'srpe');
  }
  const id = (/(?:Task |task: |for task )(T-\d+)/.exec(input) || [])[1];
  if (!id) return reply('READY', 'srpe');
  const branch = git('symbolic-ref', '--short', 'HEAD');
  fs.mkdirSync(fe + '/src', { recursive: true });
  fs.writeFileSync(fe + '/src/' + id + '.txt', 'work of ' + id + '\n');
  fs.appendFileSync(fe + '/` + DONE + String.raw`', '### [' + id + '] closed\n- completed: today\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'feat: ' + id);
  git('checkout', '-q', 'develop');
  git('merge', '-q', '--no-ff', '-m', 'merge ' + id, branch);
  reply(block('LOOP-RESULT', { task: id, subtask: null, status: 'DONE', phase: 'close', summary: id + ' done', commits: [] }), 'sess-' + id);
});
`;

function setup() {
  const s = makeSandbox({ withTarget: false, claude: CLI, todo: TODO_TEXT });
  s.log = join(s.dir, 'calls.log');
  // one milestone, and a certified pattern in the registry for the pattern lane
  const cfgPath = join(s.fe.work, KIT, 'loop', 'loop.config.json');
  const cfg = JSON.parse(readFileSync(cfgPath, 'utf8'));
  cfg.milestones = ['tenant-panel'];
  writeFileSync(cfgPath, JSON.stringify(cfg, null, 2));
  mkdirSync(join(s.fe.work, KIT, 'templates'), { recursive: true });
  writeFileSync(
    join(s.fe.work, KIT, 'templates', 'features.json'),
    JSON.stringify({ users_list: { kind: 'page', repo: 'frontend', status: 'certified', description: 'Users list', exemplar: { frontend: 'code.txt' }, instances: { frontend: ['code.txt'] }, files: { frontend: ['code.txt'] }, slots: [], verify: { frontend: 'true' }, docs: [], pairs: [], notes: [] } }, null, 2)
  );
  g(s.fe.work, 'add', '-A');
  g(s.fe.work, 'commit', '-q', '-m', 'kit: registry and milestone');
  g(s.fe.work, 'push', '-q', 'origin', 'develop');
  return s;
}

const env = (s) => ({ STUB_LOG: s.log, FACTORY_LANE_GATE_EXIT: '1' });
const onDevelop = (s, file) => g(s.fe.work, 'show', `develop:${file}`);

test('end to end: three lanes, the lane gate, a milestone and its approval, read back as the dashboard reads it', () => {
  const s = setup();
  try {
    // Run 1: the Sr. PE plans; mechanical and pattern run unattended; novel stops at the gate.
    const r1 = runDriver(s, [], env(s));
    assert.match(r1.out, /LANE GATE PENDING T-3/, r1.out);
    const done1 = onDevelop(s, DONE);
    assert.match(done1, /\[T-1\] closed/);
    assert.match(done1, /\[T-2\] closed/);
    assert.doesNotMatch(done1, /\[T-3\]/, 'the novel task did not start before the owner');
    assert.equal(onDevelop(s, 'src/T-2.txt'), 'work of T-2');
    assert.ok(existsSync(join(s.fe.work, KIT, 'loop', 'gates', 'T-3.lane.md')), 'the gate report is written');

    // The owner confirms the lane.
    execFileSync('node', [join(ENGINE, 'gate-answer.mjs'), 'T-3', 'confirmed'], { cwd: s.fe.work, env: ENV, stdio: 'pipe' });

    // Run 2: the novel task runs; then the milestone is reached and the loop stops.
    const r2 = runDriver(s, [], env(s));
    assert.equal(r2.code, 0, r2.out);
    assert.match(onDevelop(s, DONE), /\[T-3\] closed/);
    assert.match(r2.journal, /milestone/i);
    const state = JSON.parse(readFileSync(join(s.fe.work, KIT, 'loop', 'state', 'state.json'), 'utf8'));
    assert.equal(state.milestoneReached, 'tenant-panel');

    // Run 3: the owner approves the milestone; the Sr. PE reports the program complete.
    const r3 = runDriver(s, ['--approve', 'tenant-panel'], env(s));
    assert.equal(r3.code, 0, r3.out);
    assert.match(r3.journal, /owner approved milestone tenant-panel/);
    assert.match(r3.journal, /program is complete/);
    assert.match(readFileSync(join(s.fe.work, KIT, 'loop', 'journal', 'MILESTONE-tenant-panel.md'), 'utf8'), /Status: approved/);

    // Every event of every run matches the schema.
    const jdir = join(s.fe.work, KIT, 'loop', 'journal');
    const events = readdirSync(jdir)
      .filter((f) => f.endsWith('.ndjson'))
      .flatMap((f) => readFileSync(join(jdir, f), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)));
    const schema = loadSchema('event');
    for (const e of events) assert.deepEqual(validate(e, schema), [], JSON.stringify(e));

    // Read back as the dashboard does: each task with its lane and status.
    const timeline = ops.phaseTimeline(events);
    const byTask = Object.fromEntries(timeline.tasks.map((t) => [t.task, [t.lane, String(t.status).toLowerCase()]]));
    assert.deepEqual(byTask, { 'T-1': ['mechanical', 'done'], 'T-2': ['pattern', 'done'], 'T-3': ['novel', 'done'] });
    const kinds = new Set(events.map((e) => e.kind));
    for (const k of ['run.started', 'router.classified', 'gate.hit', 'gate.passed', 'session.start', 'session.end', 'task.completed', 'run.completed'])
      assert.ok(kinds.has(k), `event ${k} was written`);
  } finally {
    rmSync(s.dir, { recursive: true, force: true });
  }
});

test('a lane gate with no answer stops the run after --lane-gate-timeout, with the gate still pending', () => {
  const s = setup();
  try {
    const cfgPath = join(s.fe.work, KIT, 'loop', 'loop.config.json');
    const cfg = JSON.parse(readFileSync(cfgPath, 'utf8'));
    cfg.decisions.laneRouter = { ...cfg.decisions.laneRouter, gatePollSeconds: 1, gateConsole: false };
    writeFileSync(cfgPath, JSON.stringify(cfg, null, 2));
    const started = Date.now();
    // about 1.2 s: the run waits, finds no answer by the deadline, and stops
    const r = runDriver(s, ['--lane-gate-timeout', '0.02'], { STUB_LOG: s.log });
    assert.ok(Date.now() - started < 60000);
    assert.match(r.journal, /LANE GATE T-3: no valid answer within 0\.02 min; stopping with the gate pending/);
    assert.match(r.out, /lane gate for T-3 still pending \(no valid answer within 0\.02 min\)/);
    assert.ok(existsSync(join(s.fe.work, KIT, 'loop', 'gates', 'T-3.lane.md')), 'the report stays for the owner');
    assert.doesNotMatch(onDevelop(s, DONE), /\[T-3\]/, 'the novel task did not start');
    // a timeout that is not a positive number is refused before anything runs
    const bad = runDriver(s, ['--lane-gate-timeout', '0'], { STUB_LOG: s.log });
    assert.notEqual(bad.code, 0);
  } finally {
    rmSync(s.dir, { recursive: true, force: true });
  }
});
