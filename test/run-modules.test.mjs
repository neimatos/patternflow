// The driver's modules (engine/run/): registry and lane from the plan, text blocks,
// prompts, git helpers, session process and cost accounting. Each is pure or close to it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { registryTools } from '../engine/run/registry.mjs';
import { extractBlock, firstJsonObject, tree } from '../engine/run/text.mjs';
import { promptLoader } from '../engine/run/prompts.mjs';
import { porcelain, remoteRefChanges } from '../engine/run/git.mjs';
import { costDelta, spawnSession } from '../engine/run/session.mjs';

const ENTRY = (extra = {}) => ({ kind: 'page', repo: 'app', status: 'certified', exemplar: { app: 'src/a' }, files: { app: ['src/a/x.ts'] }, ...extra });

test('lane from the plan: pattern with known keys, novel for a unit without analogue or a seed, issues otherwise', () => {
  const t = registryTools({ FE: '/r/app', BE: null, P: 'app', S: null });
  const registry = { entries: { list_page: ENTRY(), table: ENTRY({ status: 'seed', block: 'core/data-table' }) } };
  const plan = (o) => ({ lane: 'pattern', units: [{ unit: 'orders list', match: 'exact', key: 'list_page' }], ...o });
  const ok = t.laneFromPlan(plan(), registry).routed;
  assert.deepEqual([ok.lane, ok.exemplar, ok.units.length, ok.units[0].repo], ['pattern', 'list_page', 1, 'app']);
  assert.equal(t.laneFromPlan(plan({ units: [{ unit: 'chart', match: 'none' }] }), registry).routed.lane, 'novel');
  assert.match(t.laneFromPlan(plan({ units: [{ unit: 'chart', match: 'none' }] }), registry, 'pattern').issue, /unit without analogue/);
  assert.match(t.laneFromPlan(plan({ units: [{ unit: 'x', match: 'exact', key: 'table' }] }), registry).routed.rationale, /seed block/);
  assert.match(t.laneFromPlan(plan({ units: [{ unit: 'x', match: 'exact', key: 'ghost' }] }), registry).issue, /ghost not in registry/);
  assert.match(t.laneFromPlan({ lane: 'fast' }, registry).issue, /unknown/);
  assert.match(t.laneFromPlan({}, registry).issue, /no lane/);
});

test('registry: entries under entries/patterns, per-repo fields with a secondary repo', () => {
  const t = registryTools({ FE: '/r/app', BE: '/r/api', P: 'app', S: 'api' });
  assert.deepEqual(Object.keys(t.registryEntries({ version: 2, entries: { a: {}, b: {} } })), ['a', 'b']);
  const both = { repo: 'both', files: ['src/x.ts', '../api/src/y.ts'] };
  assert.deepEqual(t.entryRepos(both), ['api', 'app']);
  assert.deepEqual(t.perRepo(both, 'files', 'api'), ['../api/src/y.ts']);
  assert.deepEqual(t.perRepo({ files: { api: 'src/z.ts' } }, 'files', 'api'), ['src/z.ts']);
  assert.equal(t.repoRel('api', 'src/z.ts'), '../api/src/z.ts');
});

test('text: fenced result blocks, the first JSON object, a directory listing', () => {
  assert.deepEqual(extractBlock('x\n```LOOP-RESULT\n{"status":"DONE"}\n```', 'LOOP-RESULT'), { status: 'DONE' });
  assert.equal(extractBlock('```LOOP-RESULT\nnot json```', 'LOOP-RESULT'), null);
  assert.deepEqual(firstJsonObject('Here: ```json\n{"lane":"pattern","note":"a } in text"} trailing'), { lane: 'pattern', note: 'a } in text' });
  assert.equal(firstJsonObject('no object'), null);
  const dir = mkdtempSync(join(tmpdir(), 'pf-tree-'));
  try {
    mkdirSync(join(dir, 'src', 'deep', 'deeper'), { recursive: true });
    writeFileSync(join(dir, 'src', 'a.ts'), '');
    assert.deepEqual(tree(dir, 2).split('\n'), ['src/', 'src/a.ts', 'src/deep/']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('prompts: the project overrides a template; placeholders filled; conventions first', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pf-prompts-'));
  try {
    mkdirSync(join(dir, 'own'));
    mkdirSync(join(dir, 'kit'));
    writeFileSync(join(dir, 'kit', '_conventions.md'), 'RULES {{base}}');
    writeFileSync(join(dir, 'kit', 'task.md'), 'kit task {{task}}');
    writeFileSync(join(dir, 'own', 'task.md'), 'own task {{task}} on {{base}}');
    const p = promptLoader({ dirs: [join(dir, 'own'), join(dir, 'kit')] });
    assert.equal(p.prompt('task', { task: 'T-1', base: 'main' }), 'RULES main\nown task T-1 on main');
    assert.equal(p.fragment('_conventions', { base: 'dev' }), 'RULES dev');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('git: the driver files never count as work; moved remote refs are found', () => {
  const root = mkdtempSync(join(tmpdir(), 'pf-git-'));
  try {
    execFileSync('git', ['init', '-q', '-b', 'main', root]);
    mkdirSync(join(root, '.patternflow-ai-factory', 'loop', 'journal'), { recursive: true });
    writeFileSync(join(root, '.patternflow-ai-factory', 'loop', 'journal', 'old.md'), 'x');
    execFileSync('git', ['-C', root, 'add', '-A']);
    execFileSync('git', ['-C', root, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'init']);
    writeFileSync(join(root, '.patternflow-ai-factory', 'loop', 'journal', 'r.md'), 'x');
    writeFileSync(join(root, 'work.txt'), 'x');
    const lines = porcelain(root, { ignore: ['.patternflow-ai-factory/loop/journal/'] });
    assert.deepEqual(lines, ['?? work.txt']);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
  assert.deepEqual(remoteRefChanges({ 'app:origin/main': 'a', 'app:origin/x': 'b' }, { 'app:origin/main': 'c', 'app:origin/y': 'd' }).sort(), ['app:origin/main', 'app:origin/x', 'app:origin/y']);
});

test('session: the prompt goes to stdin, output is collected, the time cap stops the process', { skip: process.platform === 'win32' }, async () => {
  const echo = await spawnSession({ command: `"${process.execPath}" -e "process.stdin.pipe(process.stdout)"`, stdin: 'hello', cwd: tmpdir(), env: process.env });
  assert.deepEqual([echo.code, echo.out, echo.timedOut], [0, 'hello', false]);
  const started = Date.now();
  const slow = await spawnSession({ command: `"${process.execPath}" -e "setTimeout(() => {}, 60000)"`, stdin: '', cwd: tmpdir(), env: process.env, timeoutMin: 0.01 });
  assert.equal(slow.timedOut, true);
  assert.ok(Date.now() - started < 15000, `the time cap stopped the process (${Date.now() - started} ms)`);
});

test('cost: only the delta of a running total counts; an unknown baseline counts 0', () => {
  const totals = { s1: 1 };
  assert.deepEqual(costDelta({ costTotal: 1.5, costKey: 's1', totals }), { cost: 0.5, baselineUnknown: false });
  assert.equal(totals.s1, 1.5);
  assert.deepEqual(costDelta({ costTotal: 3, costKey: 's2', resume: 'old', totals }), { cost: 0, baselineUnknown: true });
  assert.deepEqual([totals.s2, totals.old], [3, 3]);
  // resumed under another id: the resumed id's total is the baseline
  assert.equal(costDelta({ costTotal: 4, costKey: 'new', resume: 's1', totals }).cost, 2.5);
});
