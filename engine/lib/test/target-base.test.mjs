// Tests of the target base branch (lib/target-base.mjs) with real git repos in tmp.
import './develop-base.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import {
  isTargetBase,
  isProtectedBranch,
  ensureLocalBase,
  syncBaseFromDevelop,
} from '../target-base.mjs';

const ENV = {
  ...process.env,
  GIT_AUTHOR_NAME: 't',
  GIT_AUTHOR_EMAIL: 't@t',
  GIT_COMMITTER_NAME: 't',
  GIT_COMMITTER_EMAIL: 't@t',
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_SYSTEM: '/dev/null',
};

// Same contract as the driver's git helper.
function git(root, args) {
  try {
    const out = execFileSync('git', ['-C', root, ...args], {
      encoding: 'utf8',
      env: ENV,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { ok: true, out: out.trimEnd() };
  } catch (e) {
    return { ok: false, out: String(e.stdout || '').trim(), err: String(e.stderr || e.message).trim() };
  }
}
const must = (root, args) => {
  const r = git(root, args);
  assert.ok(r.ok, `git ${args.join(' ')}: ${r.err}`);
  return r.out;
};

function commitFile(root, file, text, msg) {
  writeFileSync(join(root, file), text);
  must(root, ['add', '--', file]);
  must(root, ['commit', '-q', '-m', msg]);
}

// origin (bare) with the base branch and develop-seller, plus a clone with only the base branch in `work`.
function sandbox() {
  const dir = mkdtempSync(join(tmpdir(), 'target-base-'));
  const origin = join(dir, 'origin.git');
  const seed = join(dir, 'seed');
  const work = join(dir, 'work');
  execFileSync('git', ['init', '-q', '--bare', '-b', 'develop', origin], { env: ENV });
  execFileSync('git', ['init', '-q', '-b', 'develop', seed], { env: ENV });
  commitFile(seed, 'TODO.md', 'one\n', 'init');
  commitFile(seed, 'code.txt', 'v1\n', 'code');
  must(seed, ['remote', 'add', 'origin', origin]);
  must(seed, ['push', '-q', 'origin', 'develop']);
  must(seed, ['branch', 'develop-seller']);
  must(seed, ['push', '-q', 'origin', 'develop-seller']);
  execFileSync('git', ['clone', '-q', '--single-branch', '-b', 'develop', origin, work], { env: ENV });
  return { dir, origin, seed, work };
}

test('isTargetBase accepts only develop-<name>', () => {
  for (const ok of ['develop-seller', 'develop-store', 'develop-service', 'develop-platform-shared'])
    assert.equal(isTargetBase(ok), true, ok);
  for (const bad of [
    'develop', 'master', 'develop-', 'develop--x', 'Develop-x', 'develop-X', 'feature/x',
    'develop-seller; rm -rf', 'develop-sel ler', '', null, undefined, 3,
  ])
    assert.equal(isTargetBase(bad), false, String(bad));
});

test('isProtectedBranch covers develop, master and every develop-*', () => {
  for (const b of ['develop', 'master', 'develop-seller', 'develop-store'])
    assert.equal(isProtectedBranch(b), true, b);
  for (const b of ['fix/T-SEC-001', 'feature/T-SELLER-001', 'chore/x', '', null, undefined])
    assert.equal(isProtectedBranch(b), false, String(b));
});

test('ensureLocalBase creates the branch from origin and is idempotent', () => {
  const s = sandbox();
  try {
    assert.equal(git(s.work, ['rev-parse', '--verify', '--quiet', 'refs/heads/develop-seller']).ok, false);
    assert.deepEqual(ensureLocalBase(git, s.work, 'develop-seller'), { ok: true, created: true });
    assert.equal(must(s.work, ['rev-parse', 'develop-seller']), must(s.work, ['rev-parse', 'origin/develop-seller']));
    assert.deepEqual(ensureLocalBase(git, s.work, 'develop-seller'), { ok: true, created: false });
    const missing = ensureLocalBase(git, s.work, 'develop-nope');
    assert.equal(missing.ok, false);
    assert.match(missing.reason, /develop-nope/);
  } finally {
    rmSync(s.dir, { recursive: true, force: true });
  }
});

test('syncBaseFromDevelop: current when the base already has develop', () => {
  const s = sandbox();
  try {
    ensureLocalBase(git, s.work, 'develop-seller');
    must(s.work, ['checkout', '-q', 'develop-seller']);
    assert.deepEqual(syncBaseFromDevelop(git, s.work, 'develop-seller'), { status: 'current' });
  } finally {
    rmSync(s.dir, { recursive: true, force: true });
  }
});

test('syncBaseFromDevelop: merges new records from origin/develop into the base', () => {
  const s = sandbox();
  try {
    ensureLocalBase(git, s.work, 'develop-seller');
    must(s.work, ['checkout', '-q', 'develop-seller']);
    commitFile(s.work, 'code.txt', 'v2 on seller\n', 'seller code'); // code only on the base
    commitFile(s.seed, 'TODO.md', 'one\ntwo\n', 'record on develop');
    must(s.seed, ['push', '-q', 'origin', 'develop']);
    const r = syncBaseFromDevelop(git, s.work, 'develop-seller');
    assert.equal(r.status, 'merged');
    assert.equal(readFileSync(join(s.work, 'TODO.md'), 'utf8'), 'one\ntwo\n');
    assert.equal(readFileSync(join(s.work, 'code.txt'), 'utf8'), 'v2 on seller\n');
    assert.equal(git(s.work, ['merge-base', '--is-ancestor', 'origin/develop', 'develop-seller']).ok, true);
    // second call: nothing to bring
    assert.equal(syncBaseFromDevelop(git, s.work, 'develop-seller').status, 'current');
  } finally {
    rmSync(s.dir, { recursive: true, force: true });
  }
});

test('syncBaseFromDevelop: conflict aborts the merge and leaves the tree clean', () => {
  const s = sandbox();
  try {
    ensureLocalBase(git, s.work, 'develop-seller');
    must(s.work, ['checkout', '-q', 'develop-seller']);
    commitFile(s.work, 'TODO.md', 'seller edit\n', 'seller touches the record');
    commitFile(s.seed, 'TODO.md', 'develop edit\n', 'develop touches the record');
    must(s.seed, ['push', '-q', 'origin', 'develop']);
    const r = syncBaseFromDevelop(git, s.work, 'develop-seller');
    assert.equal(r.status, 'conflict');
    assert.match(r.detail, /TODO\.md/);
    assert.equal(existsSync(join(s.work, '.git', 'MERGE_HEAD')), false);
    assert.equal(must(s.work, ['status', '--porcelain']), '');
    assert.equal(readFileSync(join(s.work, 'TODO.md'), 'utf8'), 'seller edit\n');
  } finally {
    rmSync(s.dir, { recursive: true, force: true });
  }
});

test('syncBaseFromDevelop: local changes that the merge would overwrite block it untouched', () => {
  const s = sandbox();
  try {
    ensureLocalBase(git, s.work, 'develop-seller');
    must(s.work, ['checkout', '-q', 'develop-seller']);
    commitFile(s.seed, 'TODO.md', 'one\ntwo\n', 'record on develop');
    must(s.seed, ['push', '-q', 'origin', 'develop']);
    writeFileSync(join(s.work, 'TODO.md'), 'uncommitted\n');
    const r = syncBaseFromDevelop(git, s.work, 'develop-seller');
    assert.equal(r.status, 'blocked');
    assert.equal(readFileSync(join(s.work, 'TODO.md'), 'utf8'), 'uncommitted\n');
    assert.equal(git(s.work, ['merge-base', '--is-ancestor', 'origin/develop', 'develop-seller']).ok, false);
  } finally {
    rmSync(s.dir, { recursive: true, force: true });
  }
});

test('syncBaseFromDevelop: offline when origin is unreachable, blocked off the base', () => {
  const s = sandbox();
  try {
    ensureLocalBase(git, s.work, 'develop-seller');
    // outside the base: blocks without touching anything
    assert.equal(syncBaseFromDevelop(git, s.work, 'develop-seller').status, 'blocked');
    must(s.work, ['checkout', '-q', 'develop-seller']);
    must(s.work, ['remote', 'set-url', 'origin', join(s.dir, 'gone.git')]);
    assert.equal(syncBaseFromDevelop(git, s.work, 'develop-seller').status, 'offline');
  } finally {
    rmSync(s.dir, { recursive: true, force: true });
  }
});

test('publishBaseFor: the base the task recorded wins over the run flag', async () => {
  const { publishBaseFor } = await import('../target-base.mjs');
  assert.equal(publishBaseFor('develop-seller', null), 'develop-seller', 'a rerun without the flag');
  assert.equal(publishBaseFor('develop-seller', 'develop-store'), 'develop-seller');
  assert.equal(publishBaseFor('develop', 'develop-seller'), 'develop-seller');
  assert.equal(publishBaseFor(undefined, 'develop-seller'), 'develop-seller');
  assert.equal(publishBaseFor('develop', null), '');
  assert.equal(publishBaseFor(undefined, undefined), '');
  assert.equal(publishBaseFor('master; rm -rf', 'also bad'), '');
});
