// --direct-change-adhoc end to end: the real driver, real git repos, a fake `claude`
// that behaves like the session (branch, change, DONE entry, commit, merge,
// LOOP-RESULT) and a fake publisher that records arguments and environment.
import './develop-base.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DONE, MODULES, claudeCalls, g, journalFiles, makeSandbox, runDriver } from './sandbox.mjs';

// Body of the fake `claude` (CommonJS). STUB_MODE: done | both | no-entry | not-small | crash.
const CLAUDE = String.raw`
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
let input = '';
process.stdin.on('data', (d) => (input += d));
process.stdin.on('end', () => {
  const mode = process.env.STUB_MODE || 'done';
  const id = (/Task id: (T-ADHOC-\d+-\d+)/.exec(input) || [])[1];
  const base = (/Base branch: ` + "`" + String.raw`([^` + "`" + String.raw`]+)` + "`" + String.raw`/.exec(input) || [])[1] || 'develop';
  const fe = process.env.FACTORY_FRONTEND_ROOT;
  const be = process.env.FACTORY_BACKEND_ROOT;
  const git = (root, ...a) => execFileSync('git', ['-C', root, ...a], { encoding: 'utf8', stdio: 'pipe' }).trim();
  const reply = (status, summary) => {
    const block = '` + "```" + String.raw`LOOP-RESULT\n' + JSON.stringify({ task: id, subtask: null, status, phase: 'PHASE 4', summary, commits: [] }) + '\n` + "```" + String.raw`';
    process.stdout.write(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: 'ok\n' + block, session_id: 'stub-' + id, total_cost_usd: 0.01 }));
  };
  fs.appendFileSync(process.env.STUB_PROMPTS, input + '\n=====END=====\n');
  if (mode === 'crash') process.exit(1);
  if (mode === 'not-small') return reply('NEEDS_DECISION', 'touches permissions: register it as a task');
  const branch = 'chore/' + id;
  const roots = mode === 'both' ? [be, fe] : [fe];
  for (const root of roots) {
    git(root, 'checkout', '-q', '-b', branch, base);
    fs.writeFileSync(root + '/code.txt', 'changed by ' + id + '\n');
    git(root, 'add', 'code.txt');
    git(root, 'commit', '-q', '-m', 'chore: change (' + id + ')');
  }
  if (mode !== 'no-entry') {
    fs.appendFileSync(fe + '/` + DONE + String.raw`', '---\n### [' + id + '] Change label\n- completed: 2026-10-31 | module: x | branch: ' + branch + ' | lane: adhoc\n- changed: code.txt\n- commits: none\n- test: n/a\n- request: stub\n');
    git(fe, 'add', '` + DONE + String.raw`');
    git(fe, 'commit', '-q', '-m', 'docs: DONE entry (' + id + ')');
  }
  for (const root of roots) {
    git(root, 'checkout', '-q', base);
    git(root, 'merge', '-q', '--no-ff', '-m', 'merge ' + id, branch);
  }
  reply('DONE', 'changed');
});
`;

const REQUEST = 'exec --adhoc-task\nRename the "Entregas" menu label to "Delivery".\nend exec;';

function setup(opts = {}) {
  const s = makeSandbox({ withTarget: true, claude: CLAUDE });
  s.prompts = join(s.dir, 'prompts.log');
  s.publishLog = join(s.dir, 'publish.log');
  s.publisher = join(s.dir, 'publisher.py');
  writeFileSync(
    s.publisher,
    `import os, sys\nopen(${JSON.stringify(s.publishLog)}, "a").write(" ".join(sys.argv[1:]) + " | base=" + os.environ.get("FACTORY_TARGET_BASE", "") + "\\n")\n`
  );
  s.request = join(s.dir, 'request.txt');
  writeFileSync(s.request, opts.text ?? REQUEST);
  return s;
}
const env = (s, mode) => ({ STUB_MODE: mode, STUB_PROMPTS: s.prompts, FACTORY_PUBLISH_TASK: s.publisher });
const idOf = (journal, n = 1) => new RegExp(`T-ADHOC-\\d{8}-${n}`).exec(journal)?.[0];
const branches = (root) => g(root, 'for-each-ref', '--format=%(refname:short)', 'refs/heads/').split('\n');
const isAncestor = (root, a, b) => {
  try {
    g(root, 'merge-base', '--is-ancestor', a, b);
    return true;
  } catch {
    return false;
  }
};

test('a request goes to the task-orchestrator session, lands on develop and in DONE, and is published', { skip: !MODULES }, () => {
  const s = setup();
  try {
    const r = runDriver(s, ['--direct-change-adhoc', s.request], env(s, 'both'));
    assert.equal(r.code, 0, r.out);
    const id = idOf(r.journal);
    assert.ok(id, r.journal);
    assert.match(r.journal, new RegExp(`\\[adhoc\\] ${id}: Rename the "Entregas" menu label`));
    assert.match(r.journal, new RegExp(`\\[${id}@adhoc\\] DONE`));
    assert.match(r.journal, new RegExp(`task ${id}: done`));
    assert.equal(claudeCalls(s), 1, 'one session, and no Sr. PE bootstrap');
    // the prompt: the request, the id, the base and the path through the task-orchestrator
    const prompt = readFileSync(s.prompts, 'utf8');
    assert.match(prompt, new RegExp(`Task id: ${id}`));
    assert.match(prompt, /Base branch: `develop`/);
    assert.match(prompt, /task-orchestrator/);
    assert.match(prompt, /Rename the "Entregas" menu label to "Delivery"\./);
    assert.match(prompt, /The kit is read-only in a run/);
    // code and DONE on the base branch, in both repos, which stay on the base branch
    for (const repo of [s.fe.work, s.be.work]) {
      assert.equal(g(repo, 'symbolic-ref', '--short', 'HEAD'), 'develop');
      assert.equal(readFileSync(join(repo, 'code.txt'), 'utf8'), `changed by ${id}\n`);
      assert.ok(branches(repo).includes(`chore/${id}`));
    }
    assert.match(readFileSync(join(s.fe.work, DONE), 'utf8'), new RegExp(`### \\[${id}\\] Change label`));
    // publisher: the task and the record, without a target base
    assert.deepEqual(readFileSync(s.publishLog, 'utf8').trim().split('\n'), [`${id} | base=`, '--bookkeeping | base=']);
  } finally {
    rmSync(s.dir, { recursive: true, force: true });
  }
});

test('with --target-base-branch the code goes to the target branch and develop stays as it was', { skip: !MODULES }, () => {
  const s = setup();
  try {
    const before = g(s.fe.work, 'rev-parse', 'develop');
    const r = runDriver(s, ['--target-base-branch', 'develop-seller', '--direct-change-adhoc', s.request], env(s, 'both'));
    assert.equal(r.code, 0, r.out);
    const id = idOf(r.journal);
    assert.ok(id, r.journal);
    assert.match(readFileSync(s.prompts, 'utf8'), /Base branch: `develop-seller`/);
    for (const repo of [s.fe.work, s.be.work]) {
      assert.equal(g(repo, 'symbolic-ref', '--short', 'HEAD'), 'develop-seller');
      assert.equal(g(repo, 'show', 'develop-seller:code.txt'), `changed by ${id}`);
      assert.ok(isAncestor(repo, 'origin/develop-seller', `chore/${id}`), 'the task branch starts from the target');
      assert.ok(isAncestor(repo, `chore/${id}`, 'develop-seller'), 'and is merged into it');
      assert.ok(!isAncestor(repo, `chore/${id}`, 'develop'), 'never into develop');
      assert.equal(g(repo, 'show', 'develop:code.txt'), 'v1', 'develop keeps its code');
    }
    assert.equal(g(s.fe.work, 'rev-parse', 'develop'), before, 'develop is untouched');
    // no branch or PR per task: the publisher runs in direct mode (code without records for
    // origin/develop-seller) and then the record PR, to the base branch
    assert.deepEqual(readFileSync(s.publishLog, 'utf8').trim().split('\n'), [`--push-direct ${id} | base=develop-seller`, '--bookkeeping | base=develop-seller']);
  } finally {
    rmSync(s.dir, { recursive: true, force: true });
  }
});

test('DONE reported without the DONE entry is not DONE: parked, nothing published', { skip: !MODULES }, () => {
  const s = setup();
  try {
    const r = runDriver(s, ['--direct-change-adhoc', s.request], env(s, 'no-entry'));
    const id = idOf(r.journal);
    assert.match(r.journal, new RegExp(`PARKED for the owner: ${id}`));
    assert.match(r.journal, /entry of T-ADHOC-\d+-1 is not in DONE\.md on develop/);
    assert.match(r.journal, new RegExp(`task ${id}: parked`));
    assert.equal(existsSync(s.publishLog), false);
  } finally {
    rmSync(s.dir, { recursive: true, force: true });
  }
});

test('a change that is not small is handed back untouched', { skip: !MODULES }, () => {
  const s = setup();
  try {
    const r = runDriver(s, ['--direct-change-adhoc', s.request], env(s, 'not-small'));
    const id = idOf(r.journal);
    assert.match(r.journal, new RegExp(`\\[${id}@adhoc\\] NEEDS_DECISION`));
    assert.match(r.journal, /PARKED for the owner: T-ADHOC-\d+-1\n- reason: touches permissions: register it as a task/);
    for (const repo of [s.fe.work, s.be.work]) {
      assert.equal(g(repo, 'symbolic-ref', '--short', 'HEAD'), 'develop');
      assert.ok(!branches(repo).some((b) => b.endsWith(id)));
    }
    assert.equal(existsSync(s.publishLog), false);
  } finally {
    rmSync(s.dir, { recursive: true, force: true });
  }
});

test('a session that dies without LOOP-RESULT parks the task and stops the run', { skip: !MODULES }, () => {
  const s = setup({ text: `${REQUEST}\n\n${REQUEST.replace('Entregas', 'Pedidos')}` });
  try {
    const r = runDriver(s, ['--direct-change-adhoc', s.request], env(s, 'crash'));
    assert.match(r.journal, /\[T-ADHOC-\d+-1@adhoc\] NO-RESULT/);
    assert.match(r.journal, /PARKED for the owner: T-ADHOC-\d+-1/);
    assert.equal(claudeCalls(s), 1, 'the second block must not start after a failure');
    assert.doesNotMatch(r.journal, /T-ADHOC-\d+-2/);
  } finally {
    rmSync(s.dir, { recursive: true, force: true });
  }
});

test('two blocks run one after the other with counting ids', { skip: !MODULES }, () => {
  const s = setup({ text: `${REQUEST}\n\n${REQUEST.replace('Entregas', 'Pedidos')}` });
  try {
    const r = runDriver(s, ['--direct-change-adhoc', s.request], env(s, 'done'));
    assert.equal(r.code, 0, r.out);
    const first = idOf(r.journal, 1);
    const second = idOf(r.journal, 2);
    assert.ok(first && second, r.journal);
    assert.equal(claudeCalls(s), 2);
    const done = readFileSync(join(s.fe.work, DONE), 'utf8');
    assert.ok(done.indexOf(`[${first}]`) < done.indexOf(`[${second}]`));
  } finally {
    rmSync(s.dir, { recursive: true, force: true });
  }
});

test('inline text works like a file', { skip: !MODULES }, () => {
  const s = setup();
  try {
    const r = runDriver(s, ['--direct-change-adhoc', REQUEST], env(s, 'done'));
    assert.equal(r.code, 0, r.out);
    assert.match(r.journal, /\[adhoc\] T-ADHOC-\d+-1: Rename the "Entregas"/);
  } finally {
    rmSync(s.dir, { recursive: true, force: true });
  }
});

test('a request that is not in the exact format, or a combined flag, exits 2 before anything runs', { skip: !MODULES }, () => {
  const cases = [
    ['text outside a block', { text: 'change the label please' }, (s) => ['--direct-change-adhoc', s.request], /text outside/],
    ['block not closed', { text: 'exec --adhoc-task\nchange it' }, (s) => ['--direct-change-adhoc', s.request], /not closed/],
    ['missing file or block', {}, () => ['--direct-change-adhoc', 'nope.txt'], /neither a file nor a block/],
    ['no value', {}, () => ['--direct-change-adhoc'], /needs a file/],
    ['with --task', {}, (s) => ['--direct-change-adhoc', s.request, '--task', 'T-X-1'], /runs alone, not with --task/],
    ['with --approve', {}, (s) => ['--direct-change-adhoc', s.request, '--approve', 'tenant-panel'], /runs alone, not with --approve/],
  ];
  for (const [label, opts, argv, why] of cases) {
    const s = setup(opts);
    try {
      const r = runDriver(s, argv(s), env(s, 'done'));
      assert.equal(r.code, 2, `${label}: ${r.out}`);
      assert.match(r.out, why, label);
      assert.match(r.out, /exec --adhoc-task/, `${label}: the expected format is shown`);
      assert.equal(claudeCalls(s), 0, label);
      assert.equal(journalFiles(s), '', `${label}: no journal`);
    } finally {
      rmSync(s.dir, { recursive: true, force: true });
    }
  }
});
