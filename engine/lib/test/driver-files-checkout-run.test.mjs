// The run opens the day's journal on start; if the same name is tracked and differs in develop-<name>,
// the target base checkout must not fail. Real driver, real git repos, fake `claude`.
import './develop-base.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { MODULES, claudeCalls, g, makeSandbox, runDriver } from './sandbox.mjs';

const CLAUDE = String.raw`
let input = '';
process.stdin.on('data', (d) => (input += d));
process.stdin.on('end', () => {
  const reply = (t) =>
    process.stdout.write(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: t, session_id: 'stub-srpe', total_cost_usd: 0.01 }));
  if (!/Plan the next unit of work/.test(input)) return reply('READY');
  reply('` + "```" + String.raw`LOOP-PLAN\n{"done":true,"notes":"nothing eligible"}\n` + "```" + String.raw`');
});
`;

const today = new Date().toISOString().slice(0, 10);
const JOURNAL = `.patternflow-ai-factory/loop/journal/${today}-run-1.md`;
const LEDGER = `.patternflow-ai-factory/loop/journal/${today}-run-1.ndjson`;

// The same journal tracked on the base branch and on develop-seller, with different contents.
function trackDifferingJournals(s) {
  const seed = s.fe.seed;
  mkdirSync(join(seed, '.patternflow-ai-factory/loop/journal'), { recursive: true });
  g(seed, 'checkout', '-q', 'develop-seller');
  writeFileSync(join(seed, JOURNAL), `# Loop ${today}-run-1\n\nseller version\n`);
  writeFileSync(join(seed, LEDGER), '{"seller":1}\n');
  g(seed, 'add', '-A');
  g(seed, 'commit', '-q', '-m', 'journal on seller');
  g(seed, 'push', '-q', 'origin', 'develop-seller');
  g(seed, 'checkout', '-q', 'develop');
  mkdirSync(join(seed, '.patternflow-ai-factory/loop/journal'), { recursive: true });
  writeFileSync(join(seed, JOURNAL), `# Loop ${today}-run-1\n\ndevelop version\n`);
  writeFileSync(join(seed, LEDGER), '{"develop":1}\n');
  g(seed, 'add', '-A');
  g(seed, 'commit', '-q', '-m', 'journal on develop');
  g(seed, 'push', '-q', 'origin', 'develop');
  g(s.fe.work, 'pull', '-q', '--ff-only', 'origin', 'develop');
}

test('the run switches to the target base although its own journal files differ there', { skip: !MODULES }, () => {
  const s = makeSandbox({ withTarget: true, claude: CLAUDE });
  try {
    trackDifferingJournals(s);
    const r = runDriver(s, ['--target-base-branch', 'develop-seller', '--once']);
    assert.equal(r.code, 0, r.out);
    assert.equal(g(s.fe.work, 'branch', '--show-current'), 'develop-seller');
    assert.ok(claudeCalls(s) >= 2, 'the Sr. PE ran, so the run got past the checkout');
    assert.doesNotMatch(r.out + r.journal, /git checkout develop-seller failed/);
    // the run's journal keeps being written, now onto the destination branch's file
    const text = readFileSync(join(s.fe.work, JOURNAL), 'utf8');
    assert.match(text, /Loop .*run-1/);
    assert.match(text, /switched from develop to develop-seller/);
  } finally {
    rmSync(s.dir, { recursive: true, force: true });
  }
});

test('origin/develop merges into the target base although the run\'s journal files exist untracked there', { skip: !MODULES }, () => {
  const s = makeSandbox({ withTarget: true, claude: CLAUDE });
  try {
    const seed = s.fe.seed;
    g(seed, 'checkout', '-q', 'develop');
    mkdirSync(join(seed, '.patternflow-ai-factory/loop/journal'), { recursive: true });
    writeFileSync(join(seed, JOURNAL), `# Loop ${today}-run-1\n\ndevelop version\n`);
    writeFileSync(join(seed, LEDGER), '{"develop":1}\n');
    writeFileSync(join(seed, '.patternflow-ai-factory/docs/20-tasks/TODO.md'), '# TODO\n- newer on develop\n');
    g(seed, 'add', '-A');
    g(seed, 'commit', '-q', '-m', 'records on develop');
    g(seed, 'push', '-q', 'origin', 'develop');
    const r = runDriver(s, ['--target-base-branch', 'develop-seller', '--once']);
    assert.equal(r.code, 0, r.out);
    assert.match(r.journal, /merged origin\/develop into develop-seller/);
    assert.doesNotMatch(r.journal, /not merged into develop-seller/);
    assert.match(readFileSync(join(s.fe.work, '.patternflow-ai-factory/docs/20-tasks/TODO.md'), 'utf8'), /newer on develop/);
  } finally {
    rmSync(s.dir, { recursive: true, force: true });
  }
});
