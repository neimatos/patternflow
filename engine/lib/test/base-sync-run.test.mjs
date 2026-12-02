// Snapshot-restored environment: the session's branch comes from today's origin/<base>, but the
// local base branch is the one from the snapshot day. The real driver, real git repos and a fake `claude`
// that records what the primary repo's working tree shows at planning time.
import './develop-base.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { MODULES, claudeCalls, g, journalFiles, makeSandbox, runDriver } from './sandbox.mjs';

const CLAUDE = String.raw`
const fs = require('node:fs');
let input = '';
process.stdin.on('data', (d) => (input += d));
process.stdin.on('end', () => {
  const reply = (t) =>
    process.stdout.write(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: t, session_id: 'stub-srpe', total_cost_usd: 0.01 }));
  if (!/Plan the next unit of work/.test(input)) return reply('READY');
  fs.appendFileSync(process.env.STUB_SEEN, fs.readFileSync(process.cwd() + '/code.txt', 'utf8'));
  reply('` + "```" + String.raw`LOOP-PLAN\n{"done":true,"notes":"nothing eligible"}\n` + "```" + String.raw`');
});
`;

// origin/<base> moves to v2 (the new kit); the work clone keeps the local base branch at v1.
function publishV2(s) {
  writeFileSync(join(s.fe.seed, 'code.txt'), 'v2\n');
  g(s.fe.seed, 'add', '-A');
  g(s.fe.seed, 'commit', '-q', '-m', 'v2');
  g(s.fe.seed, 'push', '-q', 'origin', 'develop');
  g(s.fe.work, 'fetch', '-q', 'origin', '+refs/heads/develop:refs/remotes/origin/develop');
}
// The cloud session: a new branch cut from today's origin/<base>.
const sessionBranch = (s) => g(s.fe.work, 'checkout', '-q', '-b', 'claude/session', 'origin/develop');

function setup() {
  const s = makeSandbox({ withTarget: false, claude: CLAUDE });
  s.seen = join(s.dir, 'seen.log');
  return s;
}
const seen = (s) => (existsSync(s.seen) ? readFileSync(s.seen, 'utf8') : '');

test('a stale local develop is brought to origin/develop before the run plans on it', { skip: !MODULES }, () => {
  const s = setup();
  try {
    publishV2(s);
    sessionBranch(s);
    assert.equal(g(s.fe.work, 'show', 'develop:code.txt'), 'v1', 'precondition: the local develop is the old one');
    const r = runDriver(s, ['--once'], { STUB_SEEN: s.seen });
    assert.equal(r.code, 0, r.out);
    assert.equal(seen(s), 'v2\n', 'the Sr. PE planned on the current tree, not on the snapshot develop');
    assert.equal(g(s.fe.work, 'rev-parse', 'develop'), g(s.fe.work, 'rev-parse', 'origin/develop'));
    assert.equal(g(s.fe.work, 'branch', '--show-current'), 'develop', 'the run still plans on the base');
    assert.match(r.journal, /\[base\] frontend: develop was 1 commit\(s\) behind origin\/develop; fast-forwarded/);
    assert.doesNotMatch(r.journal, /\[base\] backend/, 'the backend develop was current');
  } finally {
    rmSync(s.dir, { recursive: true, force: true });
  }
});

test('a current develop is not touched and the journal stays silent about it', { skip: !MODULES }, () => {
  const s = setup();
  try {
    const before = g(s.fe.work, 'rev-parse', 'develop');
    const r = runDriver(s, ['--once'], { STUB_SEEN: s.seen });
    assert.equal(r.code, 0, r.out);
    assert.equal(g(s.fe.work, 'rev-parse', 'develop'), before);
    assert.doesNotMatch(r.journal, /\[base\] /);
  } finally {
    rmSync(s.dir, { recursive: true, force: true });
  }
});

test('a develop with local commits and an origin that moved on is left alone and says so', { skip: !MODULES }, () => {
  const s = setup();
  try {
    writeFileSync(join(s.fe.work, 'local.txt'), 'pending publish\n');
    g(s.fe.work, 'add', 'local.txt');
    g(s.fe.work, 'commit', '-q', '-m', 'local record');
    const mine = g(s.fe.work, 'rev-parse', 'develop');
    publishV2(s);
    const r = runDriver(s, ['--once'], { STUB_SEEN: s.seen });
    assert.equal(r.code, 0, r.out);
    assert.equal(g(s.fe.work, 'rev-parse', 'develop'), mine, 'local commits are never discarded');
    assert.equal(seen(s), 'v1\n');
    assert.match(r.journal, /\[base\] frontend: develop has local commits and origin\/develop has newer ones; left as is/);
  } finally {
    rmSync(s.dir, { recursive: true, force: true });
  }
});

test('a stale develop that cannot be advanced stops the run before anything is spent', { skip: !MODULES }, () => {
  const s = setup();
  try {
    publishV2(s);
    writeFileSync(join(s.fe.work, 'code.txt'), 'edited by hand\n'); // develop is checked out, tracked change in the way
    const before = g(s.fe.work, 'rev-parse', 'develop');
    const r = runDriver(s, ['--once'], { STUB_SEEN: s.seen });
    assert.equal(r.code, 2, r.out);
    assert.match(r.out, /stopping before the run: frontend: develop is 1 commit\(s\) behind origin\/develop and cannot be fast-forwarded/);
    assert.match(r.out, /stash the local changes, run git merge --ff-only origin\/develop, pop them, then rerun/);
    assert.equal(claudeCalls(s), 0, 'no session started');
    assert.equal(journalFiles(s), '', 'no journal');
    assert.equal(g(s.fe.work, 'rev-parse', 'develop'), before);
    assert.equal(readFileSync(join(s.fe.work, 'code.txt'), 'utf8'), 'edited by hand\n', 'the local change is untouched');
  } finally {
    rmSync(s.dir, { recursive: true, force: true });
  }
});

test('an unreachable origin does not stop the run; it plans on the local develop and says so', { skip: !MODULES }, () => {
  const s = setup();
  try {
    g(s.fe.work, 'remote', 'set-url', 'origin', join(s.dir, 'does-not-exist.git'));
    const r = runDriver(s, ['--once'], { STUB_SEEN: s.seen });
    assert.equal(r.code, 0, r.out);
    assert.equal(seen(s), 'v1\n');
    assert.match(r.journal, /\[base\] frontend: origin\/develop not fetched \(.+\); using the local develop/);
  } finally {
    rmSync(s.dir, { recursive: true, force: true });
  }
});

test('with --target-base-branch a target base that is behind origin is fast-forwarded before the merge of develop', { skip: !MODULES }, () => {
  const s = makeSandbox({ withTarget: true, claude: CLAUDE });
  s.seen = join(s.dir, 'seen.log');
  try {
    // the local clone already has develop-seller (like the loop's); origin carries one extra commit
    g(s.fe.work, 'fetch', '-q', 'origin', '+refs/heads/develop-seller:refs/remotes/origin/develop-seller');
    g(s.fe.work, 'branch', '--no-track', 'develop-seller', 'origin/develop-seller');
    g(s.fe.seed, 'checkout', '-q', 'develop-seller');
    writeFileSync(join(s.fe.seed, 'code.txt'), 'seller2\n');
    g(s.fe.seed, 'add', '-A');
    g(s.fe.seed, 'commit', '-q', '-m', 'seller work pushed by another session');
    g(s.fe.seed, 'push', '-q', 'origin', 'develop-seller');
    const r = runDriver(s, ['--target-base-branch', 'develop-seller', '--once'], { STUB_SEEN: s.seen });
    assert.equal(r.code, 0, r.out);
    assert.match(r.journal, /\[base\] frontend: develop-seller was 1 commit\(s\) behind origin\/develop-seller; fast-forwarded/);
    assert.equal(seen(s), 'seller2\n', 'the plan saw the pushed work');
    assert.equal(g(s.fe.work, 'rev-parse', 'develop-seller'), g(s.fe.work, 'ls-remote', 'origin', 'refs/heads/develop-seller').split('\t')[0]);
  } finally {
    rmSync(s.dir, { recursive: true, force: true });
  }
});
