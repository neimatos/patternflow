// The kit's formats as JSON Schemas: the templates, the events the driver writes and the
// control commands the CLI writes all match them; a config from a newer kit is refused.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadSchema, validate, SCHEMA_VERSION } from '../engine/lib/schema.mjs';
import { loadProject } from '../engine/lib/project.mjs';
import * as ops from '../bin/ops.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const json = (p) => JSON.parse(readFileSync(join(root, p), 'utf8'));

test('every schema file is valid JSON with a title; the templates match their schemas', () => {
  for (const f of readdirSync(join(root, 'schemas'))) assert.ok(json(`schemas/${f}`).title, f);
  assert.deepEqual(validate(json('template/loop.config.json'), loadSchema('loop.config')), []);
  assert.deepEqual(validate(json('template/factory.config.json'), loadSchema('factory.config')), []);
  assert.equal(json('template/loop.config.json').schemaVersion, SCHEMA_VERSION);
});

test('the schema names the wrong key and value precisely', () => {
  const cfg = json('template/loop.config.json');
  cfg.records.publish = 'always';
  cfg.maxTasksPerRun = 0;
  cfg.provider = { id: 'command', command: [], colour: 'red' };
  const issues = validate(cfg, loadSchema('loop.config')).join('\n');
  assert.match(issues, /\$\.records\.publish: must be one of "push", "commit", "off"/);
  assert.match(issues, /\$\.maxTasksPerRun: must be at least 1/);
  assert.match(issues, /\$\.provider/);
  const ok = { ...json('template/loop.config.json'), provider: { id: 'command', command: ['codex', 'exec', '-'], models: { balanced: 'm' } } };
  assert.deepEqual(validate(ok, loadSchema('loop.config')), []);
});

test('control commands written by the CLI and registry entries match their schemas', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pf-schema-'));
  try {
    execFileSync('git', ['init', '-q', '-b', 'main', dir]);
    ops.initProject({ root: dir, name: 'demo' });
    const project = loadProject({ root: dir });
    const schema = loadSchema('control-command');
    for (const [cmd, args] of [['pause', {}], ['skip', { task: 'T-1' }], ['approve', { milestone: 'm1' }], ['start_task', { task: 'T-2' }]]) {
      const file = ops.writeControl(project, cmd, args);
      assert.deepEqual(validate(JSON.parse(readFileSync(file, 'utf8')), schema), [], cmd);
    }
    assert.notDeepEqual(validate({ cmd: 'skip' }, schema), []);
    const entry = { kind: 'page', repo: 'app', status: 'seed', block: 'core/data-table', description: 'Data table', exemplar: {}, instances: {}, files: {}, slots: [], verify: {}, docs: [], pairs: [], notes: [] };
    assert.deepEqual(validate(entry, loadSchema('registry-entry')), []);
    assert.match(validate({ ...entry, status: 'done' }, loadSchema('registry-entry')).join(), /status: must be one of/);
    // a config written by a newer kit is refused with a clear message
    const cfgPath = join(dir, '.patternflow-ai-factory', 'loop', 'loop.config.json');
    writeFileSync(cfgPath, JSON.stringify({ ...JSON.parse(readFileSync(cfgPath, 'utf8')), schemaVersion: SCHEMA_VERSION + 1 }));
    assert.throws(() => loadProject({ root: dir }), /schemaVersion 2 is newer than this PatternFlow reads \(1\); upgrade PatternFlow/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('every event the driver writes in a run matches the event schema', async () => {
  const { makeSandbox, runDriver } = await import('../engine/lib/test/sandbox.mjs');
  const s = makeSandbox({ claude: 'console.log(JSON.stringify({ result: "ok", session_id: "s", total_cost_usd: 0.01 }));' });
  try {
    runDriver(s, ['--smoke']);
    const dir = join(s.fe.work, '.patternflow-ai-factory', 'loop', 'journal');
    const lines = readdirSync(dir).filter((f) => f.endsWith('.ndjson')).flatMap((f) => readFileSync(join(dir, f), 'utf8').split('\n').filter(Boolean));
    assert.ok(lines.length >= 3, 'the run wrote events');
    const schema = loadSchema('event');
    for (const l of lines) assert.deepEqual(validate(JSON.parse(l), schema), [], l);
  } finally {
    rmSync(s.dir, { recursive: true, force: true });
  }
});

test('a corrupt run state stops the driver with what to do; the state is saved atomically', async () => {
  const { makeSandbox, runDriver } = await import('../engine/lib/test/sandbox.mjs');
  const { mkdirSync, existsSync } = await import('node:fs');
  const s = makeSandbox();
  try {
    const stateDir = join(s.fe.work, '.patternflow-ai-factory', 'loop', 'state');
    mkdirSync(stateDir, { recursive: true });
    writeFileSync(join(stateDir, 'state.json'), '{"tasks": {');
    const r = runDriver(s, ['--once']);
    assert.equal(r.code, 2);
    assert.match(r.out, /state\.json is not valid JSON/);
    assert.match(r.out, /Move the file aside/);
    assert.equal(existsSync(join(stateDir, 'state.json.tmp')), false);
  } finally {
    rmSync(s.dir, { recursive: true, force: true });
  }
});

test('the demo builds a valid project whose run matches the event schema', () => {
  const out = execFileSync(process.execPath, [join(root, 'scripts', 'demo.mjs'), '--no-serve'], { encoding: 'utf8' });
  const dir = /Demo project: (.+)/.exec(out)[1].trim();
  try {
    const journal = join(dir, '.patternflow-ai-factory', 'loop', 'journal');
    const lines = readFileSync(join(journal, '2026-01-15-run-1.ndjson'), 'utf8').split('\n').filter(Boolean);
    for (const l of lines) assert.deepEqual(validate(JSON.parse(l), loadSchema('event')), [], l);
    execFileSync(process.execPath, [join(root, 'engine', 'validate-registry.mjs'), '--project', dir], { encoding: 'utf8' });
    const timing = ops.phaseTimeline(lines.map((l) => JSON.parse(l)));
    assert.deepEqual(timing.tasks.map((t) => [t.task, t.lane, t.status]), [['T-001', 'novel', 'DONE'], ['T-002', 'pattern', 'DONE'], ['T-003', 'mechanical', 'DONE']]);
  } finally {
    rmSync(join(dir, '..'), { recursive: true, force: true });
  }
});
