// CI tiers (docs/ci.md): the Sr. PE plans a tier, the publisher labels the pull request,
// `patternflow ci` raises the tier by what the diff touches and runs only its commands.
import '../engine/lib/test/develop-base.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ciCommands, ciConfig, ciConfigIssues, ciLabels, decideCi, fromLabels, globRe, planCi, withDependents } from '../engine/lib/ci-tiers.mjs';
import * as ops from '../bin/ops.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const CI = {
  critical: ['backend/prisma/**', 'backend/libs/security/**', 'frontend/packages/shared-auth/**'],
  workspaces: {
    backend: { paths: ['backend/**'], root: 'backend', setup: 'echo setup-backend', check: 'echo check-backend', related: 'echo related-backend {files}', full: 'echo full-backend' },
    'shared-api': { paths: ['frontend/packages/shared-api/**'], root: 'frontend', check: 'echo check-shared', full: 'echo full-shared' },
    tenant: { paths: ['frontend/apps/tenant/**'], root: 'frontend', uses: ['shared-api'], check: 'echo check-tenant', related: 'echo related-tenant {files}', full: 'echo full-tenant' },
    menu: { paths: ['frontend/apps/menu/**'], root: 'frontend', full: 'echo full-menu' },
  },
};
const cfg = ciConfig({ ci: CI });

test('config, plan and labels', () => {
  assert.deepEqual(ciConfigIssues({ ci: CI }), []);
  assert.match(ciConfigIssues({ ci: { workspaces: { a: { paths: [] }, b: { paths: ['x'], uses: ['nope'] } } } }).join(';'), /a\.paths must list[\s\S]*no workspace "nope"/);
  assert.deepEqual(planCi({ tier: 1, workspaces: ['backend'], reason: 'nullable column' }, cfg), { ok: true, ci: { tier: 1, workspaces: ['backend'], reason: 'nullable column' } });
  assert.match(planCi({ tier: 5 }, cfg).error, /0, 1, 2 or 3/);
  assert.match(planCi({ tier: 1, workspaces: ['web'] }, cfg).error, /unknown web/);
  assert.match(planCi(undefined, cfg).error, /no ci block/);
  const labels = ciLabels({ tier: 2, workspaces: ['backend', 'tenant'] }, cfg);
  assert.deepEqual(labels, ['ci:2', 'ci-ws:backend', 'ci-ws:tenant']);
  assert.deepEqual(fromLabels(['bug', ...labels].join(','), cfg), { tier: 2, workspaces: ['backend', 'tenant'], reason: 'labels' });
  assert.equal(fromLabels('bug,docs', cfg), null);
});

test('path patterns and dependents', () => {
  assert.ok(globRe('backend/prisma/**').test('backend/prisma/schema.prisma'));
  assert.ok(globRe('backend/prisma/**').test('backend/prisma/migrations/1/migration.sql'));
  assert.ok(!globRe('backend/prisma/**').test('backend/prismatic.ts'));
  assert.ok(globRe('**/*.md').test('docs/a/b.md'));
  assert.ok(globRe('package.json').test('package.json'));
  assert.ok(!globRe('package.json').test('frontend/package.json'));
  assert.ok(globRe('frontend/').test('frontend/apps/x.ts'), 'a folder covers its content');
  assert.deepEqual(withDependents(['shared-api'], cfg).sort(), ['shared-api', 'tenant']);
});

test('the diff raises the planned tier, never lowers it, and says why', () => {
  const plan = (tier, workspaces) => ({ tier, workspaces });
  // as planned
  let d = decideCi({ planned: plan(1, ['backend']), files: ['backend/apps/api/src/orders/orders.service.ts'], cfg });
  assert.equal(d.tier, 1);
  assert.deepEqual(d.raised, []);
  // a critical path: up to 2
  d = decideCi({ planned: plan(1, ['backend']), files: ['backend/prisma/schema.prisma'], cfg });
  assert.equal(d.tier, 2);
  assert.match(d.raised[0], /critical paths changed \(backend\/prisma\/schema\.prisma\): tier 1 -> 2/);
  // a workspace the plan did not name: added, and tier 0 becomes 1
  d = decideCi({ planned: plan(0, ['backend']), files: ['backend/x.ts', 'frontend/apps/tenant/src/a.tsx'], cfg });
  assert.equal(d.tier, 1);
  assert.deepEqual(d.workspaces, ['backend', 'tenant']);
  assert.ok(d.raised.some((r) => /not planned: tenant/.test(r)));
  // a higher plan stays higher
  d = decideCi({ planned: plan(2, ['shared-api']), files: ['frontend/packages/shared-api/src/x.ts'], cfg });
  assert.equal(d.tier, 2);
  assert.deepEqual(d.workspaces.sort(), ['shared-api', 'tenant'], 'tier 2 includes the workspaces that use it');
  // no label: the default tier, recorded
  d = decideCi({ planned: null, files: ['frontend/apps/menu/a.ts'], cfg });
  assert.equal(d.tier, 2);
  assert.match(d.raised[0], /no ci label/);
  // promotion: everything
  d = decideCi({ planned: plan(1, ['backend']), files: ['backend/x.ts'], cfg, promotion: true });
  assert.equal(d.tier, 3);
  assert.deepEqual(d.workspaces.sort(), ['backend', 'menu', 'shared-api', 'tenant']);
});

test('commands per tier: nothing, related tests with the changed files, full suites', () => {
  const files = ['backend/apps/api/src/orders/orders.service.ts', "backend/it's.ts"];
  assert.deepEqual(ciCommands({ tier: 0, workspaces: ['backend'], files }, cfg), []);
  const t1 = ciCommands({ tier: 1, workspaces: ['backend'], files }, cfg);
  assert.deepEqual(t1.map((c) => c.step), ['setup', 'check', 'related']);
  assert.equal(t1[2].command, `echo related-backend 'apps/api/src/orders/orders.service.ts' 'it'\\''s.ts'`, 'paths relative to the workspace root, quoted');
  const t2 = ciCommands({ tier: 2, workspaces: ['backend'], files }, cfg);
  assert.deepEqual(t2.map((c) => c.step), ['setup', 'check', 'full']);
  assert.deepEqual(ciCommands({ tier: 1, workspaces: ['menu'], files: [] }, cfg), [], 'nothing changed there, nothing to run');
});

test('patternflow ci: labels, diff, commands, report', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pf-ci-'));
  try {
    const git = (...a) => spawnSync('git', ['-C', dir, ...a], { encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } });
    git('init', '-q', '-b', 'develop');
    ops.initProject({ root: dir, name: 'ci', baseBranch: 'develop' });
    const fc = join(dir, '.patternflow-ai-factory', 'factory.config.json');
    writeFileSync(fc, JSON.stringify({ ...JSON.parse(readFileSync(fc, 'utf8')), ci: CI }, null, 2));
    git('add', '-A');
    git('commit', '-q', '-m', 'base');
    git('checkout', '-q', '-b', 'feature/T-1');
    mkdirSync(join(dir, 'backend', 'prisma'), { recursive: true });
    writeFileSync(join(dir, 'backend', 'prisma', 'schema.prisma'), 'model A {}\n');
    git('add', '-A');
    git('commit', '-q', '-m', 'change');
    const out = join(dir, 'ci.json');
    const r = spawnSync(process.execPath, [join(root, 'bin', 'patternflow.mjs'), 'ci', '--base', 'develop', '--labels', 'ci:1,ci-ws:backend', '--json', out, '--project', dir], { encoding: 'utf8', cwd: dir, env: { ...process.env, GITHUB_STEP_SUMMARY: '' } });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /setup-backend[\s\S]*check-backend[\s\S]*full-backend/, 'raised to 2: the full suite');
    assert.match(r.stdout, /## PatternFlow CI: tier 2[\s\S]*planned: tier 1, backend[\s\S]*critical paths changed/);
    const rec = JSON.parse(readFileSync(out, 'utf8'));
    assert.equal(rec.tier, 2);
    assert.equal(rec.planned.tier, 1);
    assert.equal(rec.results.length, 3);
    assert.ok(rec.results.every((x) => x.ok));
    // a failing command fails the job
    const fcData = JSON.parse(readFileSync(fc, 'utf8'));
    fcData.ci.workspaces.backend.full = 'exit 3';
    writeFileSync(fc, JSON.stringify(fcData, null, 2));
    const bad = spawnSync(process.execPath, [join(root, 'bin', 'patternflow.mjs'), 'ci', '--base', 'develop', '--labels', 'ci:2', '--project', dir], { encoding: 'utf8', cwd: dir, env: { ...process.env, GITHUB_STEP_SUMMARY: '' } });
    assert.equal(bad.status, 1);
    assert.match(bad.stdout, /\| backend \| full \| FAIL \|/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the driver records the plan tier and gives the publisher its labels', async () => {
  const { makeSandbox, runDriver, g, DONE } = await import('../engine/lib/test/sandbox.mjs');
  const pubLog = join(tmpdir(), `pf-pub-${process.pid}.log`);
  const stub = String.raw`
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');
let input = '';
process.stdin.on('data', (d) => (input += d));
process.stdin.on('end', () => {
  const fence = '` + '```' + String.raw`';
  const reply = (text, sid) => process.stdout.write(JSON.stringify({ result: text, session_id: sid, total_cost_usd: 0.01 }));
  const block = (name, o) => fence + name + '\n' + JSON.stringify(o) + '\n' + fence;
  const fe = process.env.FACTORY_FRONTEND_ROOT;
  const git = (...a) => execFileSync('git', ['-C', fe, ...a], { encoding: 'utf8', stdio: 'pipe' }).trim();
  if (/Plan the next unit of work/.test(input)) {
    if (fs.readFileSync(fe + '/` + DONE + String.raw`', 'utf8').includes('[T-1]')) return reply(block('LOOP-PLAN', { done: true, task: null }), 'srpe');
    return reply(block('LOOP-PLAN', { done: false, milestone: null, task: 'T-1', pipeline: 'feature-completion-pipeline', subtasks: [], allow: [], notes: 'n', lane: 'mechanical', exemplar: null, units: [], delta: {}, standards: [], lane_rationale: 'rename', files_new: 0, files_modified: 1, files_estimate: 1, lane_checks: { new_ux_pattern: false, new_rbac_namespace: false, new_tenant_setting: false, sensitive: [], sensitive_without_analogue: [], mid_flight: false, doc_only: false }, lane_analysis: null, ci: { tier: 1, workspaces: ['backend'], reason: 'label rename on a complete module' } }), 'srpe');
  }
  if (!/T-1/.test(input)) return reply('READY', 'srpe');
  const branch = git('symbolic-ref', '--short', 'HEAD');
  fs.writeFileSync(fe + '/code.txt', 'v2\n');
  fs.appendFileSync(fe + '/` + DONE + String.raw`', '### [T-1] closed\n- completed: today\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'chore: T-1');
  git('checkout', '-q', 'develop');
  git('merge', '-q', '--no-ff', '-m', 'merge T-1', branch);
  reply(block('LOOP-RESULT', { task: 'T-1', subtask: null, status: 'DONE', phase: 'close', summary: 'done', commits: [] }), 'sess-1');
});
`;
  const s = makeSandbox({ withTarget: false, claude: stub, todo: '# TODO\n\n## BACKLOG\n\n### [T-1] Rename labels\n- type: chore | priority: 1\n' });
  try {
    const fc = join(s.fe.work, '.patternflow-ai-factory', 'factory.config.json');
    writeFileSync(fc, JSON.stringify({ ...JSON.parse(readFileSync(fc, 'utf8')), ci: { workspaces: { backend: { paths: ['backend/**'] } } } }, null, 2));
    const cfgPath = join(s.fe.work, '.patternflow-ai-factory', 'loop', 'loop.config.json');
    const cfg = JSON.parse(readFileSync(cfgPath, 'utf8'));
    cfg.milestones = [];
    writeFileSync(cfgPath, JSON.stringify(cfg, null, 2));
    g(s.fe.work, 'add', '-A');
    g(s.fe.work, 'commit', '-q', '-m', 'kit config');
    const publisher = join(s.dir, 'publish.py');
    writeFileSync(publisher, `import os, sys\nwith open(${JSON.stringify(pubLog)}, 'a') as f:\n    f.write(' '.join(sys.argv[1:]) + '|' + os.environ.get('FACTORY_CI_TIER', '') + '|' + os.environ.get('FACTORY_CI_LABELS', '') + '|' + os.environ.get('FACTORY_CI_REASON', '') + '\\n')\nprint('published')\n`);
    const r = runDriver(s, ['--once'], { FACTORY_PUBLISH_TASK: publisher });
    assert.match(r.journal, /\[ci\] T-1: tier 1 \(backend\): label rename on a complete module/, r.out);
    const calls = readFileSync(pubLog, 'utf8').trim().split('\n');
    assert.ok(calls.includes('T-1|1|ci:1,ci-ws:backend|label rename on a complete module'), calls.join('\n'));
    const ledger = readFileSync(join(s.fe.work, '.patternflow-ai-factory', 'state', 'events', 'current.ndjson'), 'utf8');
    assert.match(ledger, /"kind":"task\.started"[^\n]*"ci":\{"tier":1,"workspaces":\["backend"\]\}/);
  } finally {
    rmSync(s.dir, { recursive: true, force: true });
    rmSync(pubLog, { force: true });
  }
});
