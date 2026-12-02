// Run seals: each run's journal and ledger hashed and chained at the end of the run, so a
// later change, removal or reordering is reported by `patternflow verify-records`.
import test from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sealRun, verifySeals } from '../engine/lib/seal.mjs';
import { makeSandbox, runDriver } from '../engine/lib/test/sandbox.mjs';

test('seals chain the runs, and any change after sealing is reported', () => {
  const root = mkdtempSync(join(tmpdir(), 'pf-seal-'));
  try {
    const dir = join(root, 'journal');
    mkdirSync(dir);
    const run = (id) => {
      writeFileSync(join(dir, `${id}.md`), `# ${id}\n`);
      writeFileSync(join(dir, `${id}.ndjson`), `{"kind":"run.started","run":"${id}"}\n`);
      return sealRun({ root, journalDir: dir, runId: id, files: [join(dir, `${id}.md`), join(dir, `${id}.ndjson`), join(dir, 'absent.md')] });
    };
    assert.equal(sealRun({ root, journalDir: dir, runId: 'none', files: [join(dir, 'x.md')] }), null, 'no record, no seal');
    run('r1');
    run('r2');
    run('r10');
    assert.deepEqual(verifySeals({ root, journalDir: dir }), { seals: 3, files: 6, problems: [] });

    appendFileSync(join(dir, 'r2.md'), 'a line added later\n');
    assert.deepEqual(verifySeals({ root, journalDir: dir }).problems, ['journal/r2.md: changed after r2 was sealed']);
    writeFileSync(join(dir, 'r2.md'), '# r2\n');

    unlinkSync(join(dir, 'r1.ndjson'));
    assert.deepEqual(verifySeals({ root, journalDir: dir }).problems, ['journal/r1.ndjson: sealed by r1, now missing']);
    writeFileSync(join(dir, 'r1.ndjson'), '{"kind":"run.started","run":"r1"}\n');

    // a whole run and its seal removed: the next seal no longer finds the one it named
    for (const f of ['r2.md', 'r2.ndjson', 'r2.seal.json']) unlinkSync(join(dir, f));
    assert.deepEqual(verifySeals({ root, journalDir: dir }).problems, ['r10.seal.json: the chain is broken before it (a seal was changed, removed or added)']);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('the driver seals a run when it ends, and verify-records reads it', () => {
  const s = makeSandbox({ claude: 'console.log(JSON.stringify({ result: "ok", session_id: "s" }));' });
  try {
    runDriver(s, ['--once']);
    const jdir = join(s.fe.work, '.patternflow-ai-factory', 'loop', 'journal');
    const seals = readdirSync(jdir).filter((f) => f.endsWith('.seal.json'));
    assert.equal(seals.length, 1, readdirSync(jdir).join(','));
    const r = verifySeals({ root: s.fe.work, journalDir: jdir });
    assert.deepEqual(r.problems, []);
    assert.ok(r.files >= 1);
    // a smoke test leaves no seal
    runDriver(s, ['--smoke']);
    assert.equal(readdirSync(jdir).filter((f) => f.endsWith('.seal.json')).length, 1);
    assert.ok(existsSync(join(jdir, seals[0])));
  } finally {
    rmSync(s.dir, { recursive: true, force: true });
  }
});
