// Run records are published on their own branch without touching the working tree, the
// current branch or the base branch, and two machines publishing in turn both keep their files.
import './develop-base.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { publishRecords } from '../records.mjs';
import { ENV, g, makeSandbox, runDriver } from './sandbox.mjs';

function pair() {
  const dir = mkdtempSync(join(tmpdir(), 'pf-records-test-'));
  const origin = join(dir, 'origin.git');
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin], { env: ENV });
  const clone = (name) => {
    const root = join(dir, name);
    execFileSync('git', ['clone', '-q', origin, root], { env: ENV, stdio: 'pipe' });
    return root;
  };
  const a = clone('a');
  writeFileSync(join(a, 'code.txt'), 'v1\n');
  g(a, 'add', '-A');
  g(a, 'commit', '-q', '-m', 'init');
  g(a, 'push', '-q', 'origin', 'HEAD:main');
  return { dir, origin, a, b: clone('b') };
}
const record = (root, name, body) => {
  const abs = join(root, '.patternflow-ai-factory/loop/journal', name);
  mkdirSync(join(root, '.patternflow-ai-factory/loop/journal'), { recursive: true });
  writeFileSync(abs, body);
  return { path: `.patternflow-ai-factory/loop/journal/${name}`, abs };
};
const tree = (repo, ref) => g(repo, 'ls-tree', '-r', '--name-only', ref).split('\n').filter(Boolean);

test('records go to their own branch; the working tree and the base branch are left alone', () => {
  const s = pair();
  try {
    writeFileSync(join(s.a, 'code.txt'), 'local change\n');
    const head = g(s.a, 'rev-parse', 'HEAD');
    const r = publishRecords({ root: s.a, files: [record(s.a, 'run-1.ndjson', '{"n":1}\n')], message: 'records: run-1' });
    assert.equal(r.status, 'pushed');
    assert.deepEqual(tree(s.origin, 'patternflow-records'), ['.patternflow-ai-factory/loop/journal/run-1.ndjson']);
    assert.equal(g(s.a, 'rev-parse', 'HEAD'), head);
    assert.equal(g(s.a, 'symbolic-ref', '--short', 'HEAD'), 'main');
    assert.equal(readFileSync(join(s.a, 'code.txt'), 'utf8'), 'local change\n');
    assert.equal(g(s.a, 'diff', '--cached', '--name-only'), '', 'nothing staged');
    assert.equal(g(s.origin, 'rev-parse', 'main'), head, 'the base branch on the remote did not move');
    assert.equal(publishRecords({ root: s.a, files: [record(s.a, 'run-1.ndjson', '{"n":1}\n')] }).status, 'unchanged');
  } finally {
    rmSync(s.dir, { recursive: true, force: true });
  }
});

test('two machines publishing in turn both keep their records', () => {
  const s = pair();
  try {
    assert.equal(publishRecords({ root: s.a, files: [record(s.a, 'run-a.ndjson', 'a\n')] }).status, 'pushed');
    // b never fetched the records branch: its first push is refused, it merges and retries.
    assert.equal(publishRecords({ root: s.b, files: [record(s.b, 'run-b.ndjson', 'b\n')] }).status, 'pushed');
    assert.deepEqual(tree(s.origin, 'patternflow-records'), ['.patternflow-ai-factory/loop/journal/run-a.ndjson', '.patternflow-ai-factory/loop/journal/run-b.ndjson']);
  } finally {
    rmSync(s.dir, { recursive: true, force: true });
  }
});

test('commit mode keeps the branch local; a repository without the remote does not fail', () => {
  const s = pair();
  try {
    assert.equal(publishRecords({ root: s.a, files: [record(s.a, 'run-1.md', '# run\n')], push: false }).status, 'committed');
    assert.equal(g(s.origin, 'for-each-ref', '--format=%(refname:short)', 'refs/heads/patternflow-records'), '');
    const r = publishRecords({ root: s.a, files: [record(s.a, 'run-2.md', '# run\n')], remote: 'nowhere' });
    assert.equal(r.status, 'committed');
    assert.match(r.detail, /no remote/);
  } finally {
    rmSync(s.dir, { recursive: true, force: true });
  }
});

test('a driver run leaves its journal, its ledger and, when asked, its session trees on the records branch', () => {
  const CLAUDE = String.raw`
let input = '';
process.stdin.on('data', (d) => (input += d));
process.stdin.on('end', () => {
  const fs = require('node:fs');
  const sid = process.env.FACTORY_SESSION_ID;
  // what the real CLI leaves behind: a transcript named after the session, in the folder of its cwd
  const dir = process.env.CLAUDE_CONFIG_DIR + '/projects/' + process.env.FACTORY_PROJECT_ROOT.replace(/[^a-zA-Z0-9]/g, '-');
  fs.mkdirSync(dir, { recursive: true });
  fs.appendFileSync(dir + '/' + sid + '.jsonl', JSON.stringify({ type: 'assistant', timestamp: new Date().toISOString(), cwd: process.cwd(),
    message: { id: 'm' + Date.now(), model: 'opus', content: [{ type: 'tool_use', id: 't' + Date.now(), name: 'Read', input: { file_path: process.cwd() + '/TODO.md' } }] } }) + '\n');
  const reply = (text) => process.stdout.write(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: text, session_id: sid, total_cost_usd: 0.01 }));
  if (/LOOP-PLAN/.test(input)) return reply('` + '```' + String.raw`LOOP-PLAN\n{"done":true,"notes":"nothing eligible"}\n` + '```' + String.raw`');
  reply('READY');
});`;
  const s = makeSandbox({ withTarget: false, claude: CLAUDE });
  try {
    const cfgFile = join(s.fe.work, '.patternflow-ai-factory/loop/loop.config.json');
    const cfg = JSON.parse(readFileSync(cfgFile, 'utf8'));
    cfg.records.transcripts = 'calls';
    writeFileSync(cfgFile, JSON.stringify(cfg));
    const before = g(s.fe.origin, 'rev-parse', 'develop');
    const r = runDriver(s, [], { CLAUDE_CONFIG_DIR: join(s.dir, 'claude-home') });
    assert.equal(r.code, 0, r.out);
    const files = tree(s.fe.origin, 'patternflow-records');
    assert.ok(files.some((f) => /^\.patternflow-ai-factory\/loop\/journal\/\d{4}-\d{2}-\d{2}-run-1\.ndjson$/.test(f)), files.join());
    assert.ok(files.some((f) => /run-1\.md$/.test(f)), files.join());
    const exported = files.filter((f) => /^\.patternflow-ai-factory\/loop\/sessions\/[0-9a-f-]+\.json$/.test(f));
    assert.equal(exported.length, 1, files.join());
    const data = JSON.parse(g(s.fe.origin, 'show', `patternflow-records:${exported[0]}`));
    assert.deepEqual([data.tree.kind, data.tree.model, data.tree.calls >= 1, data.tree.events[0].name], ['session', 'opus', true, 'Read']);
    assert.equal(g(s.fe.origin, 'rev-parse', 'develop'), before, 'the base branch on the remote did not move');
  } finally {
    rmSync(s.dir, { recursive: true, force: true });
  }
});
