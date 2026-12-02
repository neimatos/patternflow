// The lane gate closes (novel tasks run unattended) only after the owner has labelled
// decisions.laneRouter.minCasesToClose gate cases; until then it stays open, whatever the
// flag says, and the journal says why.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeSandbox, runDriver } from '../engine/lib/test/sandbox.mjs';

function setGate(s, laneRouter) {
  const p = join(s.fe.work, '.patternflow-ai-factory', 'loop', 'loop.config.json');
  const cfg = JSON.parse(readFileSync(p, 'utf8'));
  cfg.decisions.laneRouter = { ...cfg.decisions.laneRouter, ...laneRouter };
  writeFileSync(p, JSON.stringify(cfg, null, 2));
}

function labelCases(s, n) {
  const dir = join(s.fe.work, '.patternflow-ai-factory', 'loop', 'decisions', 'calibration', 'lane-router', 'cases');
  mkdirSync(dir, { recursive: true });
  for (let i = 1; i <= n; i++)
    writeFileSync(join(dir, `T-${i}.json`), JSON.stringify({ task: `T-${i}`, ownerLane: i % 2 ? 'novel' : 'pattern', resolvedAt: `2026-01-0${i}T00:00:00Z` }));
}


test('the gate stays open below the minimum of labelled cases, and closes from it', () => {
  const s = makeSandbox({ claude: 'console.log(JSON.stringify({ result: "ok", session_id: "s" }));' });
  try {
    // asked closed, no case labelled: kept open with the reason
    setGate(s, { humanGate: false, minCasesToClose: 3 });
    let r = runDriver(s, ['--smoke']);
    assert.match(r.journal, /\[lane-router\] lane gate open \(config asked closed, kept open until 3 labelled cases, now 0\);/);
    // the command line cannot close it early either
    r = runDriver(s, ['--smoke', '--lane-gate', 'closed']);
    assert.match(r.journal, /\[lane-router\] lane gate open \(cli asked closed, kept open until 3 labelled cases, now 0\);/);
    // enough labelled cases: it closes
    labelCases(s, 3);
    r = runDriver(s, ['--smoke']);
    assert.match(r.journal, /\[lane-router\] lane gate closed \(config\)/);
    // 0 removes the minimum
    rmSync(join(s.fe.work, '.patternflow-ai-factory', 'loop', 'decisions'), { recursive: true, force: true });
    setGate(s, { humanGate: false, minCasesToClose: 0 });
    r = runDriver(s, ['--smoke']);
    assert.match(r.journal, /\[lane-router\] lane gate closed \(config\)/);
  } finally {
    rmSync(s.dir, { recursive: true, force: true });
  }
});

test('the default minimum is 100', () => {
  const s = makeSandbox({ claude: 'console.log(JSON.stringify({ result: "ok", session_id: "s" }));' });
  try {
    const p = join(s.fe.work, '.patternflow-ai-factory', 'loop', 'loop.config.json');
    const cfg = JSON.parse(readFileSync(p, 'utf8'));
    delete cfg.decisions.laneRouter.minCasesToClose;
    cfg.decisions.laneRouter.humanGate = false;
    writeFileSync(p, JSON.stringify(cfg, null, 2));
    labelCases(s, 5);
    const r = runDriver(s, ['--smoke']);
    assert.match(r.journal, /\[lane-router\] lane gate open \(config asked closed, kept open until 100 labelled cases, now 5\);/);
  } finally {
    rmSync(s.dir, { recursive: true, force: true });
  }
});
