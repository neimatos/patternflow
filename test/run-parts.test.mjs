// The driver's modules in engine/run/, one at a time: each reads and changes the run only
// through the ctx it is bound to, so a plain object stands in for the driver here.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as control from '../engine/run/control.mjs';
import * as lanes from '../engine/run/lanes.mjs';
import * as branches from '../engine/run/branches.mjs';
import * as publish from '../engine/run/publish.mjs';

test('control: every command changes the run through ctx, and each file is consumed', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pf-control-'));
  try {
    const events = [];
    const saved = [];
    const approved = [];
    const ctx = {
      controlDir: dir,
      emit: (kind, payload) => events.push([kind, payload]),
      state: { tasks: { 'T-1': { attempts: 2 } }, milestones: {}, milestoneReached: 'm1' },
      cfg: { caps: {} },
      saveState: () => saved.push(true),
      now: () => '2026-12-01 10:00:00',
      markMilestoneApproved: (m, at) => approved.push([m, at]),
      current: null,
      GATE_WAIT: null,
      PAUSED: false,
      SKIP_TASK: null,
      FORCED_TASK: null,
      ABORT_GATE_WAIT: false,
    };
    control.bindRun(ctx);
    const cmds = [
      { cmd: 'pause' },
      { cmd: 'skip', task: 'T-9' },
      { cmd: 'retry', task: 'T-1' },
      { cmd: 'set_cap', scope: 'run', key: 'runBudgetUsd', value: 5 },
      { cmd: 'approve', milestone: 'm1' },
      { cmd: 'start_task', task: 'T-4' },
      { cmd: 'kill' },
      { cmd: 'nonsense' },
    ];
    cmds.forEach((c, i) => writeFileSync(join(dir, `${1000 + i}-${c.cmd}-x.json`), JSON.stringify(c)));
    writeFileSync(join(dir, '2000-broken-x.json'), '{ not json');
    control.drainControl();

    assert.equal(ctx.PAUSED, true);
    assert.equal(ctx.SKIP_TASK, 'T-9');
    assert.equal(ctx.state.tasks['T-1'].attempts, 0);
    assert.equal(ctx.cfg.caps.runBudgetUsd, 5);
    assert.deepEqual(approved, [['m1', '2026-12-01 10:00:00']]);
    assert.equal(ctx.state.milestoneReached, null);
    assert.equal(ctx.state.doneArchivePending, 'm1');
    assert.equal(ctx.FORCED_TASK, 'T-4');
    const rejected = events.filter(([k]) => k === 'control.rejected').map(([, p]) => p.reason || p.cmd);
    assert.deepEqual(rejected, ['no active session', 'unknown command', rejected[2]]);
    assert.match(rejected[2], /^parse:/);
    assert.deepEqual(readdirSync(dir), [], 'every command file is consumed');

    // a kill while the run waits at a lane gate ends the wait
    ctx.GATE_WAIT = 'T-3';
    writeFileSync(join(dir, '3000-kill-x.json'), JSON.stringify({ cmd: 'kill' }));
    control.drainControl();
    assert.equal(ctx.ABORT_GATE_WAIT, true);

    // no control folder: nothing happens
    rmSync(dir, { recursive: true, force: true });
    control.drainControl();
    assert.ok(!existsSync(dir));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('lanes: slots of a pattern, the lane cost reference, and the routing kept in the state', () => {
  const registry = { entries: { users_list: { repo: 'app' } } };
  lanes.bindRun({
    factory: { lanes: { pattern: { reference_seed: { usd: 2, minutes: 45 } } }, verify: { scoped: { template: '' } } },
    LINT_NEW: 'patternflow lint-new',
    unitsBrief: (units) => (units || []).map(({ entry, ...u }) => u),
    loadRegistry: () => registry,
    registryEntry: (reg, key) => reg.entries[key] || null,
    unitsFromEntry: (key, entry) => (entry ? [{ repo: 'app', key, entry }] : []),
  });
  assert.equal(lanes.expandSlots('src/<ctx>/<name>/<field>.ts', { entity: 'orders', field: 'status' }), 'src/tenant/orders/status.ts');
  assert.equal(lanes.expandSlots('<ctx>', { route: '/companies' }), 'super');
  assert.equal(lanes.expandSlots('<other>', {}), '<other>', 'an unknown slot stays visible');
  assert.deepEqual(lanes.referenceSeed('pattern'), { usd: 2, minutes: 45 });
  assert.deepEqual(lanes.referenceSeed('novel'), { usd: null, minutes: null });
  assert.equal(lanes.scopedVerify(), 'patternflow lint-new .');

  const saved = lanes.routedForState({ lane: 'pattern', exemplar: 'users_list', units: [{ repo: 'app', key: 'users_list', entry: {} }] });
  assert.deepEqual(saved.units, [{ repo: 'app', key: 'users_list' }], 'the state keeps no registry entry');
  const back = lanes.routedFromState(saved);
  assert.equal(back.lane, 'pattern');
  assert.ok(back.entry && back.units[0].entry, 'entries are read again from the registry');
  // the exemplar left the registry: the task falls back to novel
  assert.equal(lanes.routedFromState({ ...saved, exemplar: 'gone', units: [] }).lane, 'novel');
});

test('branches and publish: branch slugs and the CI variables of a publisher', () => {
  assert.equal(branches.slug('Orders list: filters & export (v2)'), 'orders-list-filters-export-v2');
  assert.equal(branches.slug(''), '');
  assert.ok(branches.slug('a '.repeat(40)).length <= 40);
  publish.bindRun({ factory: {} });
  assert.deepEqual(publish.ciEnv(null), {});
  const env = publish.ciEnv({ tier: 2, workspaces: ['app', 'api'], reason: 'business logic' });
  assert.equal(env.FACTORY_CI_TIER, '2');
  assert.equal(env.FACTORY_CI_WORKSPACES, 'app,api');
  assert.equal(env.FACTORY_CI_REASON, 'business logic');
  assert.match(env.FACTORY_CI_LABELS, /2/);
});

test('every module of the driver loads alone and binds to a context', async () => {
  const dir = join(import.meta.dirname, '..', 'engine', 'run');
  const stateful = ['adhoc', 'branches', 'control', 'execute', 'lane-gate', 'lanes', 'planning', 'publish', 'sessions', 'task'];
  for (const name of stateful) {
    const m = await import(join(dir, `${name}.mjs`));
    assert.equal(typeof m.bindRun, 'function', name);
    assert.ok(Object.keys(m).length > 1, `${name} exports its functions`);
  }
});
