// The dashboard snapshot: the page `serve` sends with the read API's answers embedded,
// the same answers the server gives, and nothing that reaches a network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';

delete process.env.FACTORY_BASE_BRANCH;
const home = mkdtempSync(join(tmpdir(), 'pf-home-'));
process.env.PATTERNFLOW_HOME = home;
process.env.CLAUDE_CONFIG_DIR = join(home, 'claude');

const { loadProject } = await import('../engine/lib/project.mjs');
const ops = await import('../bin/ops.mjs');
const registry = await import('../server/registry.mjs');
const { readApi } = await import('../server/read-api.mjs');
const { buildSnapshot, SNAPSHOT_MARK } = await import('../server/snapshot.mjs');

const CLI = fileURLToPath(new URL('../bin/patternflow.mjs', import.meta.url));
const event = (runId, ts, kind, payload = {}) => JSON.stringify({ ts, runId, kind, payload });
function repo(runs = ['2026-01-01-run-1']) {
  const root = mkdtempSync(join(tmpdir(), 'pf-snap-'));
  execFileSync('git', ['init', '-q', '-b', 'main', root]);
  ops.initProject({ root, name: 'demo' });
  const dir = join(root, '.patternflow-ai-factory/loop/journal');
  mkdirSync(dir, { recursive: true });
  for (const runId of runs) {
    const day = runId.slice(0, 10);
    writeFileSync(
      join(dir, `${runId}.ndjson`),
      [event(runId, `${day}T00:00:00Z`, 'run.started'), event(runId, `${day}T00:01:00Z`, 'note', { text: 'a </script> in a run' }), event(runId, `${day}T00:05:00Z`, 'run.completed', { status: 'ok' })].join('\n') + '\n'
    );
    writeFileSync(join(dir, `${runId}.md`), `# ${runId}\n`);
  }
  return root;
}
const embedded = (html) => {
  const m = /const SNAP = (.*);\n/.exec(html);
  assert.ok(m, 'the page carries the snapshot');
  return JSON.parse(m[1]);
};

test('the snapshot is the served page with the read API answers of the project embedded', () => {
  const root = repo();
  try {
    const project = loadProject({ root });
    const snap = buildSnapshot({ project, now: new Date('2026-02-03T04:05:06Z') });
    const page = readFileSync(fileURLToPath(new URL('../server/public/index.html', import.meta.url)), 'utf8');
    assert.ok(page.includes(SNAPSHOT_MARK), 'the served page has the mark and no data');

    // the same page: only the mark and the brand files differ
    const [head, tail] = page.split(SNAPSHOT_MARK);
    assert.ok(snap.html.endsWith(tail), 'everything after the data is the served page');
    assert.ok(snap.html.includes(head.slice(head.indexOf('<nav id="tabs">'))), 'so is everything from the tabs to the data');
    assert.ok(snap.html.startsWith('<!DOCTYPE html>') || snap.html.startsWith('<!doctype html>'));

    const data = embedded(snap.html);
    const id = registry.slug(basename(root));
    assert.equal(data.project, id);
    assert.equal(data.at, '2026-02-03T04:05:06.000Z');
    assert.deepEqual(data.runs, { total: 1, full: 1 });

    // every answer is what the server would send for that path
    const entries = () => [{ id, root }];
    for (const path of [`/api/p/${id}/runs`, `/api/p/${id}/tasks`, `/api/p/${id}/gates`, `/api/p/${id}/registry`, `/api/p/${id}/box`, `/api/p/${id}/timing?tasks=15`, `/api/p/${id}/runs/2026-01-01-run-1/events`, `/api/p/${id}/runs/2026-01-01-run-1/gantt`, `/api/p/${id}/runs/2026-01-01-run-1/metrics`, '/api/docs', '/api/docs/running?lang=pt-BR'])
      assert.deepEqual(data.api[path], JSON.parse(JSON.stringify(readApi(path, { entries }).body)), path);
    assert.equal(data.api[`/api/p/${id}/runs/2026-01-01-run-1/journal`], '# 2026-01-01-run-1\n');
    assert.equal(data.api['/api/projects'].projects.length, 1, 'this project only, whatever the registry holds');
    for (const n of [10, 15, 30, 60]) assert.ok(data.api[`/api/p/${id}/timing?tasks=${n}`], `timing of ${n}`);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('the snapshot reaches no network and no text of a run can end its script', () => {
  const root = repo();
  try {
    const { html } = buildSnapshot({ project: loadProject({ root }) });
    const [shell, rest] = html.split('const SNAP = ');
    const json = rest.slice(0, rest.indexOf(';\n'));
    assert.ok(!json.includes('<'), 'no < in the embedded data');
    assert.match(JSON.stringify(embedded(html).api), /a <\/script> in a run/, 'and the text itself is intact');
    // brand files and document images are inlined; nothing points at the server
    assert.ok(!/(src|href)="\/(?!\/)/.test(shell), 'no root-relative file in the markup');
    assert.match(shell, /src="data:image\/svg\+xml;base64,/);
    for (const uri of Object.values(embedded(html).images)) assert.match(uri, /^data:image\/(png|svg\+xml);base64,/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('older runs and sessions are left out first: by count and by the size limit', () => {
  const root = repo(['2026-01-01-run-1', '2026-01-02-run-1', '2026-01-03-run-1']);
  try {
    const project = loadProject({ root });
    const id = registry.slug(basename(root));
    const two = embedded(buildSnapshot({ project, runs: 2 }).html);
    assert.deepEqual(two.runs, { total: 3, full: 2 });
    assert.ok(two.api[`/api/p/${id}/runs/2026-01-03-run-1/events`], 'the newest run is in full');
    assert.ok(!two.api[`/api/p/${id}/runs/2026-01-01-run-1/events`], 'the oldest is not');
    assert.ok(two.api[`/api/p/${id}/runs/2026-01-01-run-1/gantt`], 'but its summary, phases and metrics are there');
    assert.ok(two.api[`/api/p/${id}/runs/2026-01-01-run-1`]);

    // a limit the small answers already fill: no run in full, no image, still a page
    const tight = buildSnapshot({ project, maxBytes: 1 });
    assert.deepEqual(embedded(tight.html).runs, { total: 3, full: 0 });
    assert.deepEqual(embedded(tight.html).images, {});
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('`serve --snapshot` writes the file, starts no server and leaves the registry alone', () => {
  const root = repo();
  try {
    const out = join(root, 'out', 'dashboard.html');
    const r = spawnSync(process.execPath, [CLI, 'serve', '--snapshot', out, '--project', root, '--runs', '1'], { encoding: 'utf8', timeout: 60000 });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /snapshot of [a-z0-9-]+: .*dashboard\.html \(\d+\.\d MB\), 1 of 1 run\(s\) and 0 of 0 session\(s\) in full/);
    assert.ok(existsSync(out));
    assert.deepEqual(embedded(readFileSync(out, 'utf8')).runs, { total: 1, full: 1 });
    assert.deepEqual(registry.listProjects(), [], 'no project was registered');

    const bad = spawnSync(process.execPath, [CLI, 'serve', '--snapshot', out, '--project', root, '--runs', 'many'], { encoding: 'utf8', timeout: 60000 });
    assert.notEqual(bad.status, 0);
    assert.match(bad.stderr + bad.stdout, /--runs takes a number/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('the read routes answer through one function, and only read routes', () => {
  const root = repo();
  try {
    const entries = () => [{ id: 'demo', root }];
    assert.equal(readApi('/api/p/demo/runs', { entries }).code, 200);
    assert.equal(readApi('/api/p/other/runs', { entries }).code, 404);
    assert.equal(readApi('/api/p/demo/runs/not-a-run', { entries }).code, 400);
    assert.equal(readApi('/api/p/demo/runs/2026-09-09-run-9', { entries }).code, 404);
    assert.equal(readApi('/api/docs/no-such-doc', { entries }).code, 404);
    // what streams or changes something is not answered here
    for (const path of ['/api/p/demo/events/stream', '/api/p/demo/fetch', '/api/p/demo/control', '/api/p/demo/run', '/api/p/demo/gates/T-1/answer', '/api/other'])
      assert.equal(readApi(path, { entries }), null, path);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
