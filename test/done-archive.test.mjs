// DONE rotation: DONE.md keeps the newest entries, older ones move to archive/DONE-<label>.md
// verbatim, and stay findable by task id or module. The driver rotates on the base before
// planning, in one commit of its own.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { archiveName, findEntries, parseDone, rotateDone, rotationPlan } from '../engine/lib/done-archive.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const HEAD = '# DONE - Completed Tasks\n\nEntries of completed tasks.\n';
const entry = (n, mod) =>
  `---\n### [T-${n}] Task ${n}\n- completed: 2026-01-01 | module: ${mod} | branch: \`feat/T-${n}\`\n- changed: x\n- commits: a | b\n- test: ok\n- spawned / out of scope: none`;
const done = (ids, mod = (n) => (n % 2 ? 'auth' : 'shop')) => `${HEAD}\n${ids.map((n) => entry(n, mod(n))).join('\n\n')}\n`;

test('parse: head and entries in file order, both heading forms', () => {
  const p = parseDone(`${done([1, 2])}\n---\n### T-3 - Old form\n- completed: x\n`);
  assert.deepEqual(p.entries.map((e) => e.id), ['T-1', 'T-2', 'T-3']);
  assert.equal(p.head.join('\n').trim(), HEAD.trim());
  assert.deepEqual(parseDone('# DONE\n').entries, []);
});

test('rotation: only over the limit; the newest entries stay; a milestone moves them all', () => {
  const text = done([1, 2, 3, 4, 5]);
  assert.equal(rotationPlan(text, { maxLines: 1000, keep: 2 }), null, 'under the limit nothing moves');
  const r = rotationPlan(text, { maxLines: 10, keep: 2 });
  assert.deepEqual(r.moved.map((e) => e.id), ['T-1', 'T-2', 'T-3']);
  assert.deepEqual(parseDone(r.doneText).entries.map((e) => e.id), ['T-4', 'T-5']);
  assert.ok(r.doneText.startsWith(HEAD), 'the head stays');
  const all = rotationPlan(text, { force: true, keep: 0 });
  assert.equal(all.moved.length, 5);
  assert.deepEqual(parseDone(all.doneText).entries, []);
  assert.equal(rotationPlan(done([1]), { maxLines: 1, keep: 2 }), null, 'never fewer than keep');
  assert.equal(archiveName('platform admin/2'), 'DONE-platform-admin-2.md');
});

test('on disk: archive appended, entries verbatim, found by id and by module', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pf-done-'));
  try {
    writeFileSync(join(dir, 'DONE.md'), done([1, 2, 3, 4]));
    const a = rotateDone({ tasksDir: dir, label: 'm1', date: '2026-02-01', maxLines: 10, keep: 1 });
    assert.deepEqual(a.moved, ['T-1', 'T-2', 'T-3']);
    assert.ok(a.archiveIsNew);
    writeFileSync(join(dir, 'DONE.md'), `${readFileSync(join(dir, 'DONE.md'), 'utf8')}\n${entry(5, 'auth')}\n`);
    const b = rotateDone({ tasksDir: dir, label: 'm1', maxLines: 10, keep: 1 });
    assert.deepEqual(b.moved, ['T-4']);
    assert.equal(b.archiveIsNew, false);
    const arch = readFileSync(join(dir, 'archive', 'DONE-m1.md'), 'utf8');
    assert.match(arch, /^# DONE archive - m1/);
    for (const n of [1, 2, 3, 4]) assert.ok(arch.includes(entry(n, n % 2 ? 'auth' : 'shop')), `T-${n} moved verbatim`);
    assert.deepEqual(parseDone(readFileSync(join(dir, 'DONE.md'), 'utf8')).entries.map((e) => e.id), ['T-5']);
    assert.deepEqual(findEntries(dir, { id: 'T-2' }).map((e) => e.id), ['T-2']);
    assert.match(findEntries(dir, { id: 'T-2' })[0].text, /^### \[T-2\] Task 2\n- completed/);
    assert.deepEqual(findEntries(dir, { module: 'auth' }).map((e) => e.id), ['T-1', 'T-3', 'T-5'], 'archive first, then DONE.md');
    assert.deepEqual(findEntries(dir, { module: 'aut' }), [], 'whole module names only');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('patternflow history: a task or a module, from DONE.md and the archive', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pf-history-'));
  try {
    const tasks = join(dir, '.patternflow-ai-factory', 'docs', '20-tasks');
    mkdirSync(join(tasks, 'archive'), { recursive: true });
    mkdirSync(join(dir, '.patternflow-ai-factory', 'loop'), { recursive: true });
    writeFileSync(join(dir, '.patternflow-ai-factory', 'loop', 'loop.config.json'), JSON.stringify({ project: 'h' }));
    writeFileSync(join(dir, '.patternflow-ai-factory', 'factory.config.json'), JSON.stringify({ project: 'h' }));
    writeFileSync(join(tasks, 'DONE.md'), done([3]));
    writeFileSync(join(tasks, 'archive', 'DONE-m1.md'), `# DONE archive - m1\n\n${entry(1, 'auth')}\n`);
    const cli = (...a) => spawnSync(process.execPath, [join(root, 'bin', 'patternflow.mjs'), 'history', ...a, '--project', dir], { encoding: 'utf8', cwd: dir });
    assert.match(cli('T-1').stdout, /archive\/DONE-m1\.md\n### \[T-1\] Task 1/);
    assert.match(cli('--module', 'auth').stdout, /T-1[\s\S]*T-3/);
    assert.notEqual(cli('T-9').status, 0);
    assert.notEqual(cli().status, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the driver rotates DONE.md on the base before planning, in one commit', async () => {
  const { makeSandbox, runDriver, g } = await import('../engine/lib/test/sandbox.mjs');
  const s = makeSandbox({
    claude: `let i = ''; process.stdin.on('data', (d) => (i += d)); process.stdin.on('end', () => process.stdout.write(JSON.stringify({ result: /Plan the next unit/.test(i) ? 'no plan here' : 'READY', session_id: 's' })));`,
  });
  try {
    const kit = join(s.fe.work, '.patternflow-ai-factory');
    const cfgPath = join(kit, 'loop', 'loop.config.json');
    const cfg = JSON.parse(readFileSync(cfgPath, 'utf8'));
    cfg.done = { maxLines: 50, keep: 2, archiveAtMilestone: true };
    writeFileSync(cfgPath, JSON.stringify(cfg, null, 2));
    const doneFile = join(kit, 'docs', '20-tasks', 'DONE.md');
    writeFileSync(doneFile, done([1, 2, 3, 4, 5, 6, 7, 8]));
    g(s.fe.work, 'add', '--', doneFile);
    g(s.fe.work, 'commit', '-q', '-m', 'done entries');
    const r = runDriver(s, ['--once']);
    assert.match(r.journal, /\[done-archive\] 6 entries moved to \.patternflow-ai-factory\/docs\/20-tasks\/archive\/DONE-\d{4}-\d{2}-\d{2}\.md \(DONE\.md over 50 lines\)/, r.out);
    assert.deepEqual(parseDone(readFileSync(doneFile, 'utf8')).entries.map((e) => e.id), ['T-7', 'T-8']);
    assert.match(g(s.fe.work, 'log', '-1', '--format=%s'), /^chore: archive 6 DONE entries \(DONE\.md over 50 lines\)$/);
    assert.equal(g(s.fe.work, 'status', '--porcelain', '--', join(kit, 'docs')), '', 'nothing left uncommitted');
    // a second run under the limit leaves it alone
    const again = runDriver(s, ['--once']);
    assert.equal((again.journal.match(/\[done-archive\] \d+ entries moved/g) || []).length, 1);
    assert.ok(existsSync(join(kit, 'docs', '20-tasks', 'archive')));
  } finally {
    rmSync(s.dir, { recursive: true, force: true });
  }
});

test('the driver archives every entry right after a milestone is approved', async () => {
  const { makeSandbox, runDriver, g, MILESTONES } = await import('../engine/lib/test/sandbox.mjs');
  const s = makeSandbox({
    claude: `let i = ''; process.stdin.on('data', (d) => (i += d)); process.stdin.on('end', () => process.stdout.write(JSON.stringify({ result: /Plan the next unit/.test(i) ? 'no plan here' : 'READY', session_id: 's' })));`,
  });
  try {
    const doneFile = join(s.fe.work, '.patternflow-ai-factory', 'docs', '20-tasks', 'DONE.md');
    writeFileSync(doneFile, done([1, 2, 3]));
    g(s.fe.work, 'add', '--', doneFile);
    g(s.fe.work, 'commit', '-q', '-m', 'done entries');
    const m = MILESTONES[0];
    const r = runDriver(s, ['--approve', m, '--once']);
    assert.match(r.journal, new RegExp(`\\[done-archive\\] 3 entries moved to .*archive/DONE-${m}\\.md \\(milestone ${m} approved\\)`), r.out);
    assert.deepEqual(parseDone(readFileSync(doneFile, 'utf8')).entries, []);
    assert.deepEqual(findEntries(join(s.fe.work, '.patternflow-ai-factory', 'docs', '20-tasks'), { id: 'T-2' }).map((e) => e.id), ['T-2']);
  } finally {
    rmSync(s.dir, { recursive: true, force: true });
  }
});
