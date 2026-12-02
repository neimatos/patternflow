// The benchmark: numbers from the event ledgers, with no task names in them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { benchmark, benchmarkMarkdown } from '../engine/lib/benchmark.mjs';

const ev = (ts, kind, payload = {}, sessionId = null) => ({ ts: `2026-11-0${ts}`, kind, sessionId, payload });

const runs = [
  {
    runId: '2026-11-01-run-1',
    events: [
      ev('1T08:00:00Z', 'run.started'),
      ev('1T08:00:01Z', 'session.start', { role: 'srpe:plan', provider: 'claude', model: 'opus' }, 'srpe'),
      ev('1T08:01:00Z', 'session.end', { status: 'COMPLETED', costDelta: 0.5, minutes: 1, tokensIn: 100, tokensOut: 50 }, 'srpe'),
      ev('1T08:01:01Z', 'session.start', { role: 'task', provider: 'claude', model: 'haiku' }, 't1'),
      ev('1T08:05:00Z', 'session.tool', { tool: 'Edit', phase: 'pre' }, 't1'),
      ev('1T08:05:01Z', 'session.tool', { tool: 'Edit', phase: 'post' }, 't1'),
      ev('1T08:06:00Z', 'session.end', { status: 'COMPLETED', costDelta: 0.1, minutes: 5, tokensIn: 10, tokensOut: 5 }, 't1'),
      ev('1T08:06:01Z', 'verify.completed', { task: 'SECRET-TASK-1', status: 'pass' }),
      ev('1T08:06:02Z', 'task.completed', { task: 'SECRET-TASK-1', status: 'done', lane: 'mechanical', usd: 0.1, minutes: 5 }),
      ev('1T10:30:00Z', 'run.completed', { status: 'ok' }),
    ],
  },
  {
    runId: '2026-11-02-run-2',
    events: [
      ev('2T08:00:00Z', 'run.started'),
      ev('2T08:01:00Z', 'session.end', { status: 'COMPLETED', costDelta: 2, minutes: 30, usageLimited: true }, 'x'),
      ev('2T08:30:00Z', 'task.completed', { task: 'SECRET-TASK-2', status: 'done', lane: 'novel', usd: 2, minutes: 30, fallbackFrom: 'pattern' }),
      ev('2T08:31:00Z', 'gate.hit', { task: 'SECRET-TASK-3', gate: 'lane' }),
      ev('2T08:32:00Z', 'gate.hit', { task: 'SECRET-TASK-3', gate: 'decision' }),
      ev('2T08:33:00Z', 'decision.resolved', { task: 'SECRET-TASK-3', status: 'parked' }),
      ev('2T08:34:00Z', 'run.stopped', { reason: 'lane gate pending: SECRET-TASK-3' }),
    ],
  },
];

test('the benchmark counts tasks, cost, time, gates and the longest unattended run', () => {
  const b = benchmark(runs);
  assert.deepEqual(b.period, { from: '2026-11-01', to: '2026-11-02' });
  assert.equal(b.runs, 2);
  assert.deepEqual(b.tasks, { closed: 2, parked: 0, failed: 0, fellBackToNovel: 1 });
  assert.equal(b.lanes.mechanical.tasks, 1);
  assert.equal(b.lanes.novel.usd.median, 2);
  assert.equal(b.sessions.usd, 2.6);
  assert.equal(b.sessions.planningUsd, 0.5);
  assert.equal(b.sessions.usageLimited, 1);
  assert.equal(b.usdPerClosedTask, 1.3);
  assert.deepEqual(b.gates, { lane: 1, decisions: 1, decided: 0, parked: 1, milestones: 0 });
  assert.deepEqual(b.verify, { pass: 1, fail: 0 });
  assert.equal(b.toolCalls, 1, 'a tool call counts once, not pre and post');
  assert.deepEqual(b.longestUnattendedRun, { minutes: 150, tasksClosed: 1 }, 'the run that stopped at a gate is not unattended');
  assert.deepEqual(b.providers, { 'claude opus': 1, 'claude haiku': 1 });
  assert.equal(benchmark(runs, { since: '2026-11-02' }).runs, 1);
});

test('the published text has the numbers and none of the task names', () => {
  const md = benchmarkMarkdown(benchmark(runs), { project: 'shop' });
  assert.match(md, /## Benchmark: shop/);
  assert.match(md, /\| Tasks closed \| 2 \(1 fell back to `novel`\) \|/);
  assert.match(md, /\| Longest run with no stop for the owner \| 2\.5 h, 1 task\(s\) closed \|/);
  assert.doesNotMatch(md, /SECRET/);
  assert.doesNotMatch(JSON.stringify(benchmark(runs)), /SECRET/);
  assert.match(benchmarkMarkdown(benchmark([])), /0 run\(s\)/);
});

test('lane calibration: Jev and the Sr. PE against the owner, per band of 25 answers, no task in the text', async () => {
  const { calibrationBands } = await import('../engine/lib/benchmark.mjs');
  const lanes = ['novel', 'pattern', 'mechanical'];
  // 60 answers: Jev matches the owner on every 2nd case of the first 25, then on 4 of every 5
  const cases = Array.from({ length: 60 }, (_, i) => ({
    task: `HIDDEN-${i}`,
    reasoning: 'HIDDEN reason',
    ownerLane: lanes[i % 3],
    proposed: i % 3 === 0 ? lanes[i % 3] : 'novel',
    moduleVerdict: i === 0 ? null : (i < 25 ? i % 2 === 0 : i % 5 !== 0) ? lanes[i % 3] : 'pattern',
    resolvedAt: `2026-11-${String(1 + Math.floor(i / 3)).padStart(2, '0')}T0${i % 3}:00:00Z`,
  }));
  cases.push({ ownerLane: 'novel', excluded: true, resolvedAt: '2026-12-31' });
  const c = calibrationBands(cases);
  assert.equal(c.labelled, 60);
  assert.deepEqual(c.bands.map((x) => [x.cases, x.complete]), [['1-25', true], ['26-50', true], ['51-60', false]]);
  assert.equal(c.bands[0].jev.n, 24, 'a case with no Jev verdict is not counted for Jev');
  assert.ok(c.bands[1].jev.rate > c.bands[0].jev.rate, 'calibration shows as a higher rate in the later band');
  assert.equal(c.bands[2].cumulative.cases, 60);

  const md = benchmarkMarkdown(benchmark(runs, { cases }), { project: 'shop' });
  assert.match(md, /### Lane calibration: Jev and the Sr\. PE against the owner/);
  assert.match(md, /\| 1-25 \| \d+ % \(\d+ of 24\) \|/);
  assert.match(md, /\| 51-60 \(so far\) \|/);
  assert.doesNotMatch(md, /HIDDEN/);
  assert.doesNotMatch(benchmarkMarkdown(benchmark(runs)), /Lane calibration/, 'no cases given, no section');
});
