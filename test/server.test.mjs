// Dashboard data sources: the project registry, run history read from git refs and the
// session transcript reader.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

delete process.env.FACTORY_BASE_BRANCH;
const home = mkdtempSync(join(tmpdir(), 'pf-home-'));
process.env.PATTERNFLOW_HOME = home;
process.env.CLAUDE_CONFIG_DIR = join(home, 'claude');

const { loadProject } = await import('../engine/lib/project.mjs');
const ops = await import('../bin/ops.mjs');
const registry = await import('../server/registry.mjs');
const history = await import('../server/history.mjs');
const transcripts = await import('../engine/lib/transcripts.mjs');

const g = (cwd, ...a) => execFileSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8', stdio: 'pipe' });
function repo() {
  const root = mkdtempSync(join(tmpdir(), 'pf-proj-'));
  execFileSync('git', ['init', '-q', '-b', 'main', root]);
  ops.initProject({ root, name: 'demo' });
  g(root, 'add', '-A');
  g(root, 'commit', '-q', '-m', 'kit');
  return root;
}
const ledger = (runId, extra = []) =>
  [{ ts: '2026-01-01T00:00:00Z', runId, kind: 'run.started', payload: {} }, ...extra, { ts: '2026-01-01T00:05:00Z', runId, kind: 'run.completed', payload: { status: 'ok', totalUsd: 2 } }]
    .map((e) => JSON.stringify(e)).join('\n') + '\n';

test('the registry adds a project once, gives unique ids and refuses a folder without the kit', () => {
  const a = repo();
  try {
    const first = registry.addProject(a);
    assert.deepEqual(registry.addProject(a), first);
    assert.equal(registry.listProjects().length, 1);
    assert.throws(() => registry.addProject(tmpdir()), /has no \.patternflow-ai-factory folder/);
    assert.equal(registry.removeProject(first.id), true);
    assert.equal(registry.removeProject(first.id), false);
  } finally {
    rmSync(a, { recursive: true, force: true });
  }
});

test('a run that exists only on another branch is listed and readable from that ref', () => {
  const root = repo();
  try {
    const dir = join(root, '.patternflow-ai-factory/loop/journal');
    g(root, 'checkout', '-q', '-b', 'cloud-session');
    writeFileSync(join(dir, '2026-01-01-run-1.ndjson'), ledger('2026-01-01-run-1', [{ ts: '2026-01-01T00:01:00Z', runId: '2026-01-01-run-1', kind: 'task.completed', payload: { task: 'T-1', status: 'DONE' } }]));
    writeFileSync(join(dir, '2026-01-01-run-1.md'), '# Loop 2026-01-01-run-1\n- done\n');
    g(root, 'add', '-A');
    g(root, 'commit', '-q', '-m', 'run');
    g(root, 'checkout', '-q', 'main');
    mkdirSync(dir, { recursive: true }); // git does not keep the empty folder
    writeFileSync(join(dir, '2026-01-02-run-2.ndjson'), ledger('2026-01-02-run-2'));
    const project = loadProject({ root });
    const runs = history.listRuns(project);
    assert.deepEqual(runs.map((r) => [r.runId, r.source]), [['2026-01-02-run-2', 'working tree'], ['2026-01-01-run-1', 'cloud-session']]);
    assert.equal(runs[1].tasksDone, 1);
    const read = history.readRun(project, '2026-01-01-run-1');
    assert.equal(read.source, 'cloud-session');
    assert.equal(read.events.length, 3);
    assert.match(read.journal, /Loop 2026-01-01-run-1/);
    assert.equal(history.readRun(project, '2026-09-09-run-9'), null);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('a session transcript becomes a tree with each call under the agent that made it, and secrets are masked', () => {
  const root = repo();
  try {
    const dir = join(process.env.CLAUDE_CONFIG_DIR, 'projects', root.replace(/[^a-zA-Z0-9]/g, '-'));
    const sid = '11111111-2222-3333-4444-555555555555';
    mkdirSync(join(dir, sid, 'subagents'), { recursive: true });
    const row = (type, content, t) => JSON.stringify({ type, timestamp: t, cwd: root, message: { id: `m${t}`, model: 'sonnet', content, usage: { input_tokens: 10, output_tokens: 5 } } });
    writeFileSync(join(dir, `${sid}.jsonl`), [
      row('user', [{ type: 'text', text: 'do the thing' }], '2026-01-01T00:00:00Z'),
      row('assistant', [{ type: 'tool_use', id: 'a1', name: 'Agent', input: { subagent_type: 'diff-reviewer', description: 'review' } }], '2026-01-01T00:00:01Z'),
      row('user', [{ type: 'tool_result', tool_use_id: 'a1', content: 'ok' }], '2026-01-01T00:00:09Z'),
      row('assistant', [{ type: 'tool_use', id: 'b1', name: 'Bash', input: { command: 'curl -H "Authorization: Bearer abcdefghijklmnop123456" x' } }], '2026-01-01T00:00:10Z'),
      row('user', [{ type: 'tool_result', tool_use_id: 'b1', is_error: true, content: 'boom' }], '2026-01-01T00:00:11Z'),
    ].join('\n') + '\n');
    writeFileSync(join(dir, sid, 'subagents', 'agent-x1.jsonl'), [
      row('assistant', [{ type: 'tool_use', id: 'r1', name: 'Read', input: { file_path: `${root}/src/a.ts` } }], '2026-01-01T00:00:02Z'),
      row('user', [{ type: 'tool_result', tool_use_id: 'r1', content: 'x' }], '2026-01-01T00:00:03Z'),
    ].join('\n') + '\n');
    writeFileSync(join(dir, sid, 'subagents', 'agent-x1.meta.json'), JSON.stringify({ agentType: 'diff-reviewer', description: 'review', toolUseId: 'a1' }));
    const project = loadProject({ root });
    const [summary] = transcripts.listSessions(project);
    assert.deepEqual([summary.id, summary.agents, summary.calls, summary.errors], [sid, 1, 3, 1]);
    const tree = transcripts.readSession(project, sid);
    assert.equal(tree.children.length, 1);
    assert.deepEqual([tree.children[0].agentType, tree.children[0].calls, tree.children[0].events[0].text], ['diff-reviewer', 1, 'src/a.ts']);
    assert.equal(tree.events.find((e) => e.id === 'a1').child, 'x1');
    const bash = tree.events.find((e) => e.id === 'b1');
    assert.equal(bash.error, true);
    assert.ok(!bash.cmd.includes('abcdefghijklmnop123456'));
    assert.equal(transcripts.readSession(project, '../../etc/passwd'), null);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('a session tree exported on the records branch is listed and opened from that ref', async () => {
  const { publishRecords } = await import('../engine/lib/records.mjs');
  const root = repo();
  try {
    const sid = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
    const abs = join(root, 'export.json');
    writeFileSync(abs, JSON.stringify({ runId: '2026-01-01-run-1', tree: { id: sid, kind: 'session', title: 'cloud run', model: 'sonnet', first: '2026-01-01T00:00:00Z', last: '2026-01-01T00:10:00Z', calls: 4, errors: 1, tokensIn: 100, tokensOut: 10, events: [], live: true,
      children: [{ id: 'x1', kind: 'agent', agentType: 'docs-scribe', calls: 2, errors: 0, tokensIn: 5, tokensOut: 1, last: '2026-01-01T00:12:00Z', events: [], children: [] }] } }));
    assert.equal(publishRecords({ root, files: [{ path: `.patternflow-ai-factory/loop/sessions/${sid}.json`, abs }], push: false }).status, 'committed');
    const project = loadProject({ root });
    const [row] = history.listExportedSessions(project);
    assert.deepEqual([row.id, row.agents, row.calls, row.errors, row.source, row.runId, row.live], [sid, 1, 6, 1, 'patternflow-records', '2026-01-01-run-1', false]);
    const tree = history.readExportedSession(project, sid);
    assert.deepEqual([tree.source, tree.live, tree.children[0].agentType], ['patternflow-records', false, 'docs-scribe']);
    assert.equal(history.readExportedSession(project, 'ffffffff-0000-0000-0000-000000000000'), null);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
