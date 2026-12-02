// Fixtures for what goes wrong outside the happy path: an old config, a driver killed
// mid-session, a second driver, truncated or invalid files, many writers at once, and a
// DONE rotation whose commit fails. Each one ends in a known state, never a stuck project.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as ops from '../bin/ops.mjs';
import { loadProject } from '../engine/lib/project.mjs';
import { loadProvider } from '../engine/providers/index.mjs';
import { deprecations } from '../engine/lib/deprecations.mjs';
import { readRun } from '../server/history.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const CLI = join(root, 'bin', 'patternflow.mjs');
const ENGINE = join(root, 'engine', 'run.mjs');
// A fake `claude` for the Sr. PE: READY to the bootstrap, no plan to the planning prompt.
const SRPE_QUIET = `let i = ''; process.stdin.on('data', (d) => (i += d)); process.stdin.on('end', () => process.stdout.write(JSON.stringify({ result: /Plan the next unit/.test(i) ? 'no plan here' : 'READY', session_id: 's' })));`;

function gitProject() {
  const dir = mkdtempSync(join(tmpdir(), 'pf-fix-'));
  spawnSync('git', ['init', '-q', '-b', 'main', dir]);
  ops.initProject({ root: dir, name: 'fix' });
  return dir;
}
const setCfg = (dir, change) => {
  const p = join(dir, '.patternflow-ai-factory', 'loop', 'loop.config.json');
  const cfg = JSON.parse(readFileSync(p, 'utf8'));
  change(cfg);
  writeFileSync(p, JSON.stringify(cfg, null, 2));
};

test('migration: a config of the old form still loads, and doctor names what to change', () => {
  const dir = gitProject();
  try {
    setCfg(dir, (cfg) => {
      delete cfg.schemaVersion;
      delete cfg.provider;
      cfg.claudeBin = '/opt/claude/bin/claude';
      cfg.models = { ...cfg.models, srpe: 'opus', task: 'sonnet' };
    });
    mkdirSync(join(dir, '.ai-factory'));
    const p = loadProject({ root: dir });
    const provider = loadProvider(p.cfg);
    assert.match(provider.invocation({ promptText: 'x', model: 'strong' }).command, /^\/opt\/claude\/bin\/claude -p /, 'claudeBin is still read');
    assert.deepEqual(deprecations(p.cfg, dir).map((d) => d.what), ['`claudeBin`', '`models.srpe: "opus"`', '`models.task: "sonnet"`', 'the `.ai-factory/` folder']);
    const check = ops.doctor(dir).checks.find((c) => c.name === 'no deprecated settings');
    assert.equal(check.ok, null, 'a warning, not a failure');
    assert.match(check.detail, /`claudeBin` is deprecated since 0\.1\.0: use `provider/);
    // a config from a newer kit is refused, not half read
    setCfg(dir, (cfg) => (cfg.schemaVersion = 99));
    assert.throws(() => loadProject({ root: dir }), /schemaVersion 99 is newer than this PatternFlow reads/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('crash: a driver killed mid-session leaves a lock the next run takes over; a second driver is refused', async () => {
  const { makeSandbox, ENV } = await import('../engine/lib/test/sandbox.mjs');
  const slow = join(tmpdir(), `pf-slow-${process.pid}`);
  const started = join(tmpdir(), `pf-started-${process.pid}`);
  writeFileSync(slow, '');
  // While `slow` exists the fake session hangs (a session in flight); then it answers.
  const s = makeSandbox({
    claude: `const fs = require('node:fs'); if (fs.existsSync(${JSON.stringify(slow)})) { fs.writeFileSync(${JSON.stringify(started)}, String(process.pid)); setTimeout(() => {}, 120000); } else { ${SRPE_QUIET} }`,
  });
  const env = { ...ENV, PATH: `${s.bin}:${process.env.PATH}`, FACTORY_PROJECT_ROOT: s.fe.work, FACTORY_SECONDARY_ROOT: s.be.work };
  const runSync = (args) => spawnSync(process.execPath, [ENGINE, ...args], { cwd: s.fe.work, encoding: 'utf8', env, timeout: 60000 });
  const lock = join(s.fe.work, '.patternflow-ai-factory', 'loop', 'state', 'run.lock');
  let first;
  try {
    first = spawn(process.execPath, [ENGINE, '--once'], { cwd: s.fe.work, env, stdio: 'ignore' });
    for (let i = 0; i < 200 && !existsSync(started); i++) await new Promise((r) => setTimeout(r, 100));
    assert.ok(existsSync(started), 'the session started');
    assert.ok(existsSync(lock), 'the driver holds the lock');
    const second = runSync(['--once']);
    assert.equal(second.status, 2);
    assert.match(second.stderr, /another loop driver \(pid \d+\) is running on this checkout/);
    first.kill('SIGKILL');
    await new Promise((r) => first.on('exit', r));
    try {
      process.kill(Number(readFileSync(started, 'utf8')), 'SIGKILL');
    } catch {
      /* already gone */
    }
    assert.ok(existsSync(lock), 'a killed driver leaves its lock behind');
    const statePath = join(s.fe.work, '.patternflow-ai-factory', 'loop', 'state', 'state.json');
    if (existsSync(statePath)) JSON.parse(readFileSync(statePath, 'utf8')); // never half written
    rmSync(slow);
    const next = runSync(['--once']);
    assert.notEqual(next.status, 2, next.stderr);
    const jdir = join(s.fe.work, '.patternflow-ai-factory', 'loop', 'journal');
    const journal = readdirSync(jdir).filter((f) => f.endsWith('.md')).map((f) => readFileSync(join(jdir, f), 'utf8')).join('\n');
    assert.match(journal, /returned no LOOP-PLAN/, 'the next run went on to plan');
  } finally {
    first?.kill('SIGKILL');
    for (const f of [slow, started]) rmSync(f, { force: true });
    rmSync(s.dir, { recursive: true, force: true });
  }
});

test('corruption: invalid lines in a ledger, an invalid control file', async () => {
  const dir = gitProject();
  try {
    const p = loadProject({ root: dir });
    const ledger = join(dir, '.patternflow-ai-factory', 'loop', 'journal', 'r1.ndjson');
    const ev = (kind) => JSON.stringify({ ts: '2026-01-01T00:00:00Z', kind, runId: 'r1' });
    writeFileSync(ledger, [ev('run.started'), '{"ts": "2026-01-01', 'not json at all', ev('task.started'), '{"kind": "task.comp'].join('\n'));
    const run = readRun(p, 'r1');
    assert.deepEqual(run.events.map((e) => e.kind), ['run.started', 'task.started'], 'the valid lines, in order');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  // the driver drops a control file it cannot parse and goes on
  const { makeSandbox, runDriver } = await import('../engine/lib/test/sandbox.mjs');
  const s = makeSandbox({ claude: SRPE_QUIET });
  try {
    const ctl = join(s.fe.work, '.patternflow-ai-factory', 'state', 'control');
    mkdirSync(ctl, { recursive: true });
    writeFileSync(join(ctl, '0001-pause-bad.json'), '{"cmd": "pau');
    const r = runDriver(s, ['--once']);
    assert.match(r.journal, /returned no LOOP-PLAN/, 'the run went on');
    assert.ok(!existsSync(join(ctl, '0001-pause-bad.json')), 'the bad file is removed');
    const current = readFileSync(join(s.fe.work, '.patternflow-ai-factory', 'state', 'events', 'current.ndjson'), 'utf8');
    assert.match(current, /"kind":"control\.rejected"[^\n]*0001-pause-bad\.json/);
  } finally {
    rmSync(s.dir, { recursive: true, force: true });
  }
});

test('concurrency: twenty control commands written at once are twenty whole files', async () => {
  const dir = gitProject();
  try {
    const one = () => new Promise((done) => spawn(process.execPath, [CLI, 'control', 'pause', '--project', dir], { stdio: 'ignore' }).on('exit', done));
    const codes = await Promise.all(Array.from({ length: 20 }, one));
    assert.deepEqual([...new Set(codes)], [0]);
    const ctl = join(dir, '.patternflow-ai-factory', 'state', 'control');
    const files = readdirSync(ctl);
    assert.equal(files.filter((f) => f.endsWith('.json')).length, 20);
    assert.equal(files.filter((f) => f.endsWith('.tmp')).length, 0, 'no half-written file left');
    for (const f of files) assert.equal(JSON.parse(readFileSync(join(ctl, f), 'utf8')).cmd, 'pause');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a DONE rotation whose commit fails puts both files back', async () => {
  const { makeSandbox, runDriver, g } = await import('../engine/lib/test/sandbox.mjs');
  const s = makeSandbox({ claude: SRPE_QUIET });
  try {
    const kit = join(s.fe.work, '.patternflow-ai-factory');
    setCfg(s.fe.work, (cfg) => (cfg.done = { maxLines: 50, keep: 1, archiveAtMilestone: true }));
    const doneFile = join(kit, 'docs', '20-tasks', 'DONE.md');
    const entries = Array.from({ length: 8 }, (_, n) => `---\n### [T-${n}] Task ${n}\n- completed: x | module: m\n- changed: x\n- commits: a\n- test: ok\n- spawned / out of scope: none`);
    const before = `# DONE\n\n${entries.join('\n\n')}\n`;
    writeFileSync(doneFile, before);
    g(s.fe.work, 'add', '--', doneFile);
    g(s.fe.work, 'commit', '-q', '-m', 'done entries');
    // a hook that refuses every commit
    writeFileSync(join(s.fe.work, '.git', 'hooks', 'pre-commit'), '#!/bin/sh\necho refused >&2\nexit 1\n', { mode: 0o755 });
    const r = runDriver(s, ['--once']);
    assert.match(r.journal, /\[done-archive\] not archived, files restored/, r.out);
    assert.equal(readFileSync(doneFile, 'utf8'), before, 'DONE.md as it was');
    assert.ok(!existsSync(join(kit, 'docs', '20-tasks', 'archive')) || !readdirSync(join(kit, 'docs', '20-tasks', 'archive')).length, 'no archive file left');
    assert.equal(g(s.fe.work, 'status', '--porcelain', '--', join(kit, 'docs')), '', 'nothing staged or changed');
  } finally {
    rmSync(s.dir, { recursive: true, force: true });
  }
});
