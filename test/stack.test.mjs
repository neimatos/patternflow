// The project's stack: chosen by the owner, never set by PatternFlow; the standard is only
// a suggestion.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SUGGESTED_STACK, describeSide, stackIssues, stackState } from '../engine/lib/stack.mjs';
import * as ops from '../bin/ops.mjs';

delete process.env.FACTORY_BASE_BRANCH;

test('the suggestion is React, TypeScript and Vite, and NestJS, Prisma and PostgreSQL', () => {
  assert.deepEqual(SUGGESTED_STACK.frontend, { language: 'TypeScript', framework: 'React', build: 'Vite' });
  assert.deepEqual(SUGGESTED_STACK.backend, { language: 'TypeScript', framework: 'NestJS', orm: 'Prisma', database: 'PostgreSQL' });
  assert.deepEqual(stackIssues(SUGGESTED_STACK), []);
});

test('a stack is valid unchosen, chosen per side, or "none" for a missing side; anything else is named', () => {
  assert.deepEqual(stackIssues({ frontend: null, backend: null }), []);
  assert.deepEqual(stackIssues({ frontend: 'none', backend: { language: 'PHP', framework: 'Symfony', database: 'MySQL' } }), []);
  const issues = stackIssues({ frontend: { language: 'TypeScript' }, backend: { language: 'PHP', framework: 'Laravel', theme: 'x' }, mobile: null }).join('\n');
  assert.match(issues, /stack\.frontend\.framework: required/);
  assert.match(issues, /stack\.backend\.theme: unknown field/);
  assert.match(issues, /stack\.mobile: unknown side/);
  assert.deepEqual(stackState({ frontend: null, backend: 'none' }), { pending: ['frontend'], chosen: { backend: 'none' } });
  assert.equal(describeSide(SUGGESTED_STACK.backend), 'NestJS, TypeScript, Prisma, PostgreSQL');
});

test('init chooses no stack, and doctor shows the suggestion without failing', () => {
  const root = mkdtempSync(join(tmpdir(), 'pf-stack-'));
  try {
    execFileSync('git', ['init', '-q', '-b', 'main', root]);
    ops.initProject({ root, name: 'demo' });
    const cfg = JSON.parse(readFileSync(join(root, '.patternflow-ai-factory/factory.config.json'), 'utf8'));
    assert.deepEqual(cfg.stack, { frontend: null, backend: null });
    const check = ops.doctor(root).checks.find((c) => c.name === 'stack');
    assert.equal(check.ok, null, 'information, not a failure');
    assert.match(check.detail, /not chosen yet: frontend, backend/);
    assert.match(check.detail, /PostgreSQL/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
