// Tests of normalizeSubtasks (lib/subtasks.mjs).
import './develop-base.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeSubtasks } from '../subtasks.mjs';

const T = 'T-CATALOG-ITEMS-ADDONS-DEAD-ENDPOINTS';

test('non-array input gives no subtasks', () => {
  assert.deepEqual(normalizeSubtasks(T, null), []);
  assert.deepEqual(normalizeSubtasks(T, undefined), []);
});

test('objects with id pass through', () => {
  const r = normalizeSubtasks(T, [{ id: `${T}.2`, scope: 'marketplace', branch: 'x' }]);
  assert.deepEqual(r, [{ id: `${T}.2`, scope: 'marketplace', branch: 'x' }]);
});

test('strings naming T-X.N keep that id and drop it from the scope', () => {
  const r = normalizeSubtasks(T, [`${T}.2 backend marketplace`, `${T}.3: web tab`]);
  assert.deepEqual(r, [
    { id: `${T}.2`, scope: 'backend marketplace' },
    { id: `${T}.3`, scope: 'web tab' },
  ]);
});

test('plain strings and objects without id get positional ids', () => {
  const r = normalizeSubtasks(T, ['first', { scope: 'second' }]);
  assert.deepEqual(r.map((s) => s.id), [`${T}.1`, `${T}.2`]);
  assert.equal(r[1].scope, 'second');
});

test('duplicate ids fall back to the position', () => {
  const r = normalizeSubtasks(T, [{ id: 'A' }, { id: 'A' }]);
  assert.deepEqual(r.map((s) => s.id), ['A', `${T}.2`]);
});

test('every subtask gets a distinct id', () => {
  const r = normalizeSubtasks(T, ['a', 'b', 'c', 'd']);
  assert.equal(new Set(r.map((s) => s.id)).size, 4);
});
