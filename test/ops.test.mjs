// CLI operations on a throwaway project: scaffolding, agent sync, control files and the
// read-only views the dashboard uses.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadProject } from '../engine/lib/project.mjs';
import * as ops from '../bin/ops.mjs';

// The engine tests run with FACTORY_BASE_BRANCH=develop; these read the project's own value.
delete process.env.FACTORY_BASE_BRANCH;

function project() {
  const root = mkdtempSync(join(tmpdir(), 'factory-ops-'));
  execFileSync('git', ['init', '-q', '-b', 'trunk', root]);
  return root;
}

test('init scaffolds a project that loads, and a second init overwrites nothing', () => {
  const root = project();
  try {
    const first = ops.initProject({ root, name: 'demo' });
    assert.equal(first.fresh, true);
    const p = loadProject({ root });
    assert.equal(p.name, 'demo');
    assert.equal(p.baseBranch, 'trunk');
    assert.equal(p.repos.primary.name, 'app');
    assert.equal(p.repos.secondary, null);
    for (const f of ['.patternflow-ai-factory/templates/features.json', '.patternflow-ai-factory/docs/20-tasks/TODO.md', '.claude/skills/feature-pipeline/SKILL.md', '.claude/agents/docs-scribe.md'])
      assert.ok(existsSync(join(root, f)), f);
    assert.match(readFileSync(join(root, '.gitignore'), 'utf8'), /\.patternflow-ai-factory\/loop\/state\//);
    const todo = join(root, '.patternflow-ai-factory/docs/20-tasks/TODO.md');
    writeFileSync(todo, '# mine\n');
    const second = ops.initProject({ root });
    assert.equal(second.fresh, false);
    assert.equal(readFileSync(todo, 'utf8'), '# mine\n');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('vendor copies the engine without tests and points the skills at it', () => {
  const root = project();
  try {
    ops.initProject({ root, vendor: true });
    assert.ok(existsSync(join(root, '.patternflow-ai-factory/kit/engine/run.mjs')));
    assert.ok(!existsSync(join(root, '.patternflow-ai-factory/kit/engine/lib/test')));
    const skill = readFileSync(join(root, '.claude/skills/run-loop/SKILL.md'), 'utf8');
    assert.ok(!skill.includes('${CLAUDE_PLUGIN_ROOT}'));
    assert.match(skill, /\.patternflow-ai-factory\/kit\/bin\/patternflow\.mjs/);
    // the cloud-session skill comes with --vendor only
    assert.ok(existsSync(join(root, '.claude/skills/patternflow-dashboard/SKILL.md')));
    const plain = project();
    try {
      ops.initProject({ root: plain });
      assert.ok(!existsSync(join(plain, '.claude/skills/patternflow-dashboard')));
    } finally {
      rmSync(plain, { recursive: true, force: true });
    }
    // the vendored CLI runs alone: doctor reads the schemas from the copy
    // (doctor may exit 1 on this empty repository; what matters is that it ran its checks)
    const out = spawnSync(process.execPath, [join(root, '.patternflow-ai-factory/kit/bin/patternflow.mjs'), 'doctor'], { encoding: 'utf8', cwd: root });
    assert.match(out.stdout, /ok\s+loop\.config matches its schema/, out.stderr);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('agents sync one way, report strays and refuse an invalid definition', () => {
  const root = project();
  try {
    ops.initProject({ root });
    const made = ops.newAgent(root, 'api-builder');
    assert.equal(ops.syncAgents(root, { check: true }).copied.join(), 'api-builder.md');
    assert.deepEqual(ops.syncAgents(root).copied, ['api-builder.md']);
    assert.equal(readFileSync(join(root, '.claude/agents/api-builder.md'), 'utf8'), readFileSync(made, 'utf8'));
    writeFileSync(join(root, '.claude/agents/imported.md'), '---\nname: imported\ndescription: x\n---\n');
    assert.deepEqual(ops.syncAgents(root).strays, ['imported.md']);
    assert.deepEqual(ops.syncAgents(root, { prune: true }).removed, ['imported.md']);
    writeFileSync(join(root, '.patternflow-ai-factory/agents/broken.md'), 'no frontmatter\n');
    assert.match(ops.syncAgents(root).invalid[0], /broken\.md: no frontmatter/);
    assert.throws(() => ops.newAgent(root, 'Bad Name'), /kebab-case/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('control commands are files the driver can read; unknown commands are refused', () => {
  const root = project();
  try {
    ops.initProject({ root });
    const p = loadProject({ root });
    const file = ops.writeControl(p, 'skip', { task: 'T-1' });
    assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { cmd: 'skip', task: 'T-1' });
    assert.equal(readdirSync(join(root, '.patternflow-ai-factory/state/control')).filter((f) => f.endsWith('.tmp')).length, 0);
    assert.throws(() => ops.writeControl(p, 'drop_database'), /unknown control command/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('tool metrics attribute calls to the agent that made them', () => {
  const ev = (kind, payload, sessionId = 's1') => ({ ts: '2026-01-01T00:00:00Z', runId: 'r', sessionId, kind, payload });
  const call = (tool, ok, extra = {}) => [ev('session.tool', { tool, phase: 'pre', ...extra }), ev('session.tool', { tool, phase: 'post', ok, ...extra })];
  const m = ops.toolMetrics([
    ev('session.start', { role: 'T-1@novel', model: 'sonnet', task: 'T-1' }),
    ...call('Read', true),
    ...call('Agent', true, { subagentType: 'diff-reviewer' }),
    ...call('Bash', false),
    ...call('Bash', true, { agentType: 'docs-scribe' }),
    ev('policy.denied', { tool: 'Bash' }),
  ]);
  const agent = (k) => m.agents.find((a) => a.key === k);
  assert.equal(agent('main session').calls, 2);
  assert.deepEqual([agent('diff-reviewer').calls, agent('diff-reviewer').failed, agent('diff-reviewer').denied], [1, 1, 1]);
  assert.equal(agent('docs-scribe').calls, 1);
  assert.equal(m.sessions[0].failRate, 0.25);
});

test('tasks are read from TODO.md and runs from the ledgers', () => {
  const root = project();
  try {
    ops.initProject({ root });
    writeFileSync(join(root, '.patternflow-ai-factory/docs/20-tasks/TODO.md'), '# TODO\n\n## BACKLOG\n\n### [T-9] Do the thing\n- type: fix | priority: 2\n');
    const dir = join(root, '.patternflow-ai-factory/loop/journal');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, '2026-01-01-run-1.ndjson'), [
      { ts: '2026-01-01T00:00:00Z', runId: '2026-01-01-run-1', kind: 'run.started', payload: {} },
      { ts: '2026-01-01T00:01:00Z', runId: '2026-01-01-run-1', kind: 'task.completed', payload: { task: 'T-9', status: 'DONE' } },
      { ts: '2026-01-01T00:02:00Z', runId: '2026-01-01-run-1', kind: 'run.completed', payload: { status: 'ok', totalUsd: 1.5 } },
    ].map((e) => JSON.stringify(e)).join('\n') + '\n');
    const p = loadProject({ root });
    const [task] = ops.listTasks(p);
    assert.deepEqual([task.id, task.title, task.section, task.type, task.priority], ['T-9', 'Do the thing', 'BACKLOG', 'fix', '2']);
    const [run] = ops.listRuns(p);
    assert.deepEqual([run.runId, run.status, run.tasksDone, run.usd], ['2026-01-01-run-1', 'ok', 1, 1.5]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('a run is cut into phases: planning, the session itself, and each agent from its launch to the next', () => {
  const at = (min) => new Date(Date.UTC(2026, 0, 1, 0, min, 0)).toISOString();
  const ev = (min, kind, payload, sessionId) => ({ ts: at(min), runId: 'r', kind, payload, ...(sessionId ? { sessionId } : {}) });
  const launch = (min, type) => [ev(min, 'session.tool', { tool: 'Agent', phase: 'pre', subagentType: type, args: type }, 't1'), ev(min, 'session.tool', { tool: 'Agent', phase: 'post', ok: true, args: type }, 't1')];
  const events = [
    ev(0, 'session.start', { role: 'srpe:plan' }, 'p1'),
    ev(2, 'session.end', { status: 'COMPLETED' }, 'p1'),
    ev(2, 'router.classified', { task: 'T-1', lane: 'novel' }),
    ev(2, 'session.start', { role: 'T-1@novel', task: 'T-1', lane: 'novel' }, 't1'),
    ...launch(3, 'feature-spec'),
    ...launch(8, 'api-builder'),
    ...launch(20, 'e2e-verifier'),
    ...launch(20.1, 'diff-reviewer'), // launched together with the verifier: one phase
    ...launch(30, 'docs-scribe'),
    ev(32, 'session.end', { status: 'COMPLETED' }, 't1'),
    ev(32, 'task.completed', { task: 'T-1', status: 'done', usd: 3 }),
  ];
  const line = ops.phaseTimeline(events);
  assert.equal(line.tasks.length, 1);
  const [t] = line.tasks;
  assert.deepEqual(t.segments.map((s) => [s.phase, s.label]), [
    ['Plan', 'srpe:plan'], ['Build', 'session'], ['Spec', 'feature-spec'], ['Build', 'api-builder'], ['Verify', 'e2e-verifier + diff-reviewer'], ['Close', 'docs-scribe'],
  ]);
  const timing = ops.taskTiming('r', t);
  assert.deepEqual(timing.minutes, { Plan: 2, Spec: 5, Build: 13, Verify: 10, Review: 0, Close: 2 });
  assert.deepEqual([timing.total, timing.waiting, timing.status, timing.lane], [32, 0, 'done', 'novel']);
  assert.deepEqual(['task-orchestrator', 'feature-spec', 'ui-builder', 'e2e-verifier', 'diff-reviewer', 'docs-scribe'].map(ops.phaseOfAgent), ops.PHASES);
});

test('the decision module is off after init, and the owner turns it on or off', () => {
  const root = project();
  try {
    ops.initProject({ root });
    assert.equal(ops.decisionModuleOn(loadProject({ root })), false);
    ops.setDecisionModule(loadProject({ root }), true);
    assert.equal(ops.decisionModuleOn(loadProject({ root })), true);
    ops.setDecisionModule(loadProject({ root }), false);
    assert.equal(loadProject({ root }).cfg.decisions.laneRouter.enabled, false);
    assert.equal(loadProject({ root }).cfg.decisions.laneRouter.minCasesToClose, 100, 'the other settings are kept');
    assert.match(ops.DECISION_MODULE_NOTE, /typesafe\.ai/);
    // answered in advance at init
    const other = project();
    try {
      ops.initProject({ root: other, decisionModule: true });
      assert.equal(ops.decisionModuleOn(loadProject({ root: other })), true);
    } finally {
      rmSync(other, { recursive: true, force: true });
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('migrate carries the project\'s own files and settings, converts its config and finds its areas', () => {
  const root = project();
  try {
    const old = join(root, '.ai-factory');
    const put = (rel, text) => {
      mkdirSync(join(old, rel, '..'), { recursive: true });
      writeFileSync(join(old, rel), text);
    };
    mkdirSync(join(root, 'web/src/a'), { recursive: true });
    mkdirSync(join(root, 'web/src/b'), { recursive: true });
    put('docs/20-tasks/TODO.md', '# mine\nsee .ai-factory/docs/00-product/PRODUCT-VISION.md and .ai-factory-ide\nlint: node .ai-factory/loop/lib/lint-new.mjs web\n');
    put('docs/00-product/PRODUCT-VISION.md', '# our product\n');
    put('docs/50-standards/LANES.md', 'old protocol\n');
    put('docs/50-standards/BACKEND.md', 'our backend rules\n');
    put('templates/features.yaml', 'list_page:\n  repo: web\n  status: certified\n  verify:\n    web: node ../.ai-factory/loop/lib/lint-new.mjs .\n');
    put('docs/50-standards/PATTERNS.md', 'Each entry is in templates/features.yaml.\n');
    put('e2e-recovered/MANIFEST.md', '# probes\nrun .ai-factory/e2e-recovered/smoke/probe.cjs\n');
    put('e2e-recovered/smoke/probe.cjs', "require('../../.ai-factory/x');\n");
    put('history/p1/TODO.md', 'old backlog\n');
    put('loop/journal/2026-01-01-run-1.md', 'ran\n');
    put('loop/decisions/calibration/case-1.json', '{}\n');
    put('loop/loop.config.json', JSON.stringify({ milestones: ['panel'], models: { srpe: 'opus', task: 'sonnet' }, caps: { taskTimeoutMinutes: 99 }, decisions: { laneRouter: { enabled: true, shadowAfterCases: 100 } }, alwaysAllow: ['.ai-factory/docs', 'CLAUDE.md'] }));
    put('loop/run.mjs', '// old driver\n');
    put('agents/nest-builder.md', '---\nname: nest-builder\ndescription: Builds the backend part.\ntools: Read, Write\n---\nreads .ai-factory/docs\n');
    put('agents/docs-scribe.md', 'old agent\n');
    put('factory.config.json', JSON.stringify({ project: 'shop', scope: 'the shop', verify: { typecheck: 'npm run typecheck', lint: 'node .ai-factory/loop/lib/lint-new.mjs <areaRoot>' }, packages: {} }));
    writeFileSync(join(root, 'CLAUDE.md'), 'kit in .ai-factory/, ide in .ai-factory-ide/\n');
    execFileSync('git', ['-C', root, 'add', '-A']);

    const dry = ops.migrateProject({ root, dryRun: true });
    assert.ok(!existsSync(join(root, '.patternflow-ai-factory')), 'a dry run writes nothing');
    assert.deepEqual(dry.agents, ['nest-builder']);
    assert.deepEqual(dry.kept, ['docs/50-standards/LANES.md']);
    assert.deepEqual(dry.outside, ['CLAUDE.md']);
    assert.equal(dry.decisionsCarried, true);
    assert.equal(dry.name, 'shop');

    const r = ops.migrateProject({ root, rewriteRefs: true });
    const kit = join(root, '.patternflow-ai-factory');
    const read = (rel) => readFileSync(join(kit, rel), 'utf8');
    assert.equal(read('docs/20-tasks/TODO.md'), '# mine\nsee .patternflow-ai-factory/docs/00-product/PRODUCT-VISION.md and .ai-factory-ide\nlint: patternflow lint-new web\n');
    assert.equal(read('docs/50-standards/BACKEND.md'), 'our backend rules\n');
    assert.notEqual(read('docs/50-standards/LANES.md'), 'old protocol\n', 'kit protocols come from PatternFlow');
    // the YAML registry is converted to JSON (no optional package needed), the original kept
    assert.equal(JSON.parse(read('templates/features.json')).list_page.verify.web, 'patternflow lint-new .');
    assert.ok(!existsSync(join(kit, 'templates/features.yaml')));
    assert.ok(existsSync(join(kit, 'history/old-kit/templates/features.yaml')));
    assert.equal(read('docs/50-standards/PATTERNS.md'), 'Each entry is in templates/features.json.\n');
    assert.equal(read('e2e/MANIFEST.md'), '# probes\nrun .patternflow-ai-factory/e2e/smoke/probe.cjs\n');
    assert.equal(read('e2e/smoke/probe.cjs'), "require('../../.patternflow-ai-factory/x');\n");
    assert.equal(read('history/p1/TODO.md'), 'old backlog\n');
    assert.ok(existsSync(join(kit, 'history/old-kit/factory.config.json')));
    assert.ok(existsSync(join(kit, 'loop/journal/2026-01-01-run-1.md')));
    assert.ok(existsSync(join(kit, 'loop/decisions/calibration/case-1.json')));
    assert.ok(!existsSync(join(kit, 'loop/run.mjs')));
    assert.match(read('agents/nest-builder.md'), /reads \.patternflow-ai-factory\/docs/, "the project's own agent is carried");
    assert.notEqual(read('agents/docs-scribe.md'), 'old agent\n', 'a shipped agent comes from PatternFlow');
    assert.ok(existsSync(join(root, '.claude/agents/nest-builder.md')));
    assert.equal(readFileSync(join(root, 'CLAUDE.md'), 'utf8'), 'kit in .patternflow-ai-factory/, ide in .ai-factory-ide/\n');
    assert.ok(r.left.includes('loop/run.mjs'));

    const p = loadProject({ root });
    assert.equal(p.name, 'shop');
    assert.equal(p.factory.scope, 'the shop');
    assert.equal(p.factory.verify.typecheck, 'npm run typecheck');
    assert.equal(p.factory.verify.lint, 'patternflow lint-new <repoRoot>');
    assert.deepEqual(p.cfg.milestones, ['panel']);
    assert.deepEqual([p.cfg.models.srpe, p.cfg.models.task], ['strong', 'balanced']);
    assert.equal(p.cfg.caps.taskTimeoutMinutes, 99);
    assert.equal(p.cfg.decisions.laneRouter.shadowAfterCases, 100);
    assert.equal(ops.decisionModuleOn(p), true, "the old kit's choice is kept");
    assert.ok(p.cfg.alwaysAllow.includes('CLAUDE.md'));
    assert.ok(!p.cfg.alwaysAllow.some((a) => a.startsWith('.ai-factory')));
    assert.deepEqual(p.cfg.repos.primary.areas, { web: 'web' });
    assert.deepEqual(p.sides.map((s) => [s.id, s.repo]), [['web', 'app']]);
    assert.ok(existsSync(join(old, 'loop/run.mjs')), 'the old folder is left as it was');
    assert.throws(() => ops.migrateProject({ root }), /already exists/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('areas: one repository in parts is the sides of the registry, each with its folder', () => {
  const root = project();
  try {
    ops.initProject({ root });
    const cfgPath = join(root, '.patternflow-ai-factory/loop/loop.config.json');
    const cfg = JSON.parse(readFileSync(cfgPath, 'utf8'));
    cfg.repos.primary.areas = { frontend: 'frontend', backend: 'backend' };
    writeFileSync(cfgPath, JSON.stringify(cfg));
    for (const d of ['frontend/src/a', 'frontend/src/b', 'backend/src/a', 'backend/src/b']) mkdirSync(join(root, d), { recursive: true });
    writeFileSync(
      join(root, '.patternflow-ai-factory/templates/features.json'),
      JSON.stringify({
        list_page: { kind: 'page', repo: 'frontend', status: 'certified', description: 'list', exemplar: { frontend: ['src/a'] }, instances: { frontend: ['src/a', 'src/b'] }, files: { frontend: ['src/<name>/index.tsx'] }, slots: ['name'], verify: { frontend: 'npm run typecheck' }, docs: ['docs/50-standards/PATTERNS.md#list-page'], pairs: ['list_api'], notes: [] },
        list_api: { kind: 'page', repo: 'backend', status: 'certified', description: 'api', exemplar: { backend: ['src/a'] }, instances: { backend: ['src/a', 'src/b'] }, files: { backend: ['src/<name>.ts'] }, slots: ['name'], verify: { backend: 'npm run build' }, docs: ['docs/50-standards/PATTERNS.md#list-api'], pairs: ['list_page'], notes: [] },
      })
    );
    writeFileSync(join(root, '.patternflow-ai-factory/docs/50-standards/PATTERNS.md'), '# Patterns\n\n## List page\n\nRegistry: list_page\n\n## List api\n\nRegistry: list_api\n');
    const p = loadProject({ root });
    assert.deepEqual(p.sides.map((s) => s.id), ['frontend', 'backend']);
    assert.equal(p.sides[1].root, join(root, 'backend'));
    const out = spawnSync(process.execPath, [join(import.meta.dirname, '..', 'engine', 'validate-registry.mjs')], { cwd: root, encoding: 'utf8' });
    assert.equal(out.status, 0, out.stdout + out.stderr);
    assert.match(out.stdout, /registry OK - 2 entries/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('repair writes missing kit files again, replaces the kit\'s own, and leaves the project\'s alone', () => {
  const root = project();
  try {
    ops.initProject({ root, vendor: true });
    const kit = join(root, '.patternflow-ai-factory');
    const lanes = join(kit, 'docs/50-standards/LANES.md');
    const original = readFileSync(lanes, 'utf8');
    writeFileSync(lanes, 'broken\n');
    rmSync(join(kit, 'docs/50-standards/EVENT-SCHEMA.md'));
    rmSync(join(kit, 'kit/schemas'), { recursive: true });
    writeFileSync(join(kit, 'agents/docs-scribe.md'), readFileSync(join(kit, 'agents/docs-scribe.md'), 'utf8') + '\nmine\n');
    writeFileSync(join(kit, 'docs/00-product/PRODUCT-VISION.md'), '# ours\n');
    writeFileSync(join(kit, 'docs/20-tasks/TODO.md'), '# backlog\n');
    const cfg = join(kit, 'loop/loop.config.json');
    writeFileSync(cfg, readFileSync(cfg, 'utf8').replace('"minCasesToClose": 100', '"minCasesToClose": 7'));

    const dry = ops.repairProject({ root, dryRun: true });
    assert.deepEqual(dry.restored, ['docs/50-standards/EVENT-SCHEMA.md']);
    assert.deepEqual(dry.updated, ['docs/50-standards/LANES.md']);
    assert.deepEqual(dry.differ, ['agents/docs-scribe.md']);
    assert.equal(readFileSync(lanes, 'utf8'), 'broken\n', 'a dry run writes nothing');

    const r = ops.repairProject({ root });
    assert.equal(r.vendored, true);
    assert.equal(readFileSync(lanes, 'utf8'), original);
    assert.ok(existsSync(join(kit, 'docs/50-standards/EVENT-SCHEMA.md')));
    assert.ok(existsSync(join(kit, 'kit/schemas/loop.config.schema.json')), 'the vendored engine is whole again');
    assert.match(readFileSync(join(kit, 'agents/docs-scribe.md'), 'utf8'), /mine/);
    assert.equal(readFileSync(join(kit, 'docs/00-product/PRODUCT-VISION.md'), 'utf8'), '# ours\n');
    assert.equal(readFileSync(join(kit, 'docs/20-tasks/TODO.md'), 'utf8'), '# backlog\n');
    assert.equal(loadProject({ root }).cfg.decisions.laneRouter.minCasesToClose, 7);

    assert.deepEqual(ops.repairProject({ root, all: true }).updated, ['agents/docs-scribe.md']);
    assert.doesNotMatch(readFileSync(join(kit, 'agents/docs-scribe.md'), 'utf8'), /mine/);
    const clean = ops.repairProject({ root });
    assert.deepEqual([clean.restored, clean.updated, clean.differ], [[], [], []]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('init takes the remote default branch only when it exists here, else the branch checked out', () => {
  const remote = project(); // its HEAD is "trunk"
  const root = mkdtempSync(join(tmpdir(), 'factory-ops-clone-'));
  try {
    execFileSync('git', ['-C', remote, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-q', '--allow-empty', '-m', 'init']);
    execFileSync('git', ['-C', remote, 'branch', '-q', 'feature/x']);
    execFileSync('git', ['-C', remote, 'checkout', '-q', 'feature/x']);
    // the clone checks out "trunk"; origin/HEAD points at feature/x, which has no local branch
    execFileSync('git', ['clone', '-q', '--branch', 'trunk', remote, root]);
    ops.initProject({ root });
    assert.equal(loadProject({ root }).baseBranch, 'trunk');
  } finally {
    rmSync(remote, { recursive: true, force: true });
    rmSync(root, { recursive: true, force: true });
  }
});
