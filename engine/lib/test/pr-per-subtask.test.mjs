// Tests of the PR-per-subtask mode (lib/pr-per-subtask.mjs).
import './develop-base.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  pendingMerges,
  publishedInBase,
  publishedBranches,
} from '../pr-per-subtask.mjs';

const T = 'T-X';
const subtasks = [1, 2, 3].map((n) => ({ id: `${T}.${n}`, scope: `s${n}` }));

test('pendingMerges lists earlier published subtasks not yet merged', () => {
  const sessions = {
    'T-X.1': { status: 'PARTIAL', published: { 'app-frontend': {} }, mergedAt: 'x' },
    'T-X.2': { status: 'PARTIAL', published: { 'app-backend': {} } },
  };
  assert.deepEqual(pendingMerges(subtasks, sessions, subtasks[2]), ['T-X.2']);
  assert.deepEqual(pendingMerges(subtasks, sessions, subtasks[1]), []);
  assert.deepEqual(pendingMerges(subtasks, {}, subtasks[2]), []);
});

test('publishedBranches reads pushed, held and empty records', () => {
  const pushed = {
    status: 'pushed',
    repos: [{ repo: 'app-backend', branch: 'feature/T-X.1', status: 'pushed' }],
  };
  assert.deepEqual(publishedBranches(pushed), {
    ok: true,
    branches: { 'app-backend': 'feature/T-X.1' },
  });
  const held = {
    status: 'held',
    repos: [{ repo: 'app-frontend', branch: 'b', status: 'held', detail: 'code conflict' }],
  };
  assert.equal(publishedBranches(held).ok, false);
  assert.equal(publishedBranches(held).reason, 'code conflict');
  assert.equal(publishedBranches(null).ok, false);
  assert.equal(publishedBranches({ status: 'pushed', repos: [] }).ok, false);
});

function repo() {
  const root = mkdtempSync(join(tmpdir(), 'ppst-'));
  const g = (...a) =>
    execFileSync('git', ['-C', root, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...a], {
      encoding: 'utf8',
    }).trim();
  g('init', '-q', '-b', 'develop');
  writeFileSync(join(root, 'a.txt'), 'a\n');
  g('add', '.');
  g('commit', '-q', '-m', 'base');
  return { root, g };
}
const helper = (root, args) => {
  try {
    return { ok: true, out: execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim() };
  } catch (e) {
    return { ok: false, out: String(e.stdout || '').trim() };
  }
};

test('publishedInBase: merged by merge commit, squashed, and not merged', () => {
  const { root, g } = repo();
  g('checkout', '-q', '-b', 'feature/T-X.1');
  writeFileSync(join(root, 'b.txt'), 'b\n');
  g('add', '.');
  g('commit', '-q', '-m', 'sub 1');
  const sha = g('rev-parse', 'HEAD');
  g('checkout', '-q', 'develop');
  assert.equal(publishedInBase(helper, root, sha, 'develop'), false);
  g('checkout', '-q', '-b', 'squashed');
  writeFileSync(join(root, 'b.txt'), 'b\n');
  g('add', '.');
  g('commit', '-q', '-m', 'squash of sub 1');
  assert.equal(publishedInBase(helper, root, sha, 'squashed'), true);
  g('checkout', '-q', 'develop');
  g('merge', '-q', '--no-ff', '-m', 'merge', 'feature/T-X.1');
  assert.equal(publishedInBase(helper, root, sha, 'develop'), true);
  assert.equal(publishedInBase(helper, root, '0'.repeat(40), 'develop'), false);
});
