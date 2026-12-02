// Start of a run with --target-base-branch, with the real driver copied into a sandbox,
// real git repos and a fake `claude` that only records whether it was called. The tests
// cover what happens before the first plan (without spending the Sr. PE's session).
import './develop-base.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { MODULES, TODO, claudeCalls, g, journalFiles, makeSandbox, runDriver } from './sandbox.mjs';

const sandbox = makeSandbox;
const run = runDriver;

test('a target branch missing on origin stops the run before the first plan', { skip: !MODULES }, () => {
  const s = sandbox({ withTarget: false });
  try {
    const r = run(s, ['--target-base-branch', 'develop-seller', '--once']);
    assert.match(r.journal, /stopping before the first plan: frontend: develop-seller is not a local branch/);
    assert.equal(claudeCalls(s), 0, 'the Sr. PE session must not start');
    assert.equal(g(s.fe.work, 'symbolic-ref', '--short', 'HEAD'), 'develop');
  } finally {
    rmSync(s.dir, { recursive: true, force: true });
  }
});

test('the target branch is created, checked out and given the records of develop in both repos', { skip: !MODULES }, () => {
  const s = sandbox({ withTarget: true });
  try {
    // the base branch received a new record after the target base was born
    writeFileSync(join(s.fe.seed, TODO), '# TODO\n- A\n- B added on develop\n');
    g(s.fe.seed, 'commit', '-q', '-am', 'record on develop');
    g(s.fe.seed, 'push', '-q', 'origin', 'develop');
    const r = run(s, ['--target-base-branch', 'develop-seller', '--once']);
    for (const repo of ['frontend', 'backend'])
      assert.match(r.journal, new RegExp(`\\[branch\\] ${repo}: created develop-seller from origin/develop-seller`));
    assert.match(r.journal, /\[branch\] frontend: merged origin\/develop into develop-seller/);
    assert.equal(g(s.fe.work, 'symbolic-ref', '--short', 'HEAD'), 'develop-seller');
    assert.equal(g(s.be.work, 'symbolic-ref', '--short', 'HEAD'), 'develop-seller');
    assert.match(readFileSync(join(s.fe.work, TODO), 'utf8'), /B added on develop/);
    // got past the setup: only then was the (fake) Sr. PE called
    assert.ok(claudeCalls(s) > 0);
  } finally {
    rmSync(s.dir, { recursive: true, force: true });
  }
});

test('a dirty repo is not switched to the target branch: the run stops with the reason', { skip: !MODULES }, () => {
  const s = sandbox({ withTarget: true });
  try {
    writeFileSync(join(s.be.work, 'code.txt'), 'uncommitted\n');
    const r = run(s, ['--target-base-branch', 'develop-seller', '--once']);
    assert.match(r.journal, /stopping before the first plan: backend repo is on develop with 1 uncommitted tracked change/);
    assert.equal(claudeCalls(s), 0);
  } finally {
    rmSync(s.dir, { recursive: true, force: true });
  }
});

test('without the flag the run does not touch branches before planning', { skip: !MODULES }, () => {
  const s = sandbox({ withTarget: true });
  try {
    const r = run(s, ['--once']);
    assert.doesNotMatch(r.journal, /develop-seller/);
    assert.equal(g(s.fe.work, 'symbolic-ref', '--short', 'HEAD'), 'develop');
    assert.equal(g(s.be.work, 'symbolic-ref', '--short', 'HEAD'), 'develop');
  } finally {
    rmSync(s.dir, { recursive: true, force: true });
  }
});

test('an invalid value exits with code 2 before any side effect', { skip: !MODULES }, () => {
  const s = sandbox({ withTarget: true });
  try {
    for (const bad of ['develop', 'master', 'feature/x']) {
      const r = run(s, ['--target-base-branch', bad]);
      assert.equal(r.code, 2, `${bad}: ${r.out}`);
      assert.match(r.out, /expected develop-<name>/);
    }
    assert.equal(journalFiles(s), '', 'no journal may be written');
  } finally {
    rmSync(s.dir, { recursive: true, force: true });
  }
});
