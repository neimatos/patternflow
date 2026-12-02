// The Sr. PE's name: init picks one, the owner can change it, the driver uses it in what
// people read and tells it to the session. Without a name, messages stay as they were.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NAMES, nameIssue, pickName, srpeLabels } from '../engine/lib/srpe.mjs';
import { loadProject } from '../engine/lib/project.mjs';
import * as ops from '../bin/ops.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));

test('labels: "Grace (Sr. PE)" with a name, the old wording without one', () => {
  assert.deepEqual(srpeLabels({}), { name: null, label: 'Sr. PE', the: 'the Sr. PE' });
  assert.deepEqual(srpeLabels({ srpe: { name: 'Grace' } }), { name: 'Grace', label: 'Grace (Sr. PE)', the: 'Grace (Sr. PE)' });
  assert.equal(srpeLabels({ srpe: { name: '<script>' } }).name, null, 'an invalid name is ignored');
  assert.equal(nameIssue('Margaret Hamilton'), null);
  assert.equal(nameIssue("D'Arcy"), null);
  assert.match(nameIssue(''), /1 to 40/);
  assert.ok(NAMES.includes(pickName(() => 0)));
});

test('init names the Sr. PE; the owner can choose or change the name', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pf-srpe-'));
  const other = mkdtempSync(join(tmpdir(), 'pf-srpe-'));
  try {
    for (const d of [dir, other]) execFileSync('git', ['init', '-q', '-b', 'main', d]);
    ops.initProject({ root: dir, name: 'demo' });
    const picked = loadProject({ root: dir }).cfg.srpe.name;
    assert.ok(NAMES.includes(picked), picked);
    ops.initProject({ root: other, name: 'demo', srpeName: 'Ada' });
    assert.equal(loadProject({ root: other }).cfg.srpe.name, 'Ada');
    assert.throws(() => ops.initProject({ root: mkdtempSync(join(tmpdir(), 'pf-srpe-')), name: 'x', srpeName: '42' }), /--srpe-name/);
    // the CLI shows and changes it; doctor reports it
    const cli = (...a) => spawnSync(process.execPath, [join(root, 'bin', 'patternflow.mjs'), ...a, '--project', dir], { encoding: 'utf8', cwd: dir });
    assert.match(cli('srpe').stdout, new RegExp(`goes by ${picked}[\\s\\S]*Senior Principal Engineer`));
    assert.match(cli('srpe', 'name', 'Margaret').stdout, /now goes by Margaret/);
    assert.equal(loadProject({ root: dir }).cfg.srpe.name, 'Margaret');
    assert.notEqual(cli('srpe', 'name', '!!').status, 0);
    assert.match(ops.doctor(dir).checks.find((c) => /Sr\. PE/.test(c.name)).detail, /goes by Margaret/);
  } finally {
    for (const d of [dir, other]) rmSync(d, { recursive: true, force: true });
  }
});

test('the driver uses the name in the journal and tells it to the session', async () => {
  const { makeSandbox, runDriver } = await import('../engine/lib/test/sandbox.mjs');
  const log = join(tmpdir(), `pf-srpe-prompts-${process.pid}.log`);
  const s = makeSandbox({
    claude: `const fs = require('node:fs'); let i = ''; process.stdin.on('data', (d) => (i += d)); process.stdin.on('end', () => { fs.appendFileSync(${JSON.stringify(log)}, i + '\\n==END==\\n'); process.stdout.write(JSON.stringify({ result: /Plan the next unit/.test(i) ? 'no plan here' : 'READY', session_id: 's' })); });`,
  });
  try {
    const cfgPath = join(s.fe.work, '.patternflow-ai-factory', 'loop', 'loop.config.json');
    const cfg = JSON.parse(readFileSync(cfgPath, 'utf8'));
    cfg.srpe = { name: 'Grace' };
    writeFileSync(cfgPath, JSON.stringify(cfg, null, 2));
    const r = runDriver(s, ['--once']);
    assert.match(r.journal, /bootstrapping the Grace \(Sr\. PE\) session/);
    assert.match(r.journal, /Grace \(Sr\. PE\) returned no LOOP-PLAN/);
    assert.match(readFileSync(log, 'utf8'), /You are the Sr\. Principal Engineer \(Sr\. PE\) session of the [\w-]+ unattended loop\. Your name in this project is Grace;/);
  } finally {
    rmSync(s.dir, { recursive: true, force: true });
    rmSync(log, { force: true });
  }
});
