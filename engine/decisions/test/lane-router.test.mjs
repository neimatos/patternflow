// Tests of the lane-router module (.patternflow-ai-factory/loop/decisions): real SDK with fetch
// replaced by a stub, store and cases in a temp directory, no network call.
// Run: node --test .patternflow-ai-factory/loop/decisions/
import '../../lib/test/develop-base.mjs';
import { test, describe, before } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, existsSync, readFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as zlib from 'node:zlib';
import * as lr from '../lane-router.mjs';
import { ask, decisionsAvailable } from '../client.mjs';
import { writeGate, readGateAnswer, closeGate, gatePaths } from '../gate.mjs';
import { loadStore, storePath, readCase } from '../store.mjs';

delete process.env.TYPESAFE_API_KEY;
// The SDK is an optional dependency: without it these tests are skipped, not failed.
const sdk = await import('@typesafe-ai/sdk').catch(() => null);
const { choice, noul, score } = sdk || {};
const B = { choice, noul, score };
const suite = sdk ? describe : (name, fn) => describe.skip(`${name} (needs the optional @typesafe-ai/sdk: npm install)`, fn);
const fresh = () => mkdtempSync(join(tmpdir(), 'lane-router-'));

const registry = {
  crud_page: { kind: 'page', repo: 'frontend', status: 'certified', description: 'CRUD page with table, filters and drawer' },
  be_email_side_effect: { kind: 'extension', repo: 'backend', status: 'forming', description: 'endpoint on an existing module that sends an email' },
};

function mkInput(over = {}) {
  const plan = {
    task: 'T-TEST',
    lane: 'novel',
    lane_rationale: 'unit without analogue: endpoint that sends an email',
    exemplar: null,
    units: [
      { repo: 'frontend', unit: 'row action in an existing CRUD table', match: 'lookup', key: 'crud_page', path: null },
      { repo: 'backend', unit: 'endpoint that sends an email', match: 'none', key: null, path: null },
    ],
    delta: { module: 'users', entity: 'users' },
    standards: ['docs/50-standards/BACKEND.md#endpoints'],
    files_estimate: 8,
    lane_checks: { new_ux_pattern: false, new_rbac_namespace: false, new_tenant_setting: false, sensitive: ['email'], sensitive_without_analogue: ['email'], mid_flight: false, doc_only: false },
    lane_analysis: 'searched ../backend/src for sendMail; closest users.service welcome email lacks the resend trigger',
    ...(over.plan || {}),
  };
  return {
    task: 'T-TEST',
    todo: '### [T-TEST] Resend the welcome email from the users table',
    plan,
    proposed: { lane: plan.lane },
    planText: '# Plan: T-TEST\n\n- pipeline: feature-completion-pipeline\n- lane: novel - unit without analogue\n  - units: backend: endpoint -> none\n  - standards: x\n\n## What completes the module\n- resend action',
    registry,
    maxFiles: { pattern: 15, mechanical: 30 },
    filesEstimate: plan.files_estimate,
    midFlight: false,
    docOnly: false,
    attempts: 0,
    history: { fallbackRate: 0, basis: 'test' },
    canPattern: (units) =>
      units.length && units.every((u) => u.match !== 'none' && u.key && registry[u.key]) ? { lane: 'pattern', units, delta: plan.delta, source: 'srpe' } : null,
    ...(over.input || {}),
  };
}

// Synthetic answer per question type; overrides[qid] = simple value.
function answerFor(qid, q, overrides = {}) {
  const v = overrides[qid];
  if (q.type === 'noul') {
    const dflt = /^risk_.*_covered$/.test(qid) ? 0.9 : /^unit_\d+_fit$/.test(qid) ? 0.9 : 0.05;
    return { type: 'noul', noul: v ?? dflt };
  }
  if (q.type === 'score') {
    const s = v ?? 0;
    const legend = Object.fromEntries(q.criteria.map((c, i) => [String(i), c]));
    const probabilities = Object.fromEntries(q.criteria.map((_, i) => [String(i), i === s ? 0.8 : 0.2 / (q.criteria.length - 1)]));
    return { type: 'score', score: s, confidence: 0.8, legend, probabilities };
  }
  const labels = Object.keys(q.criteria);
  let label;
  let p;
  if (v && typeof v === 'object') ({ label, p } = v);
  else if (qid === 'lane') [label, p] = ['pattern', 0.9];
  else if (/^unit_\d+_registry$/.test(qid)) [label, p] = ['none', 0.9];
  else [label, p] = [labels[0], 0.9];
  const rest = (1 - p) / Math.max(1, labels.length - 1);
  const probabilities = Object.fromEntries(labels.map((l) => [l, l === label ? p : rest]));
  return { type: 'choice', choice: label, confidence: v?.confidence ?? p, probabilities };
}

function answersFor(questions, overrides) {
  return Object.fromEntries(Object.entries(questions).map(([qid, q]) => [qid, answerFor(qid, q, overrides)]));
}

// The request body as the SDK sends it: a JSON string, or bytes, compressed with zstd
// when the runtime has it (SDK 0.7 or later, Node 22.15 or later).
function requestBody(init) {
  if (typeof init.body === 'string') return JSON.parse(init.body);
  const bytes = Buffer.from(init.body);
  const encoding = Object.entries(init.headers || {}).find(([k]) => k.toLowerCase() === 'content-encoding')?.[1];
  return JSON.parse((encoding === 'zstd' ? zlib.zstdDecompressSync(bytes) : bytes).toString('utf8'));
}

// Stand-in fetch: records the body and answers with answersFor.
function stubFetch(overrides = {}, { status = 200, body, drop } = {}) {
  const calls = [];
  const fetch = async (url, init) => {
    const req = requestBody(init);
    calls.push({ url, req, headers: init.headers });
    if (status !== 200)
      return new Response(JSON.stringify(body ?? { error: 'nope' }), { status, headers: { 'content-type': 'application/json' } });
    const answers = answersFor(req.questions, overrides);
    for (const k of drop || []) delete answers[k];
    return new Response(JSON.stringify({ model: req.model, answers, usage: { input_tokens: 1234, output_tokens: 56 } }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };
  return { fetch, calls };
}

function recorder() {
  const events = [];
  const lines = [];
  return { events, lines, emit: (kind, payload) => events.push({ kind, payload }), journal: (l) => lines.push(l) };
}

const cfg = (dir, extra = {}) => ({ model: 'jev-1.13.0', timeoutMs: 2000, maxRetries: 0, totalTimeoutMs: 5000, calibrationDir: dir, ...extra });

// Answers of the pure evaluation, no network.
function evalWith(overrides, input = mkInput(), store = lr.DEFAULT_STORE) {
  const state = lr.buildState(input);
  const qs = lr.allQuestions(state, store, B);
  return lr.evaluate(answersFor(qs, overrides), input, store);
}

suite('request shape', () => {
  test('body carries the pinned model and the expected question ids; state hides the Sr. PE conclusions', async () => {
    const dir = fresh();
    const { fetch, calls } = stubFetch();
    const r = recorder();
    const d = await lr.decideLane(mkInput(), { ...r, mode: 'autonomous', config: cfg(dir), client: { apiKey: 'test-key', fetch } });
    assert.equal(d.ok, true);
    assert.equal(calls.length, 1);
    const { req, url, headers } = calls[0];
    assert.match(url, /\/v1\/systemone$/);
    assert.equal(req.model, 'jev-1.13.0');
    assert.equal(headers.Authorization, 'Bearer test-key');
    const ids = Object.keys(req.questions);
    for (const k of ['lane', 'spec_clarity', 'design_complexity', 'new_ux_pattern', 'new_rbac_namespace', 'new_tenant_setting', 'unit_0_registry', 'unit_0_fit', 'unit_1_registry'])
      assert.ok(ids.includes(k), `missing ${k}`);
    assert.ok(!ids.includes('unit_1_fit'), 'a match-none unit gets no fit question');
    assert.equal(ids.filter((k) => k.startsWith('risk_')).length, 22);
    assert.equal(ids.length, 6 + 22 + 3);
    assert.equal(req.questions.lane.type, 'choice');
    assert.equal(req.questions.spec_clarity.type, 'score');
    assert.ok('none' in req.questions.unit_1_registry.criteria);
    const s = JSON.stringify(req.state);
    assert.ok(!/lane_rationale|lane_analysis|lane_checks/.test(s));
    assert.ok(!/- lane: novel/.test(req.state.plan_file));
    assert.match(req.state.plan_file, /What completes the module/);
    assert.deepEqual(r.events.map((e) => e.kind), ['decision.requested', 'decision.resolved']);
    assert.equal(r.events[1].payload.module, 'lane-router');
    assert.equal(r.events[1].payload.tokensIn, 1234);
  });

  test('owner questions from the store are asked', async () => {
    const dir = fresh();
    const store = structuredClone(lr.DEFAULT_STORE);
    store.questions.push({ id: 'reuses_mail_template', type: 'noul', instructions: 'Is an existing mail template reused?', criteria: { true: 'yes', false: 'no' }, effect: { toward: 'pattern', weight: 0.1, veto: null }, addedBy: 'owner', fromTask: 'T-X', addedAt: 'x', sinceVersion: 2 });
    mkdirSync(dir, { recursive: true });
    writeFileSync(storePath('lane-router', dir), JSON.stringify(store));
    const { fetch, calls } = stubFetch();
    await lr.decideLane(mkInput(), { mode: 'autonomous', config: cfg(dir), client: { apiKey: 'k', fetch } });
    assert.ok('reuses_mail_template' in calls[0].req.questions);
  });
});

suite('policy', () => {
  test('coverage gap -> novel with a unit veto', () => {
    const ev = evalWith({});
    assert.equal(ev.verdict, 'novel');
    assert.ok(ev.vetoes.some((v) => v.startsWith('unit 1 coverage')));
    assert.equal(lr.against('novel', ev, lr.DEFAULT_STORE.thresholds, null).outcome, 'confirm');
  });

  test('uncovered sensitive risk vetoes a pattern proposal (override to novel)', () => {
    const input = mkInput({ plan: { lane: 'pattern', units: [{ repo: 'frontend', unit: 'row action', match: 'lookup', key: 'crud_page', path: null }] } });
    const ev = evalWith({ risk_email: 0.9, risk_email_covered: 0.1 }, input);
    assert.equal(ev.verdict, 'novel');
    assert.ok(ev.vetoes.some((v) => v.startsWith('uncovered risk email')));
    const a = lr.against('pattern', ev, lr.DEFAULT_STORE.thresholds, null);
    assert.deepEqual([a.lane, a.outcome], ['novel', 'override']);
  });

  test('files estimate above lanes.pattern.max_files vetoes', () => {
    const input = mkInput({ plan: { files_estimate: 22 } });
    const ev = evalWith({ unit_1_registry: { label: 'be_email_side_effect', p: 0.95 } }, input);
    assert.ok(ev.vetoes.includes('new files 22 > 15'), 'an older plan without files_new falls back to files_estimate');
    assert.equal(ev.verdict, 'novel');
  });

  test('modified files never veto: only files_new counts against lanes.pattern.max_files', () => {
    const input = mkInput({ plan: { files_estimate: 30, files_new: 4, files_modified: 26 } });
    const ev = evalWith({ unit_1_registry: { label: 'be_email_side_effect', p: 0.95 } }, input);
    assert.ok(!ev.vetoes.some((v) => v.includes('files')));
    const big = evalWith({ unit_1_registry: { label: 'be_email_side_effect', p: 0.95 } }, mkInput({ plan: { files_new: 16 } }));
    assert.ok(big.vetoes.includes('new files 16 > 15'));
  });

  test('a part the module reads as new vetoes; extend and variant do not', () => {
    const parts = [
      { repo: 'frontend', need: 'single select with remote lookup search', component: 'SelectDropdown', path: 'packages/shared-ui/src/select-dropdown.tsx', today: 'static options', change: 'optional isSearchable and lookupSource', fit: 'extend' },
    ];
    const input = mkInput({ plan: { parts } });
    const state = lr.buildState(input);
    assert.equal(state.parts.length, 1);
    assert.ok(!('fit' in state.parts[0]), 'the Sr. PE fit stays out of the state');
    const ok = { unit_1_registry: { label: 'be_email_side_effect', p: 0.95 } };
    for (const label of ['reuse', 'extend', 'variant']) {
      const ev = evalWith({ ...ok, part_0_fit: { label, p: 0.9 } }, input);
      assert.ok(!ev.vetoes.some((v) => v.startsWith('part 0')), label);
    }
    const ev = evalWith({ ...ok, part_0_fit: { label: 'new', p: 0.8 } }, input);
    assert.ok(ev.vetoes.includes('part 0 new 0.80'));
    assert.equal(ev.verdict, 'novel');
  });

  test('topReadings keeps choices, noul >= 0.5 and upper-half scores only', () => {
    const top = lr.topReadings({
      lane: { type: 'choice', choice: 'novel', probabilities: { novel: 0.9 } },
      low: { type: 'noul', noul: 0.2 },
      high: { type: 'noul', noul: 0.7 },
      calm: { type: 'score', score: 0, legend: { 0: 'a', 1: 'b', 2: 'c' } },
      hard: { type: 'score', score: 2, legend: { 0: 'a', 1: 'b', 2: 'c' } },
    });
    assert.deepEqual(top.map(([qid]) => qid), ['lane', 'hard', 'high']);
  });

  test('previous attempts and mid-flight veto', () => {
    const ev = evalWith({ unit_1_registry: { label: 'be_email_side_effect', p: 0.95 } }, mkInput({ input: { attempts: 1, midFlight: true } }));
    assert.ok(ev.vetoes.includes('mid-flight'));
    assert.ok(ev.vetoes.includes('previous attempts 1'));
  });

  test('uncertain band keeps the proposal and escalates', () => {
    const ev = evalWith({
      lane: { label: 'pattern', p: 0.5, confidence: 0.5 },
      spec_clarity: 2,
      design_complexity: 2,
      unit_0_fit: 0.6,
      unit_1_registry: { label: 'be_email_side_effect', p: 0.6 },
      new_ux_pattern: 0.3,
    });
    assert.equal(ev.vetoes.length, 0);
    assert.ok(ev.patternScore >= 0.45 && ev.patternScore < 0.75, `score ${ev.patternScore}`);
    assert.equal(ev.verdict, 'uncertain');
    const a = lr.against('novel', ev, lr.DEFAULT_STORE.thresholds, null);
    assert.deepEqual([a.lane, a.outcome, a.escalate], ['novel', 'uncertain', true]);
  });

  test('strong pattern overrides novel only when canPattern resolves the suggested keys', async () => {
    const strong = { unit_1_registry: { label: 'be_email_side_effect', p: 0.95 }, unit_0_fit: 0.95, lane: { label: 'pattern', p: 0.95, confidence: 0.9 } };
    const dir = fresh();
    const { fetch } = stubFetch(strong);
    const d = await lr.decideLane(mkInput(), { mode: 'autonomous', config: cfg(dir), client: { apiKey: 'k', fetch } });
    assert.equal(d.verdict, 'pattern');
    assert.deepEqual(d.suggestions.map((s) => s.key), ['be_email_side_effect']);
    assert.deepEqual([d.lane, d.outcome, d.escalate], ['pattern', 'override', false]);
    assert.equal(d.routed.units[1].key, 'be_email_side_effect');

    const blocked = await lr.decideLane(mkInput({ input: { canPattern: () => null } }), {
      mode: 'autonomous',
      config: cfg(dir),
      client: { apiKey: 'k', fetch: stubFetch(strong).fetch },
    });
    assert.deepEqual([blocked.lane, blocked.outcome, blocked.escalate], ['novel', 'disagree', true]);
    assert.equal(blocked.routed, undefined);
  });

  test('owner question effect and veto', () => {
    const store = structuredClone(lr.DEFAULT_STORE);
    store.questions.push({ id: 'needs_new_template', type: 'noul', instructions: 'New template?', criteria: null, effect: { toward: 'novel', weight: 0.2, veto: 0.7 } });
    const input = mkInput();
    const qs = lr.allQuestions(lr.buildState(input), store, B);
    const ev = lr.evaluate(answersFor(qs, { needs_new_template: 0.9, unit_1_registry: { label: 'be_email_side_effect', p: 0.95 } }), input, store);
    assert.ok(ev.vetoes.includes('owner:needs_new_template'));
    const fx = lr.ownerEffects({ needs_new_template: { type: 'noul', noul: 0.5 } }, store.questions);
    assert.equal(Number(fx.delta.toFixed(3)), -0.1);
    assert.deepEqual(fx.vetoes, []);
  });
});

suite('modes', () => {
  test('calibration mode always returns the proposal with outcome shadow and keeps the verdict', async () => {
    const dir = fresh();
    const strong = { unit_1_registry: { label: 'be_email_side_effect', p: 0.95 }, lane: { label: 'pattern', p: 0.95, confidence: 0.9 } };
    const r = recorder();
    const d = await lr.decideLane(mkInput(), { ...r, mode: 'calibration', config: cfg(dir), client: { apiKey: 'k', fetch: stubFetch(strong).fetch } });
    assert.deepEqual([d.lane, d.outcome, d.verdict], ['novel', 'shadow', 'pattern']);
    assert.equal(d.wouldBe.outcome, 'override');
    assert.equal(d.routed, undefined);
  });

  test('conceal hides the verdict from the event and the journal', async () => {
    const dir = fresh();
    const r = recorder();
    const d = await lr.decideLane(mkInput(), { ...r, mode: 'calibration', conceal: true, config: cfg(dir), client: { apiKey: 'k', fetch: stubFetch().fetch } });
    assert.equal(d.ok, true);
    const ev = r.events.find((e) => e.kind === 'decision.resolved').payload;
    assert.equal(ev.verdict, null);
    assert.equal(ev.concealed, true);
    assert.match(r.lines[0], /calibration only/);
    assert.ok(!r.lines[0].includes('module=novel'));
  });
});

suite('failures degrade to the Sr. PE lane', () => {
  test('no key', async () => {
    const dir = fresh();
    const r = recorder();
    const d = await lr.decideLane(mkInput(), { ...r, config: cfg(dir), client: { apiKey: '' } });
    assert.deepEqual([d.ok, d.reason, d.lane], [false, 'no-key', 'novel']);
    assert.deepEqual(r.events, [{ kind: 'decision.unavailable', payload: { module: 'lane-router', task: 'T-TEST', reason: 'no-key' } }]);
    assert.deepEqual(await decisionsAvailable({ apiKey: '' }), { ok: false, reason: 'no-key' });
    assert.deepEqual(await decisionsAvailable({ apiKey: 'x' }), { ok: true });
    assert.deepEqual(await decisionsAvailable({ envFile: join(dir, 'missing.env') }), { ok: false, reason: 'no-key' });
  });

  test('401 body -> api-error with status', async () => {
    const dir = fresh();
    const r = recorder();
    const { fetch } = stubFetch({}, { status: 401, body: { error: 'invalid api key' } });
    const d = await lr.decideLane(mkInput(), { ...r, config: cfg(dir), client: { apiKey: 'bad', fetch } });
    assert.deepEqual([d.ok, d.reason, d.status, d.lane], [false, 'api-error', 401, 'novel']);
    assert.equal(r.events.at(-1).payload.status, 401);
  });

  test('never-resolving fetch with 50 ms timeouts -> timeout', async () => {
    const dir = fresh();
    const hang = (url, init) => new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(init.signal.reason ?? new Error('aborted'))));
    const started = Date.now();
    const d = await lr.decideLane(mkInput(), { config: cfg(dir, { timeoutMs: 50, totalTimeoutMs: 50, maxRetries: 2 }), client: { apiKey: 'k', fetch: hang } });
    assert.deepEqual([d.ok, d.reason], [false, 'timeout']);
    assert.ok(Date.now() - started < 3000);
  });

  test('connection error -> connection', async () => {
    const r = await ask({ state: 'x', questions: { q: noul('?') } }, { maxRetries: 0 }, { apiKey: 'k', fetch: async () => { throw new TypeError('fetch failed'); } });
    assert.deepEqual([r.ok, r.reason], [false, 'connection']);
  });

  test('answer missing a question id -> invalid-request', async () => {
    const dir = fresh();
    const d = await lr.decideLane(mkInput(), { config: cfg(dir), client: { apiKey: 'k', fetch: stubFetch({}, { drop: ['risk_auth'] }).fetch } });
    assert.deepEqual([d.ok, d.reason], [false, 'invalid-request']);
  });

  test('invalid store -> invalid-store, never defaults', async () => {
    const dir = fresh();
    mkdirSync(dir, { recursive: true });
    writeFileSync(storePath('lane-router', dir), JSON.stringify({ ...lr.DEFAULT_STORE, thresholds: { ...lr.DEFAULT_STORE.thresholds, pattern: 3 } }));
    const { fetch, calls } = stubFetch();
    const d = await lr.decideLane(mkInput(), { config: cfg(dir), client: { apiKey: 'k', fetch } });
    assert.deepEqual([d.ok, d.reason], [false, 'invalid-store']);
    assert.equal(calls.length, 0);
    const bad = loadStore('lane-router', lr.DEFAULT_STORE, lr.isBaseId, dir);
    assert.equal(bad.ok, false);
  });

  test('disabled', async () => {
    const r = recorder();
    const d = await lr.decideLane(mkInput(), { ...r, config: { enabled: false } });
    assert.deepEqual([d.ok, d.reason, d.lane], [false, 'disabled', 'novel']);
    assert.equal(r.events[0].kind, 'decision.unavailable');
  });

  test('missing store file is created from DEFAULT_STORE', async () => {
    const dir = fresh();
    const d = await lr.decideLane(mkInput(), { config: cfg(dir), client: { apiKey: 'k', fetch: stubFetch().fetch } });
    assert.equal(d.ok, true);
    assert.ok(existsSync(storePath('lane-router', dir)));
  });
});

suite('calibration', () => {
  let dir;
  before(() => {
    dir = fresh();
  });

  test('calibrate adds an owner question, bumps version, labels the case, backfills and replays agreement', async () => {
    const input = mkInput();
    const d = await lr.decideLane(input, { mode: 'calibration', config: cfg(dir), client: { apiKey: 'k', fetch: stubFetch().fetch } });
    const casePath = lr.openCase(input, d, { runId: 'run-1', openedAt: '2026-09-25 10:00:00', gateReason: 'flag-open', shownToOwner: false, config: cfg(dir) });
    assert.ok(existsSync(casePath));
    assert.equal(readCase('lane-router', 'T-TEST', dir).ownerLane, null);

    const answer = {
      task: 'T-TEST',
      lane: 'pattern',
      reasoning: 'The users module already sends the welcome email; only the trigger is new.',
      exemplar: null,
      units: [
        { repo: 'frontend', unit: 'row action', match: 'lookup', key: 'crud_page', path: null },
        { repo: 'backend', unit: 'endpoint that sends an email', match: 'lookup', key: 'be_email_side_effect', path: null },
      ],
      delta: null,
      parameters: [
        {
          id: 'reuses_existing_mail_template',
          type: 'noul',
          instructions: 'Does the task send an email whose template and sending code already exist in the backend, only with a new trigger?',
          criteria: { true: 'An existing template and send call are reused.', false: 'A new template or a new mail flow is needed.' },
          effect: { toward: 'pattern', weight: 0.15, veto: null },
        },
      ],
      weights: { history: 0.05 },
      risks: { email: { weight: 0.8 } },
      thresholds: null,
    };
    assert.deepEqual(lr.answerIssues(answer, cfg(dir)), []);
    const { fetch, calls } = stubFetch({ reuses_existing_mail_template: 0.9 });
    const r = recorder();
    const res = await lr.calibrate({ task: 'T-TEST', runId: 'run-1', gate: null, answer }, { ...r, config: cfg(dir), client: { apiKey: 'k', fetch } });
    assert.equal(res.ok, true);
    assert.equal(res.version, 2);
    assert.deepEqual(res.added, ['reuses_existing_mail_template']);
    assert.deepEqual(res.changed.sort(), ['risks.email', 'weights.history']);
    assert.equal(calls.length, 1, 'backfill asks only the missing owner question');
    assert.deepEqual(Object.keys(calls[0].req.questions), ['reuses_existing_mail_template']);
    const c = readCase('lane-router', 'T-TEST', dir);
    assert.equal(c.ownerLane, 'pattern');
    assert.equal(c.moduleVerdict, 'novel');
    assert.equal(c.agreeOwner, false);
    assert.equal(c.agreeSrpe, false);
    assert.ok(c.answers.reuses_existing_mail_template);
    const store = JSON.parse(readFileSync(storePath('lane-router', dir), 'utf8'));
    assert.equal(store.version, 2);
    assert.equal(store.questions[0].sinceVersion, 2);
    assert.equal(store.weights.history, 0.05);
    assert.equal(store.stats.cases, 1);
    assert.equal(store.stats.agreeOwner, 0);
    assert.equal(store.stats.agreeSrpe, 0);
    assert.equal(r.events.at(-1).kind, 'decision.calibrated');
    assert.equal(r.events.at(-1).payload.version, 2);

    const s = lr.agreementSummary(cfg(dir));
    assert.deepEqual([s.cases, s.agree, s.withVerdict, s.srpeAgree], [1, 0, 1, 0]);
    const fb = lr.laneFeedback(10, cfg(dir));
    assert.match(fb, /T-TEST .*you proposed novel.*owner chose pattern \(overruled\)/);
    assert.match(fb, /owner reasoning: The users module already sends/);
    assert.match(fb, /reuses_existing_mail_template \(".*", toward pattern 0.15\)/);
  });

  test('a second gate on the same task archives the labelled case instead of overwriting it', async () => {
    const input = mkInput();
    const d = await lr.decideLane(input, { mode: 'calibration', config: cfg(dir), client: { apiKey: '' } });
    lr.openCase(input, d, { runId: 'run-2', openedAt: 'later', gateReason: 'flag-open', shownToOwner: false, config: cfg(dir) });
    assert.equal(readCase('lane-router', 'T-TEST', dir).ownerLane, null);
    assert.equal(lr.labelledCases(cfg(dir)).length, 1, 'the archived label still counts');
    assert.equal(lr.labelledCases(cfg(dir))[0].ownerLane, 'pattern');
  });

  test('an excluded labelled case stays out of feedback, shadow count and agreement', () => {
    const excluded = { task: 'T-EXCL', resolvedAt: '9999-01-01T00:00:00.000Z', proposed: 'novel', ownerLane: 'novel', reasoning: 'Confirmed', excluded: true };
    writeFileSync(join(dir, 'lane-router', 'cases', 'T-EXCL.json'), JSON.stringify(excluded));
    assert.equal(lr.labelledCases(cfg(dir)).length, 1);
    assert.equal(lr.shadowStatus(cfg(dir)).labelled, 1);
    assert.equal(lr.agreementSummary(cfg(dir)).cases, 1);
    assert.doesNotMatch(lr.laneFeedback(10, cfg(dir)), /T-EXCL/);
  });

  test('answerIssues rejects bad parameters and unknown keys', () => {
    const issues = lr.answerIssues({
      parameters: [
        { id: 'lane', type: 'noul', instructions: 'x', effect: { toward: 'pattern', weight: 0.1 } },
        { id: 'ok_id', type: 'noul', instructions: 'x', effect: { toward: 'pattern', weight: 0.9, veto: 0.5 } },
        { id: 'sc', type: 'score', instructions: 'x', criteria: ['a'], effect: { toward: 'novel', weight: 0.1 } },
      ],
      weights: { bogus: 0.2 },
      thresholds: { pattern: 2 },
    }, cfg(fresh()));
    const text = issues.join('\n');
    assert.match(text, /collides with a base question id/);
    assert.match(text, /effect.weight must be a number in \[0, 0.5\]/);
    assert.match(text, /veto is allowed only toward novel/);
    assert.match(text, /must match/);
    assert.match(text, /score criteria must be a list of 2..10 levels/);
    assert.match(text, /weights.bogus is not a known key/);
    assert.match(text, /thresholds.pattern must be a number/);
  });

  test('invalid store still labels the case and reports invalid-store', async () => {
    const d2 = fresh();
    mkdirSync(d2, { recursive: true });
    writeFileSync(storePath('lane-router', d2), '{ not json');
    const res = await lr.calibrate({ task: 'T-Y', runId: 'r', gate: { proposal: { lane: 'novel' } }, answer: { task: 'T-Y', lane: 'novel', reasoning: 'why' } }, { config: cfg(d2) });
    assert.deepEqual(res, { ok: false, reason: 'invalid-store' });
    assert.equal(readCase('lane-router', 'T-Y', d2).ownerLane, 'novel');
  });
});

suite('gate files and report', () => {
  test('write/read/close round trip', () => {
    const dir = fresh();
    const p = writeGate(dir, 'T-G', 'lane', '# report');
    assert.ok(existsSync(p.report));
    assert.deepEqual(readGateAnswer(dir, 'T-G', 'lane'), { missing: true });
    writeFileSync(p.answer, '{ bad');
    const bad = readGateAnswer(dir, 'T-G', 'lane');
    assert.match(bad.error, /not valid JSON/);
    assert.ok(bad.stamp);
    writeFileSync(p.answer, '﻿' + JSON.stringify({ task: 'T-G', lane: 'novel', reasoning: 'x' }));
    const good = readGateAnswer(dir, 'T-G', 'lane');
    assert.equal(good.answer.lane, 'novel');
    closeGate(dir, 'T-G', 'lane');
    assert.ok(!existsSync(p.report) && !existsSync(p.answer));
    assert.deepEqual(gatePaths(dir, 'T-G', 'lane'), p);
  });

  test('report hides the module reading below shadowAfterCases and shows it from there on', async () => {
    const dir = fresh();
    const input = mkInput();
    const d = await lr.decideLane(input, { mode: 'calibration', config: cfg(dir), client: { apiKey: 'k', fetch: stubFetch().fetch } });
    const base = { ...input, runId: 'run-9', openedAt: 'now', gateSource: 'config', gateReason: 'flag-open', answerPath: 'gates/T-TEST.lane.answer.json', casePath: 'cases/T-TEST.json', agreement: lr.agreementSummary(cfg(dir)) };
    const hidden = lr.gateReport({ ...base, showModule: false, shadow: lr.shadowStatus(cfg(dir)) }, d);
    assert.match(hidden, /calibration only/);
    assert.ok(!hidden.includes('verdict: **'));
    assert.match(hidden, /no labelled lane-gate cases yet/);
    assert.match(hidden, /"reasoning": ""/);
    assert.match(hidden, /searched \.\.\/backend\/src for sendMail/);
    const shown = lr.gateReport({ ...base, showModule: true, shadow: { labelled: 10, after: 10, show: true } }, d);
    assert.match(shown, /verdict: \*\*novel\*\*/);
    assert.match(shown, /top readings/);
    assert.match(shown, /  - lane: /);
    assert.ok(!shown.includes('| question | type | answer |'), 'the full answer table is no longer in the report');
    const down = lr.gateReport({ ...base, showModule: true }, { ok: false, reason: 'no-key' });
    assert.match(down, /module: unavailable \(no-key\)/);
    assert.deepEqual(lr.shadowStatus({ ...cfg(dir), shadowAfterCases: 0 }).show, true);
    assert.deepEqual(lr.shadowStatus(cfg(dir)), { labelled: 0, after: 10, show: false });
  });

  test('stripLaneBlock drops the lane line and its sub-bullets only', () => {
    const out = lr.stripLaneBlock('- pipeline: x\n- lane: novel - why\n  - units: a\n  - standards: b\n- next: y\n- lane decided at gate: pattern by owner - z\n');
    assert.equal(out, '- pipeline: x\n- next: y\n');
  });
});
