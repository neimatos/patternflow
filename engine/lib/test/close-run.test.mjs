// Closing a task with subtasks: the last one closes the task (DONE entry). The real driver,
// real git repos and a fake `claude` playing the Sr. PE and the sessions.
import './develop-base.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { DONE, ENGINE, ENV, MODULES, g, makeSandbox, runDriver } from './sandbox.mjs';

const TODO_TEXT = `# TODO

## BACKLOG

### [T-X] Two part thing
- type: feature | priority: 1
- surface: tenant-panel | repo: frontend
`;

// STUB_MODE: close-ok (closes when asked) | close-partial (insists on PARTIAL) | done-no-entry
const CLAUDE = String.raw`
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');
let input = '';
process.stdin.on('data', (d) => (input += d));
process.stdin.on('end', () => {
  const fence = '` + "```" + String.raw`';
  const reply = (text, sid) =>
    process.stdout.write(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: text, session_id: sid, total_cost_usd: 0.01 }));
  const block = (name, o) => fence + name + '\n' + JSON.stringify(o) + '\n' + fence;
  fs.appendFileSync(process.env.STUB_PROMPTS, input + '\n=====END=====\n');
  if (/Plan the next unit of work/.test(input))
    return reply(block('LOOP-PLAN', { done: false, milestone: null, task: 'T-X', pipeline: 'feature-completion-pipeline',
      subtasks: [{ id: 'T-X.1', scope: 'first part' }, { id: 'T-X.2', scope: 'second part' }], allow: [], notes: 'n', lane: 'novel' }), 'srpe');
  const closing = /Task T-X is not closed/.test(input);
  if (!closing && !/Execute \//.test(input)) return reply('READY', 'srpe');
  const sub = closing ? 'T-X.2' : (/Subtask: (T-X\.\d)/.exec(input) || [])[1];
  const result = (status) => block('LOOP-RESULT', { task: 'T-X', subtask: sub, status, phase: 'PHASE 6', summary: status === 'PARTIAL' ? 'PARTIAL: not task close' : 'closed', commits: [] });
  const mode = process.env.STUB_MODE;
  if (closing && mode === 'close-ok') {
    const fe = process.env.FACTORY_FRONTEND_ROOT;
    const git = (...a) => execFileSync('git', ['-C', fe, ...a], { encoding: 'utf8', stdio: 'pipe' }).trim();
    const branch = git('symbolic-ref', '--short', 'HEAD');
    fs.appendFileSync(fe + '/` + DONE + String.raw`', '### [T-X] Two part thing\n- completed: today\n');
    git('add', '` + DONE + String.raw`');
    git('commit', '-q', '-m', 'docs: close T-X');
    git('checkout', '-q', 'develop');
    git('merge', '-q', '--no-ff', '-m', 'merge T-X close', branch);
    return reply(result('DONE'), 'sess-T-X.2');
  }
  if (!closing && mode === 'done-no-entry' && sub === 'T-X.2') return reply(result('DONE'), 'sess-' + sub);
  reply(result('PARTIAL'), 'sess-' + sub);
});
`;

function setup() {
  const s = makeSandbox({ withTarget: false, claude: CLAUDE, todo: TODO_TEXT });
  s.prompts = join(s.dir, 'prompts.log');
  return s;
}
// As in the cloud: the first run stops at the lane gate, the owner confirms, the second executes.
function run(s, mode) {
  const env = { STUB_MODE: mode, STUB_PROMPTS: s.prompts, FACTORY_LANE_GATE_EXIT: '1' };
  const first = runDriver(s, ['--once'], env);
  assert.match(first.out, /LANE GATE PENDING T-X/, first.out);
  execFileSync('node', [join(ENGINE, 'gate-answer.mjs'), 'T-X', 'confirmed'], { cwd: s.fe.work, env: ENV, stdio: 'pipe' });
  return runDriver(s, ['--once'], env);
}
const prompts = (s) => (existsSync(s.prompts) ? readFileSync(s.prompts, 'utf8').split('=====END=====').filter((x) => x.trim()) : []);
const sessionPrompts = (s) => prompts(s).filter((p) => /Execute \/|Task T-X is not closed/.test(p));

test('the last subtask is told to close; when it stops at PARTIAL anyway it is asked once to close, and the task closes', { skip: !MODULES }, () => {
  const s = setup();
  try {
    const r = run(s, 'close-ok');
    assert.equal(r.code, 0, r.out);
    const ps = sessionPrompts(s);
    assert.equal(ps.length, 3, 'two subtasks and one close');
    assert.match(ps[0], /Subtask: T-X\.1 .*This is subtask 1 of 2: stop at its checkpoint with status PARTIAL/);
    assert.match(ps[1], /Subtask: T-X\.2 .*This is the last subtask \(2 of 2\): after its checkpoint, close the whole task/);
    assert.match(ps[2], /Task T-X is not closed: its last session \(T-X\.2\) stopped at PARTIAL/);
    assert.match(r.journal, /\[close\] T-X\.2 is the last subtask and stopped at PARTIAL; asking it to close T-X/);
    assert.match(r.journal, /task T-X: done/);
    assert.match(g(s.fe.work, 'show', `develop:${DONE}`), /### \[T-X\] Two part thing/);
  } finally {
    rmSync(s.dir, { recursive: true, force: true });
  }
});

test('a last subtask that stays at PARTIAL parks the task instead of calling it done', { skip: !MODULES }, () => {
  const s = setup();
  try {
    const r = run(s, 'close-partial');
    assert.equal(r.code, 0, r.out);
    assert.equal(sessionPrompts(s).length, 3);
    assert.match(r.journal, /PARKED for the owner: T-X/);
    assert.match(r.journal, /the last subtask T-X\.2 stopped at PARTIAL twice; the task close \(DONE entry, TODO removal\) did not run/);
    assert.doesNotMatch(r.journal, /task T-X: done/);
  } finally {
    rmSync(s.dir, { recursive: true, force: true });
  }
});

test('DONE without the DONE entry on the base is not done: parked, and the next run asks the last session to close', { skip: !MODULES }, () => {
  const s = setup();
  try {
    const r = run(s, 'done-no-entry');
    assert.equal(r.code, 0, r.out);
    assert.match(r.journal, /reported done, but DONE\.md on develop has no entry for T-X: the task close did not run/);
    assert.doesNotMatch(r.journal, /task T-X: done/);
    const state = JSON.parse(readFileSync(join(s.fe.work, '.patternflow-ai-factory/loop/state/state.json'), 'utf8'));
    assert.equal(state.tasks['T-X'].sessions['T-X.2'].status, 'PARTIAL', 'set up for the close on the next run');
  } finally {
    rmSync(s.dir, { recursive: true, force: true });
  }
});
