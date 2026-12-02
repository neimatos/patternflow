import './develop-base.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { acquireRunLock, releaseRunLock } from '../run-lock.mjs';

const lockIn = () => join(mkdtempSync(join(tmpdir(), 'run-lock-')), 'state', 'run.lock');

test('acquires a free lock and releases it', () => {
  const f = lockIn();
  assert.deepEqual(acquireRunLock(f, { pid: 10 }), { ok: true });
  releaseRunLock(f, 10);
  assert.equal(existsSync(f), false);
});

test('refuses while another live driver holds it', () => {
  const f = lockIn();
  acquireRunLock(f, { pid: 10 });
  assert.deepEqual(acquireRunLock(f, { pid: 11, isAlive: () => true }), { ok: false, pid: 10 });
});

test('takes over a lock left by a dead driver', () => {
  const f = lockIn();
  acquireRunLock(f, { pid: 10 });
  assert.deepEqual(acquireRunLock(f, { pid: 11, isAlive: () => false }), { ok: true });
});

test('release leaves a lock owned by another pid', () => {
  const f = lockIn();
  acquireRunLock(f, { pid: 10 });
  releaseRunLock(f, 11);
  assert.equal(existsSync(f), true);
});
