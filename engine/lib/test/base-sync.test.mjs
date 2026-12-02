// Advancing the local base branch to origin/<base> (fastForwardBase in lib/target-base.mjs) with
// real git repos in tmp: the snapshot-restored environment case and those that
// must not be touched.
import './develop-base.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fastForwardBase } from '../target-base.mjs';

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

// origin (bare) at v1; `work` is a single-branch clone; `seed` publishes new commits.
function sandbox() {
  const dir = mkdtempSync(join(tmpdir(), 'base-sync-'));
  const origin = join(dir, 'origin.git');
  const seed = join(dir, 'seed');
  const work = join(dir, 'work');
  execFileSync('git', ['init', '-q', '--bare', '-b', 'develop', origin], { env: ENV });
  execFileSync('git', ['init', '-q', '-b', 'develop', seed], { env: ENV });
  commitFile(seed, 'code.txt', 'v1\n', 'v1');
  commitFile(seed, 'other.txt', 'o1\n', 'o1');
  must(seed, ['remote', 'add', 'origin', origin]);
  must(seed, ['push', '-q', 'origin', 'develop']);
  execFileSync('git', ['clone', '-q', '--single-branch', '-b', 'develop', origin, work], { env: ENV });
  return { dir, origin, seed, work };
}
const publish = (s, file, text, msg) => {
  commitFile(s.seed, file, text, msg);
  must(s.seed, ['push', '-q', 'origin', 'develop']);
};
const head = (root, ref) => must(root, ['rev-parse', ref]);

test('a develop that is behind and not checked out moves to origin/develop; the checked-out branch is untouched', () => {
  const s = sandbox();
  try {
    must(s.work, ['checkout', '-q', '-b', 'claude/session']);
    publish(s, 'code.txt', 'v2\n', 'v2');
    publish(s, 'code.txt', 'v3\n', 'v3');
    const before = head(s.work, 'claude/session');
    const r = fastForwardBase(git, s.work, 'develop');
    assert.deepEqual(r, { status: 'advanced', behind: 2 });
    assert.equal(head(s.work, 'develop'), head(s.seed, 'HEAD'));
    assert.equal(head(s.work, 'claude/session'), before, 'the session branch stays where it was');
    assert.equal(must(s.work, ['branch', '--show-current']), 'claude/session');
    assert.equal(readFileSync(join(s.work, 'code.txt'), 'utf8'), 'v1\n', 'the working tree is not touched');
  } finally {
    rmSync(s.dir, { recursive: true, force: true });
  }
});

test('a develop that is behind and checked out advances with the working tree and keeps unrelated local changes', () => {
  const s = sandbox();
  try {
    publish(s, 'code.txt', 'v2\n', 'v2');
    writeFileSync(join(s.work, 'other.txt'), 'edited locally\n');
    const r = fastForwardBase(git, s.work, 'develop');
    assert.deepEqual(r, { status: 'advanced', behind: 1 });
    assert.equal(readFileSync(join(s.work, 'code.txt'), 'utf8'), 'v2\n');
    assert.equal(readFileSync(join(s.work, 'other.txt'), 'utf8'), 'edited locally\n');
  } finally {
    rmSync(s.dir, { recursive: true, force: true });
  }
});

test('a develop that is behind with a local change in the way is refused and nothing moves', () => {
  const s = sandbox();
  try {
    publish(s, 'code.txt', 'v2\n', 'v2');
    writeFileSync(join(s.work, 'code.txt'), 'mine\n');
    const before = head(s.work, 'develop');
    const r = fastForwardBase(git, s.work, 'develop');
    assert.equal(r.status, 'blocked');
    assert.equal(r.behind, 1);
    assert.match(r.detail, /code\.txt/);
    assert.equal(head(s.work, 'develop'), before);
    assert.equal(readFileSync(join(s.work, 'code.txt'), 'utf8'), 'mine\n');
  } finally {
    rmSync(s.dir, { recursive: true, force: true });
  }
});

test('current, ahead and diverged are left exactly as they are', () => {
  const s = sandbox();
  try {
    assert.deepEqual(fastForwardBase(git, s.work, 'develop'), { status: 'current' });

    commitFile(s.work, 'local.txt', 'l\n', 'local work');
    const ahead = head(s.work, 'develop');
    assert.deepEqual(fastForwardBase(git, s.work, 'develop'), { status: 'ahead' });
    assert.equal(head(s.work, 'develop'), ahead);

    publish(s, 'code.txt', 'v2\n', 'v2');
    assert.deepEqual(fastForwardBase(git, s.work, 'develop'), { status: 'diverged' });
    assert.equal(head(s.work, 'develop'), ahead, 'local commits are never discarded');
    assert.equal(readFileSync(join(s.work, 'code.txt'), 'utf8'), 'v1\n');
  } finally {
    rmSync(s.dir, { recursive: true, force: true });
  }
});

test('no local develop is missing, an unreachable origin is offline; neither throws or changes anything', () => {
  const s = sandbox();
  try {
    must(s.work, ['checkout', '-q', '-b', 'claude/session']);
    must(s.work, ['branch', '-q', '-D', 'develop']);
    assert.deepEqual(fastForwardBase(git, s.work, 'develop'), { status: 'missing' });

    must(s.work, ['branch', '-q', '--no-track', 'develop', 'origin/develop']);
    must(s.work, ['remote', 'set-url', 'origin', join(s.dir, 'does-not-exist.git')]);
    const r = fastForwardBase(git, s.work, 'develop');
    assert.equal(r.status, 'offline');
    assert.ok(r.detail, 'the reason is reported');
  } finally {
    rmSync(s.dir, { recursive: true, force: true });
  }
});
