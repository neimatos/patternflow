// Base of each task (lib/task-base.mjs), with the `branch:` lines the real TODO uses.
import './develop-base.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { declaredBase, boundBranch, runsOnBase, ineligibleTasks } from '../task-base.mjs';

const SELLER = '- surface: seller-model | repo: backend | branch: `develop-seller` (never `develop`)';
const SEC =
  '- surface: security | repo: backend + frontend + `infra/` | branch: own fix branch from `develop`, merged into `develop` and then into `develop-seller`';
const AUDIT = '- surface: seller-model | repo: backend | branch: report on `develop`; fixes on their own branches per finding';
const SHARED = '- surface: seller-model | repo: backend | branch: `develop-platform-shared` (never `develop`)';

test('the base is the first develop token of the branch field', () => {
  assert.equal(declaredBase(SELLER), 'develop-seller');
  assert.equal(declaredBase(SHARED), 'develop-platform-shared');
  assert.equal(declaredBase(SEC), 'develop', 'a later mention of develop-seller is a merge step, not the base');
  assert.equal(declaredBase(AUDIT), 'develop');
  assert.equal(declaredBase('- type: fix | priority: 1'), null, 'no branch field');
  assert.equal(declaredBase('- branch: `fix/T-1`'), null, 'a task branch is not a base');
  assert.equal(declaredBase('- branch: `master`'), null);
  assert.equal(declaredBase(''), null);
  assert.equal(declaredBase(undefined), null);
});

test('only the field counts: a develop-x token elsewhere on the line does not bind the task', () => {
  assert.equal(declaredBase('- surface: x | branch: `develop` | note: later into `develop-seller`'), 'develop');
  assert.equal(declaredBase('- note: moves to `develop-seller` | repo: backend'), null);
});

test('boundBranch is null for develop and for entries without a field', () => {
  assert.equal(boundBranch(SELLER), 'develop-seller');
  assert.equal(boundBranch(SEC), null);
  assert.equal(boundBranch('- priority: 3'), null);
});

test('a bound task runs only with its own flag', () => {
  assert.equal(runsOnBase(SELLER, null), false, 'default run: ignored');
  assert.equal(runsOnBase(SELLER, ''), false);
  assert.equal(runsOnBase(SELLER, 'develop-seller'), true);
  assert.equal(runsOnBase(SELLER, 'develop-store'), false, 'another milestone: ignored');
  assert.equal(runsOnBase(SEC, null), true);
  assert.equal(runsOnBase('- priority: 3', null), true);
  assert.equal(runsOnBase('- priority: 3', 'develop-seller'), true, 'unbound tasks are not filtered in a flag run');
});

test('ineligibleTasks lists the bound tasks the run must not plan', () => {
  const todo = [
    '# TODO',
    '## PLATFORM BRANDS PROGRAM',
    '- **Branches:** phases 1-2 on `develop-seller`',
    '### [T-SELLER-001] Seller schema',
    SELLER,
    '### [T-SEC-010] Medium findings',
    SEC,
    '### [T-STORE-001] Shop start',
    '- surface: store | branch: `develop-store` (never `develop`)',
    '### [T-MENU-001] Menu thing',
    '- type: fix | priority: 2',
    '',
  ].join('\n');
  assert.deepEqual(ineligibleTasks(todo, null), [
    { id: 'T-SELLER-001', bound: 'develop-seller' },
    { id: 'T-STORE-001', bound: 'develop-store' },
  ]);
  assert.deepEqual(ineligibleTasks(todo, 'develop-seller'), [{ id: 'T-STORE-001', bound: 'develop-store' }]);
  assert.deepEqual(ineligibleTasks(todo, 'develop-store'), [{ id: 'T-SELLER-001', bound: 'develop-seller' }]);
  assert.deepEqual(ineligibleTasks('', null), []);
});
