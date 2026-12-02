// bash-policy: commit on the base branch, master and any develop-* (the target base) is denied;
// on the task branch it is allowed; the warning names the run's base.
import './develop-base.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { denyReason } from '../bash-policy.mjs';

const ENV = {
  ...process.env,
  GIT_AUTHOR_NAME: 't',
  GIT_AUTHOR_EMAIL: 't@t',
  GIT_COMMITTER_NAME: 't',
  GIT_COMMITTER_EMAIL: 't@t',
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_SYSTEM: '/dev/null',
};
const g = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { env: ENV, stdio: 'pipe' });

function repoOn(branch) {
  const dir = mkdtempSync(join(tmpdir(), 'bash-policy-'));
  execFileSync('git', ['init', '-q', '-b', 'develop', dir], { env: ENV });
  writeFileSync(join(dir, 'a'), 'a');
  g(dir, 'add', 'a');
  g(dir, 'commit', '-q', '-m', 'init');
  if (branch !== 'develop') g(dir, 'checkout', '-q', '-b', branch);
  return dir;
}

test('commit on develop, master and develop-* is denied; on a task branch it is allowed', () => {
  for (const branch of ['develop', 'master', 'develop-seller', 'develop-store']) {
    const dir = repoOn(branch);
    try {
      const why = denyReason('git commit -m "x"', dir, {});
      assert.ok(why && /not allowed in an L3 task session/.test(why), `${branch}: ${why}`);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
  const dir = repoOn('feature/T-SELLER-001');
  try {
    assert.equal(denyReason('git commit -m "x"', dir, {}), null);
    assert.equal(denyReason('git merge --no-ff feature/T-SELLER-001', dir, {}), null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the denial names the run base: develop by default, the target when the run has one', () => {
  const dir = repoOn('develop-seller');
  try {
    const target = denyReason('git commit -m "x"', dir, {
      FACTORY_TARGET_BASE: 'develop-seller',
      FACTORY_TASK_BRANCH: 'feature/T-SELLER-001',
    });
    assert.match(target, /merge it into develop-seller at close/);
    assert.match(target, /feature\/T-SELLER-001/);
    const plain = denyReason('git commit -m "x"', dir, { FACTORY_TARGET_BASE: '' });
    assert.match(plain, /merge it into develop at close/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('push stays forbidden whatever the base', () => {
  const dir = repoOn('feature/T-SELLER-001');
  try {
    assert.match(denyReason('git push origin develop-seller', dir, { FACTORY_TARGET_BASE: 'develop-seller' }), /git push is forbidden/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
