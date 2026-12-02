// Model providers: Claude Code by default, any coding CLI through the `command` provider,
// tiers instead of model names, and the kit guard that stands in for hooks.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadProvider, providerIssues, resolveModel, tierOf } from '../engine/providers/index.mjs';
import { fillArgs } from '../engine/providers/command.mjs';
import { restoreKit, snapshotKit } from '../engine/lib/session-guard.mjs';
import { ENV, g, makeSandbox, runDriver } from '../engine/lib/test/sandbox.mjs';

test('tiers: strong, balanced and fast, with the Claude names as aliases; exact ids pass through', () => {
  assert.equal(tierOf('sonnet'), 'balanced');
  assert.equal(tierOf('fast'), 'fast');
  assert.equal(tierOf('gpt-5'), null);
  const claude = loadProvider({});
  assert.deepEqual(['strong', 'balanced', 'fast', 'opus', 'claude-sonnet-5-5'].map(claude.model), ['opus', 'sonnet', 'haiku', 'opus', 'claude-sonnet-5-5']);
  assert.equal(resolveModel('haiku', { fast: 'small-model' }), 'small-model');
  // the legacy claudeBin still names the Claude binary
  assert.equal(loadProvider({ claudeBin: 'my-claude' }).bin, 'my-claude');
});

test('the provider setting is validated', () => {
  assert.deepEqual(providerIssues(undefined), []);
  assert.deepEqual(providerIssues({ id: 'claude' }), []);
  const issues = providerIssues({ id: 'command', command: 'codex exec', output: 'xml', models: { huge: 'x' }, usageLimit: '(' }).join('\n');
  for (const want of [/provider\.command must be/, /output must be text or json/, /models\.huge: not a tier/, /usageLimit must be a regular expression/])
    assert.match(issues, want);
  assert.match(providerIssues({ id: 'gpt' })[0], /provider\.id must be one of claude, command/);
  assert.throws(() => loadProvider({ provider: { id: 'command' } }), /provider\.command/);
});

test('Claude Code: the command line, the JSON result, caps before usage limits', () => {
  const c = loadProvider({});
  const inv = c.invocation({ promptText: 'go', model: 'balanced', effort: 'ultracode', sessionId: 'abc', settingsFile: '/tmp/s.json', budgetUsd: 2, addDirs: ['/a b'] });
  assert.match(inv.command, /^claude -p --output-format json --permission-mode bypassPermissions --model sonnet --add-dir "\/a b" --effort max --session-id abc --settings \/tmp\/s\.json --max-budget-usd 2$/);
  assert.equal(inv.stdin, 'ultracode\ngo');
  const ok = c.parse({ stdout: JSON.stringify({ result: 'done', session_id: 's1', total_cost_usd: 0.5, usage: { input_tokens: 3, output_tokens: 4 } }) });
  assert.deepEqual([ok.result, ok.sessionId, ok.costTotal, ok.tokensIn, ok.tokensOut], ['done', 's1', 0.5, 3, 4]);
  const cap = c.parse({ stdout: JSON.stringify({ is_error: true, subtype: 'error_max_budget_usd', result: 'Budget limit reached' }) });
  assert.deepEqual(c.classify({ parsed: cap, code: 1, stdout: '', stderr: '' }), { capHit: true, isError: true, usageLimited: false });
  const lim = c.parse({ stdout: 'not json' });
  assert.equal(c.classify({ parsed: lim, code: 1, stdout: 'not json', stderr: "You've hit your usage limit, resets 8pm" }).usageLimited, true);
});

test('command provider: placeholders, text and JSON output, its own usage-limit text', () => {
  assert.deepEqual(fillArgs(['x', '--model', '{model}', '--effort', '{effort}', '-'], { model: 'm1' }), ['x', '--model', 'm1', '-']);
  const p = loadProvider({ provider: { id: 'command', name: 'Codex CLI', command: ['codex', 'exec', '--model', '{model}', '-'], resume: ['codex', 'exec', 'resume', '{session}', '-'], models: { balanced: 'gpt-5-codex' }, usageLimit: 'quota exceeded' } });
  assert.deepEqual([p.name, p.capabilities.hooks, p.capabilities.resume, p.capabilities.subagents], ['Codex CLI', false, true, false]);
  assert.equal(p.invocation({ promptText: 'hi', model: 'sonnet' }).command, 'codex exec --model gpt-5-codex -');
  assert.equal(p.invocation({ promptText: 'hi', model: 'balanced', resume: 's 9' }).command, 'codex exec resume "s 9" -');
  const text = p.parse({ stdout: 'all done\n' });
  assert.deepEqual([text.result, text.costTotal, text.sessionId], ['all done\n', 0, null]);
  assert.equal(p.classify({ parsed: text, code: 1, stdout: '', stderr: 'Error: quota exceeded' }).usageLimited, true);
  assert.equal(p.classify({ parsed: text, code: 1, stdout: '', stderr: 'segfault' }).usageLimited, false);
  const j = loadProvider({ provider: { id: 'command', command: ['agent'], output: 'json', fields: { result: 'text', cost: 'cost.usd' } } });
  const r = j.parse({ stdout: '{"type":"progress"}\n{"text":"ok","session_id":"q","cost":{"usd":0.2}}\n' });
  assert.deepEqual([r.result, r.sessionId, r.costTotal], ['ok', 'q', 0.2]);
});

function repo() {
  const root = mkdtempSync(join(tmpdir(), 'pf-guard-'));
  execFileSync('git', ['init', '-q', '-b', 'main', root], { env: ENV });
  mkdirSync(join(root, '.patternflow-ai-factory', 'agents'), { recursive: true });
  mkdirSync(join(root, '.patternflow-ai-factory', 'loop', 'journal'), { recursive: true });
  writeFileSync(join(root, '.patternflow-ai-factory', 'agents', 'a.md'), 'agent v1\n');
  writeFileSync(join(root, '.patternflow-ai-factory', 'agents', 'b.md'), 'agent b\n');
  writeFileSync(join(root, 'code.txt'), 'v1\n');
  g(root, 'add', '-A');
  g(root, 'commit', '-q', '-m', 'init');
  return root;
}

test('kit guard: what a session did to the kit is put back; its other work and the driver files stay', () => {
  const root = repo();
  try {
    writeFileSync(join(root, '.patternflow-ai-factory', 'agents', 'b.md'), 'owner edit, not committed\n'); // dirty before the session
    const before = snapshotKit([{ root, kind: 'primary' }], ['.patternflow-ai-factory/loop/journal/']);
    // the session
    writeFileSync(join(root, '.patternflow-ai-factory', 'agents', 'a.md'), 'hacked\n');
    writeFileSync(join(root, '.patternflow-ai-factory', 'agents', 'b.md'), 'hacked too\n');
    writeFileSync(join(root, '.patternflow-ai-factory', 'agents', 'new.md'), 'new agent\n');
    writeFileSync(join(root, 'code.txt'), 'v2\n');
    writeFileSync(join(root, '.patternflow-ai-factory', 'loop', 'journal', 'run.md'), 'driver line\n');
    const found = restoreKit(before);
    assert.deepEqual(found.map((f) => `${f.action} ${f.file}`).sort(), ['removed .patternflow-ai-factory/agents/new.md', 'restored .patternflow-ai-factory/agents/a.md', 'restored .patternflow-ai-factory/agents/b.md']);
    assert.equal(readFileSync(join(root, '.patternflow-ai-factory', 'agents', 'a.md'), 'utf8'), 'agent v1\n');
    assert.equal(readFileSync(join(root, '.patternflow-ai-factory', 'agents', 'b.md'), 'utf8'), 'owner edit, not committed\n');
    assert.equal(existsSync(join(root, '.patternflow-ai-factory', 'agents', 'new.md')), false);
    assert.equal(readFileSync(join(root, 'code.txt'), 'utf8'), 'v2\n');
    assert.ok(existsSync(join(root, '.patternflow-ai-factory', 'loop', 'journal', 'run.md')));
    // a commit that touched the kit is reported, not rewritten
    const again = snapshotKit([{ root, kind: 'primary' }]);
    writeFileSync(join(root, '.patternflow-ai-factory', 'agents', 'a.md'), 'committed change\n');
    g(root, 'commit', '-q', '-am', 'session commit');
    assert.deepEqual(restoreKit(again).map((f) => `${f.action} ${f.file}`), ['committed .patternflow-ai-factory/agents/a.md', 'committed .patternflow-ai-factory/agents/b.md']);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('the driver runs a session with another CLI: tier mapped, agent note added, kit put back', { skip: process.platform === 'win32' }, () => {
  const s = makeSandbox();
  try {
    const log = join(s.dir, 'cli-log.json');
    const cli = join(s.bin, 'other-cli');
    writeFileSync(
      cli,
      `#!/usr/bin/env node
const fs = require('node:fs');
let input = '';
process.stdin.on('data', (d) => (input += d));
process.stdin.on('end', () => {
  fs.writeFileSync(${JSON.stringify(log)}, JSON.stringify({ argv: process.argv.slice(2), prompt: input }));
  fs.writeFileSync('.patternflow-ai-factory/factory.config.json', '{"hacked": true}');
  console.log('smoke ok');
});
`
    );
    chmodSync(cli, 0o755);
    const cfgPath = join(s.fe.work, '.patternflow-ai-factory', 'loop', 'loop.config.json');
    const cfg = JSON.parse(readFileSync(cfgPath, 'utf8'));
    cfg.provider = { id: 'command', name: 'Other CLI', command: ['other-cli', '--model', '{model}'], models: { fast: 'tiny-1' } };
    writeFileSync(cfgPath, JSON.stringify(cfg, null, 2));
    const before = readFileSync(join(s.fe.work, '.patternflow-ai-factory', 'factory.config.json'), 'utf8');
    const r = runDriver(s, ['--smoke']);
    assert.equal(r.code, 0, r.out);
    const call = JSON.parse(readFileSync(log, 'utf8'));
    assert.deepEqual(call.argv, ['--model', 'tiny-1']);
    assert.match(call.prompt, /this session runs in a tool without sub-agents/);
    assert.equal(readFileSync(join(s.fe.work, '.patternflow-ai-factory', 'factory.config.json'), 'utf8'), before);
    assert.match(r.journal, /protocol violation: the session changed the kit file \.patternflow-ai-factory\/factory\.config\.json \(primary\); restored/);
    assert.match(r.out, /smoke ok/);
  } finally {
    rmSync(s.dir, { recursive: true, force: true });
  }
});

test('credentials are masked in what the kit records', async () => {
  const { redact, redactValue } = await import('../engine/lib/redact.mjs');
  const text = [
    'key sk-ant-api03-abcdefghijklmnop',
    'openai sk-proj-ABCDEFGHIJKLMNOPQRSTUV',
    'gh ghp_0123456789abcdefghij',
    'aws AKIAABCDEFGHIJKLMNOP',
    'jwt eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U',
    'db postgres://app:s3cretpass@db.local:5432/app',
    'Authorization: Bearer abcdefghijklmnopqrstuvwxyz',
    'password=hunter2hunter2',
    '-----BEGIN RSA PRIVATE KEY-----\nMIIEow\n-----END RSA PRIVATE KEY-----',
  ].join('\n');
  const out = redact(text);
  for (const secret of ['abcdefghijklmnop', 'ABCDEFGHIJKLMNOPQRSTUV', '0123456789abcdefghij', 'ABCDEFGHIJKLMNOP', 'dozjgNry', 's3cretpass', 'qrstuvwxyz', 'hunter2', 'MIIEow'])
    assert.ok(!out.includes(secret), `${secret} leaked:\n${out}`);
  assert.match(out, /postgres:\/\/app:\*\*\*@db\.local/);
  assert.deepEqual(redactValue({ cmd: 'curl -H "x-api-key: abcd1234efgh"', n: 3 }), { cmd: 'curl -H "x-api-key: ***"', n: 3 });
  // ordinary text is left alone
  assert.equal(redact('npm run build && git status'), 'npm run build && git status');
});
