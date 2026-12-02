#!/usr/bin/env node
// Reproducible demo: a throwaway project with a backlog, three picked blocks and one
// finished run (generated, not a real model run), served on the dashboard. Nothing on
// your machine is touched: the project and the dashboard's project list live in a
// temporary folder, deleted when you stop it (Ctrl+C).
//
//   npm run demo                      dashboard on http://127.0.0.1:4390/?t=demo
//   npm run demo -- --port 5000 --keep    another port; keep the folder after
//   npm run demo -- --no-serve        create the project, print its path and exit
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const pkg = fileURLToPath(new URL('..', import.meta.url));
const argv = process.argv.slice(2);
const opt = (n, d) => (argv.includes(n) ? argv[argv.indexOf(n) + 1] : d);
const PORT = Number(opt('--port', 4390));
const keep = argv.includes('--keep');
const serve = !argv.includes('--no-serve');

const base = mkdtempSync(join(tmpdir(), 'patternflow-demo-'));
const root = join(base, 'demo-shop');
const home = join(base, 'home');
const git = (...a) => execFileSync('git', ['-C', root, '-c', 'user.name=demo', '-c', 'user.email=demo@example.invalid', ...a], { stdio: 'ignore' });
mkdirSync(root, { recursive: true });
execFileSync('git', ['init', '-q', '-b', 'main', root]);

const ops = await import('../bin/ops.mjs');
ops.initProject({ root, name: 'demo-shop' });

// Backlog and three blocks picked from the core pack (seed: not built yet).
const kit = join(root, '.patternflow-ai-factory');
writeFileSync(
  join(kit, 'docs/20-tasks/TODO.md'),
  `# TODO

## [T-001] Sign-in page
Lane: novel. Blocks: core/auth-layout, core/auth.

## [T-002] Orders list
Lane: pattern. Exemplar: data_table.

## [T-003] Rename the order status labels
Lane: mechanical.
`
);
const seed = (block, description) => ({ kind: 'page', repo: 'app', status: 'seed', block, description, exemplar: {}, instances: {}, files: {}, slots: [], verify: {}, docs: [], pairs: [], notes: [] });
writeFileSync(
  join(kit, 'templates/features.json'),
  JSON.stringify({ data_table: seed('core/data-table', 'Data table'), sign_in: seed('core/auth-layout', 'Sign-in page'), crud: seed('core/crud-resource', 'Private CRUD resource') }, null, 2) + '\n'
);

// One finished run, generated: the shape of real events, made-up content.
const runId = '2026-01-15-run-1';
const t0 = Date.parse('2026-01-15T09:00:00Z');
const events = [];
let sid = 0;
const at = (min) => new Date(t0 + min * 60000).toISOString();
const ev = (min, kind, payload = {}, sessionId) => events.push({ ts: at(min), runId, parentId: runId, sessionId, kind, payload: { demo: true, ...payload } });
const session = (start, end, role, task, lane, usd, agents = []) => {
  const id = `demo-session-${++sid}`;
  ev(start, 'session.start', { role, provider: 'claude', model: role.startsWith('srpe') ? 'opus' : 'sonnet', task, lane }, id);
  agents.forEach(([min, type], i) => {
    ev(min, 'session.tool', { tool: 'Agent', phase: 'pre', subagentType: type, description: `${type} for ${task}` }, id);
    ev(min + 0.2, 'session.tool', { tool: 'Read', phase: 'pre', args: '{"file_path":"src/orders/list.tsx"}', agentType: type }, id);
    ev(min + 0.3, 'session.tool', { tool: i % 2 ? 'Bash' : 'Edit', phase: 'post', ok: !(task === 'T-001' && type === 'e2e-verifier'), args: i % 2 ? '{"command":"npm run test"}' : '{"file_path":"src/orders/list.tsx"}', agentType: type }, id);
  });
  ev(end, 'session.end', { status: 'COMPLETED', cost: usd, costDelta: usd, minutes: end - start, exitCode: 0, tokensIn: 42000, tokensOut: 3800 }, id);
};
ev(0, 'run.started', { tasks: 3 });
// T-001: novel, full pipeline, a lane gate the owner confirmed
session(0, 6, 'srpe:plan', 'T-001', null, 0.9);
ev(6, 'router.classified', { task: 'T-001', lane: 'novel', source: 'srpe' });
ev(6.5, 'gate.hit', { task: 'T-001', gate: 'lane' });
ev(9, 'gate.passed', { task: 'T-001', gate: 'lane', answer: 'confirmed' });
ev(9, 'task.started', { task: 'T-001', lane: 'novel' });
session(9, 61, 'task:T-001', 'T-001', 'novel', 6.4, [[10, 'task-orchestrator'], [14, 'feature-spec'], [24, 'layout-builder'], [44, 'e2e-verifier'], [52, 'diff-reviewer'], [57, 'docs-scribe']]);
ev(61, 'task.completed', { task: 'T-001', lane: 'novel', status: 'DONE', usd: 7.3 });
// T-002: pattern lane, copies the exemplar
session(61, 64, 'srpe:plan', 'T-002', null, 0.4);
ev(64, 'router.classified', { task: 'T-002', lane: 'pattern', source: 'srpe', exemplar: 'data_table' });
ev(64, 'task.started', { task: 'T-002', lane: 'pattern' });
session(64, 86, 'lane:pattern:T-002', 'T-002', 'pattern', 1.6, [[65, 'crud-builder'], [78, 'e2e-verifier'], [83, 'docs-scribe']]);
ev(86, 'task.completed', { task: 'T-002', lane: 'pattern', status: 'DONE', usd: 2.0 });
// T-003: mechanical lane
ev(86.5, 'router.classified', { task: 'T-003', lane: 'mechanical', source: 'srpe' });
ev(86.5, 'task.started', { task: 'T-003', lane: 'mechanical' });
session(86.5, 95, 'lane:mechanical:T-003', 'T-003', 'mechanical', 0.2, [[87, 'builder'], [93, 'docs-scribe']]);
ev(95, 'task.completed', { task: 'T-003', lane: 'mechanical', status: 'DONE', usd: 0.2 });
ev(95, 'run.completed', { status: 'ok', totalUsd: 9.5, tasksDone: 3 });

const journal = join(kit, 'loop/journal');
mkdirSync(journal, { recursive: true });
writeFileSync(join(journal, `${runId}.ndjson`), events.map((e) => JSON.stringify(e)).join('\n') + '\n');
writeFileSync(
  join(journal, `${runId}.md`),
  `# Loop ${runId}

Demo data generated by scripts/demo.mjs: no model was called.

- 09:06 [T-001] lane novel (Sr. PE); lane gate confirmed by the owner
- 10:01 [T-001] DONE $7.30
- 11:26 [T-002] lane pattern, exemplar data_table; DONE $2.00
- 11:35 [T-003] lane mechanical; DONE $0.20
`
);
git('add', '-A');
git('commit', '-q', '-m', 'demo project');

// A session transcript, as Claude Code writes it, for the Sessions view: the novel task's
// session with its pipeline skill and three agents. Generated, like the run.
const claudeDir = join(base, 'claude');
const tdir = join(claudeDir, 'projects', root.replace(/[^a-zA-Z0-9]/g, '-'));
const transcriptId = 'demo-session-2';
mkdirSync(join(tdir, transcriptId, 'subagents'), { recursive: true });
const at2 = (min, sec = 0) => new Date(t0 + min * 60000 + sec * 1000).toISOString();
const row = (type, content, ts, tokens = [42000, 900]) =>
  JSON.stringify({ type, timestamp: ts, cwd: root, message: { id: `m-${ts}`, model: 'claude-sonnet-5-5', content, usage: { input_tokens: tokens[0], output_tokens: tokens[1] } } });
const use = (id, name, input) => ({ type: 'tool_use', id, name, input });
const ok = (id, content = 'ok', isError = false) => ({ type: 'tool_result', tool_use_id: id, content, ...(isError ? { is_error: true } : {}) });
const kitDocs = `${root}/.patternflow-ai-factory/docs`;
writeFileSync(join(tdir, `${transcriptId}.jsonl`), [
  row('user', [{ type: 'text', text: 'Execute /feature-completion-pipeline for task T-001: Sign-in page.' }], at2(9)),
  row('assistant', [use('s1', 'Skill', { skill: 'feature-completion-pipeline' })], at2(9, 20)),
  row('user', [ok('s1')], at2(9, 21)),
  row('assistant', [use('a1', 'Agent', { subagent_type: 'feature-spec', description: 'Write the code-level spec for T-001' })], at2(10)),
  row('user', [ok('a1', 'spec written')], at2(14)),
  row('assistant', [use('a2', 'Agent', { subagent_type: 'layout-builder', description: 'Build the sign-in layout from the tokens' })], at2(24)),
  row('user', [ok('a2', 'layout built')], at2(40)),
  row('assistant', [use('b1', 'Bash', { command: 'npm run typecheck', description: 'Typecheck the project' })], at2(41)),
  row('user', [ok('b1', 'src/auth/sign-in.tsx(12,7): error TS2322', true)], at2(42)),
  row('assistant', [use('e1', 'Edit', { file_path: `${root}/src/auth/sign-in.tsx`, old_string: 'a', new_string: 'b' })], at2(43)),
  row('user', [ok('e1')], at2(43, 5)),
  row('assistant', [use('b2', 'Bash', { command: 'npm run typecheck', description: 'Typecheck the project' })], at2(43, 10)),
  row('user', [ok('b2', 'no errors')], at2(44)),
  row('assistant', [use('a3', 'Agent', { subagent_type: 'diff-reviewer', description: 'Review the diff of T-001' })], at2(52)),
  row('user', [ok('a3', 'clean')], at2(56)),
  row('assistant', [use('a4', 'Agent', { subagent_type: 'docs-scribe', description: 'Close T-001' })], at2(57)),
  row('user', [ok('a4', 'closed')], at2(60)),
].join('\n') + '\n');
const sub = (agent, toolUseId, description, rows) => {
  writeFileSync(join(tdir, transcriptId, 'subagents', `agent-${agent}.jsonl`), rows.join('\n') + '\n');
  writeFileSync(join(tdir, transcriptId, 'subagents', `agent-${agent}.meta.json`), JSON.stringify({ agentType: agent, description, toolUseId }));
};
sub('feature-spec', 'a1', 'Write the code-level spec for T-001', [
  row('assistant', [use('r1', 'Read', { file_path: `${kitDocs}/20-tasks/plans/T-001.md` })], at2(10, 10)),
  row('user', [ok('r1')], at2(10, 11)),
  row('assistant', [use('g1', 'Grep', { pattern: 'auth_layout', path: `${root}/.patternflow-ai-factory/templates/features.json` })], at2(10, 30)),
  row('user', [ok('g1')], at2(10, 31)),
  row('assistant', [use('w1', 'Write', { file_path: `${kitDocs}/20-tasks/active/T-001.spec.md`, content: 'spec' })], at2(13, 40)),
  row('user', [ok('w1')], at2(13, 41)),
]);
sub('layout-builder', 'a2', 'Build the sign-in layout from the tokens', [
  row('assistant', [use('r2', 'Read', { file_path: `${root}/.patternflow-ai-factory/design/tokens.json` })], at2(24, 20)),
  row('user', [ok('r2')], at2(24, 21)),
  row('assistant', [use('w2', 'Write', { file_path: `${root}/src/auth/sign-in.tsx`, content: 'x' })], at2(36)),
  row('user', [ok('w2')], at2(36, 1)),
]);
sub('diff-reviewer', 'a3', 'Review the diff of T-001', [
  row('assistant', [use('b3', 'Bash', { command: 'git diff develop...HEAD --stat', description: 'List the changed files' })], at2(52, 30)),
  row('user', [ok('b3')], at2(52, 31)),
]);
sub('docs-scribe', 'a4', 'Close T-001', [
  row('assistant', [use('e2', 'Edit', { file_path: `${kitDocs}/20-tasks/DONE.md`, old_string: '', new_string: '[T-001]' })], at2(58)),
  row('user', [ok('e2')], at2(58, 1)),
]);

// Files dated to the run, so the session reads as finished, not live.
const ended = new Date(t0 + 61 * 60000);
for (const f of [join(tdir, `${transcriptId}.jsonl`), ...readdirSync(join(tdir, transcriptId, 'subagents')).map((n) => join(tdir, transcriptId, 'subagents', n))]) utimesSync(f, ended, ended);

console.log(`Demo project: ${root}`);
if (!serve) process.exit(0);

// The dashboard, with its own project list in the demo folder.
process.env.PATTERNFLOW_HOME = home;
const { addProject } = await import('../server/registry.mjs');
addProject(root);
const server = spawn(process.execPath, [join(pkg, 'server', 'server.mjs'), '--port', String(PORT), '--token', 'demo'], {
  env: { ...process.env, PATTERNFLOW_HOME: home, CLAUDE_CONFIG_DIR: claudeDir },
  stdio: 'inherit',
});
const stop = () => {
  server.kill();
  if (!keep) rmSync(base, { recursive: true, force: true });
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
server.on('exit', stop);
