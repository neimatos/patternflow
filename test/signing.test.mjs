// Commit signing (docs/signing.md) and absolute paths for agents. Real gpg in throwaway
// keyrings: an owner key and a provider key, task / spec / kit commits, the driver signing
// task work as the owner and its own commits as the provider, and parking unsigned work.
import '../engine/lib/test/develop-base.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ENVIRONMENT_KEY, checkCommits, environmentSigning, generateProviderKey, gitEnv, identityFor, kindLines, policyNeeds, resolveSigning, signingConfig, signingIssues } from '../engine/lib/signing.mjs';
import { absolutePaths, relativeRefs, syncAgents } from '../engine/lib/agents.mjs';
import { denyReason } from '../engine/lib/bash-policy.mjs';
import * as ops from '../bin/ops.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const CLI = join(root, 'bin', 'patternflow.mjs');
const hasGpg = spawnSync('gpg', ['--version']).status === 0;

// No git config from the machine: a cloud session's own signing would otherwise be found.
const NO_MACHINE_GIT = { GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };

// A keyring with an owner key and a provider key; their secrets as the environment carries them.
function keyring() {
  const home = mkdtempSync(join(tmpdir(), 'pfg-'));
  const env = { ...process.env, ...NO_MACHINE_GIT, GNUPGHOME: home };
  delete env.GIT_SIGNING_KEY;
  delete env.PROVIDER_SIGNING_KEY;
  const owner = generateProviderKey({ name: 'Ana Owner', email: 'ana@example.com' }, env);
  const provider = generateProviderKey({ name: 'Claude', email: 'noreply@anthropic.com' }, env);
  return {
    home,
    env,
    owner,
    provider,
    secrets: { GIT_SIGNING_KEY: Buffer.from(owner.secret).toString('base64'), PROVIDER_SIGNING_KEY: Buffer.from(provider.secret).toString('base64'), OWNER_GIT_NAME: 'Ana Owner', OWNER_GIT_EMAIL: 'ana@example.com' },
    done: () => {
      spawnSync('gpgconf', ['--kill', 'gpg-agent'], { env });
      rmSync(home, { recursive: true, force: true });
    },
  };
}
// A second, empty keyring: what a fresh cloud container has before the secrets are imported.
function freshEnv(extra) {
  const home = mkdtempSync(join(tmpdir(), 'pfg-'));
  return { env: { ...process.env, ...NO_MACHINE_GIT, GNUPGHOME: home, ...extra }, done: () => (spawnSync('gpgconf', ['--kill', 'gpg-agent'], { env: { ...process.env, GNUPGHOME: home } }), rmSync(home, { recursive: true, force: true })) };
}
const gitIn = (dir, env) => (...a) => execFileSync('git', ['-C', dir, ...a], { encoding: 'utf8', env, stdio: ['ignore', 'pipe', 'pipe'] }).trim();

test('keys from the environment: imported, matched to the identities, and what is missing', { skip: !hasGpg }, () => {
  const k = keyring();
  const f = freshEnv(k.secrets);
  try {
    const s = resolveSigning({ cfg: { signing: { enabled: true } }, env: f.env });
    assert.deepEqual(s.issues, []);
    assert.equal(s.owner.key, k.owner.fingerprint);
    assert.equal(s.provider.key, k.provider.fingerprint);
    assert.equal(s.provider.email, 'noreply@anthropic.com');
    assert.deepEqual(s.kinds.task.lines, ['Generated with Claude Code'], 'the default policy');
    // an owner email the key does not carry
    const wrong = resolveSigning({ cfg: {}, env: { ...f.env, OWNER_GIT_EMAIL: 'other@example.com' } });
    assert.match(wrong.issues.join(';'), /no user id with other@example\.com/);
    // nothing at all
    const none = resolveSigning({ cfg: {}, env: { ...f.env, GIT_SIGNING_KEY: '', PROVIDER_SIGNING_KEY: '', OWNER_GIT_NAME: '', OWNER_GIT_EMAIL: '', GNUPGHOME: mkdtempSync(join(tmpdir(), 'pfg-')) } });
    assert.match(none.issues.join(';'), /no owner key[\s\S]*no owner identity[\s\S]*no provider signing for noreply@anthropic\.com: this machine.s git does not sign as it/);
    assert.match(resolveSigning({ cfg: {}, env: { ...f.env, GIT_SIGNING_KEY: 'not a key' } }).issues.join(';'), /GIT_SIGNING_KEY is set but is not a PGP secret key/);
  } finally {
    f.done();
    k.done();
  }
});

test('patternflow commit: task signed by the owner with the trailer, spec co-signed, kit by the provider', { skip: !hasGpg }, () => {
  const k = keyring();
  const dir = mkdtempSync(join(tmpdir(), 'pf-sign-'));
  try {
    const env = { ...k.env, ...k.secrets };
    const git = gitIn(dir, env);
    git('init', '-q', '-b', 'develop');
    ops.initProject({ root: dir, name: 'sign', baseBranch: 'develop' });
    const commit = (kind, msg) => spawnSync(process.execPath, [CLI, 'commit', '--kind', kind, '--project', dir, '--', '--allow-empty', '-m', msg], { encoding: 'utf8', env });
    // kit: the provider authors and signs
    let r = commit('kit', 'chore: kit files');
    assert.equal(r.status, 0, r.stderr);
    assert.equal(git('log', '-1', '--format=%an <%ae>|%G?|%GF'), `Claude <noreply@anthropic.com>|${git('log', '-1', '--format=%G?')}|${k.provider.fingerprint}`);
    // task: the owner, and the trailer
    r = commit('task', 'feat: booking calendar');
    assert.equal(r.status, 0, r.stderr);
    assert.equal(git('log', '-1', '--format=%an <%ae>'), 'Ana Owner <ana@example.com>');
    assert.equal(git('log', '-1', '--format=%GF'), k.owner.fingerprint);
    assert.match(git('log', '-1', '--format=%B'), /feat: booking calendar\n\nGenerated with Claude Code/);
    assert.deepEqual(checkCommits(dir, 'HEAD~1..HEAD', { key: k.owner.fingerprint, lines: ['Generated with Claude Code'], env }), []);
    // spec: the owner signs, co-authored by the provider, and a tag the provider signs
    r = commit('spec', 'docs: spec of the waiting list');
    assert.equal(r.status, 0, r.stderr);
    assert.equal(git('log', '-1', '--format=%GF'), k.owner.fingerprint);
    assert.match(git('log', '-1', '--format=%B'), /Co-authored-by: Claude <noreply@anthropic\.com>/);
    const tag = `cosign/${git('rev-parse', 'HEAD').slice(0, 12)}`;
    assert.match(r.stdout, new RegExp(`co-signed by Claude: tag ${tag}`));
    const v = spawnSync('git', ['-C', dir, 'tag', '-v', tag], { encoding: 'utf8', env });
    assert.equal(v.status, 0, v.stderr);
    assert.match(v.stderr, /Good signature from "Claude <noreply@anthropic\.com>"/);
    // the check finds an unsigned commit, a commit by another key and a missing trailer
    git('-c', 'user.name=x', '-c', 'user.email=x@x', 'commit', '-q', '--allow-empty', '-m', 'unsigned');
    const bad = checkCommits(dir, 'HEAD~3..HEAD', { key: k.owner.fingerprint, lines: ['Generated with Claude Code'], env });
    // newest first: the unsigned commit, the spec (no trailer: a spec is not task work); the task passes
    assert.deepEqual(bad.map((b) => b.problem.replace(/ \(.*| [0-9A-F]{40}.*/, '')), ['not signed', 'the message lacks "Generated with Claude Code"']);
    assert.ok(checkCommits(dir, 'HEAD~3', { key: k.owner.fingerprint, env })[0].problem.startsWith('signed by'), 'the kit commit is the provider key, not the owner');
  } finally {
    rmSync(dir, { recursive: true, force: true });
    k.done();
  }
});

test('a session cannot switch signing off or change the identity', () => {
  for (const cmd of ['git commit --no-gpg-sign -m x', 'git -c commit.gpgsign=false commit -m x', 'git config user.email me@x', 'git config --global user.signingkey ABC', 'git config commit.gpgsign false'])
    assert.match(denyReason(cmd, root) || '', /Commit signing and identity are set by the driver/, cmd);
  // an ordinary commit is not this rule's business (whether the branch allows it is another rule)
  assert.doesNotMatch(denyReason('git commit -m "feat: x"', root) || '', /Commit signing and identity/);
});

test('agents: kit paths absolute for this machine; relative paths found in plans', () => {
  assert.equal(absolutePaths('read `.patternflow-ai-factory/docs/x.md` and .claude/skills/y, not /a/.claude/z or x.claude/w', '/w/r/'), 'read `/w/r/.patternflow-ai-factory/docs/x.md` and /w/r/.claude/skills/y, not /a/.claude/z or x.claude/w');
  const dir = mkdtempSync(join(tmpdir(), 'pf-paths-'));
  try {
    spawnSync('git', ['init', '-q', '-b', 'main', dir]);
    ops.initProject({ root: dir, name: 'paths' });
    const agent = readFileSync(join(dir, '.claude', 'agents', 'docs-scribe.md'), 'utf8');
    assert.ok(agent.includes(`${dir}/.patternflow-ai-factory/docs/20-tasks/DONE.md`), 'the runtime copy has absolute paths');
    assert.ok(!/[\s`(]\.patternflow-ai-factory\//.test(agent), 'no relative kit path left');
    assert.match(agent, /Every path in this file and in the brief is absolute/);
    assert.match(readFileSync(join(dir, '.gitignore'), 'utf8'), /^\.claude\/agents\/$/m);
    assert.deepEqual(syncAgents(dir, { check: true }).copied, [], 'in sync on this machine');
    assert.ok(ops.doctor(dir).checks.find((c) => /not tracked by git/.test(c.name)).ok);
    // tracked runtime copies are refused
    spawnSync('git', ['-C', dir, 'add', '-f', '.claude/agents']);
    assert.equal(ops.doctor(dir).checks.find((c) => /not tracked by git/.test(c.name)).ok, false);
    mkdirSync(join(dir, 'src'), { recursive: true });
    writeFileSync(join(dir, 'src', 'a.ts'), '');
    assert.deepEqual(relativeRefs(`edit \`src/a.ts\` and \`${dir}/src/a.ts\` and \`src/missing.ts\``, [dir]), ['src/a.ts']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// The stand-in CLI: one task, committed by the "session" with plain git (the environment signs
// it), with or without the trailer, then merged and closed; the plan names a relative path.
const stub = (withTrailer, DONE) => String.raw`
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');
let input = '';
process.stdin.on('data', (d) => (input += d));
process.stdin.on('end', () => {
  const fence = '` + '```' + String.raw`';
  const reply = (text, sid) => process.stdout.write(JSON.stringify({ result: text, session_id: sid, total_cost_usd: 0.01 }));
  const block = (name, o) => fence + name + '\n' + JSON.stringify(o) + '\n' + fence;
  const fe = process.env.FACTORY_FRONTEND_ROOT;
  const git = (...a) => execFileSync('git', ['-C', fe, ...a], { encoding: 'utf8', stdio: 'pipe' }).trim();
  if (/Plan the next unit of work/.test(input)) {
    if (fs.readFileSync(fe + '/` + DONE + String.raw`', 'utf8').includes('[T-1]')) return reply(block('LOOP-PLAN', { done: true, task: null }), 'srpe');
    fs.mkdirSync(fe + '/.patternflow-ai-factory/docs/20-tasks/plans', { recursive: true });
    fs.writeFileSync(fe + '/.patternflow-ai-factory/docs/20-tasks/plans/T-1.md', '# T-1\n- read \x60.patternflow-ai-factory/docs/20-tasks/TODO.md\x60, edit \x60' + fe + '/code.txt\x60\n');
    return reply(block('LOOP-PLAN', { done: false, milestone: null, task: 'T-1', pipeline: 'feature-completion-pipeline', subtasks: [], allow: [], notes: 'n', lane: 'mechanical', exemplar: null, units: [], delta: {}, standards: [], lane_rationale: 'rename', files_new: 0, files_modified: 1, files_estimate: 1, lane_checks: { new_ux_pattern: false, new_rbac_namespace: false, new_tenant_setting: false, sensitive: [], sensitive_without_analogue: [], mid_flight: false, doc_only: false }, lane_analysis: null, ci: { tier: 0, workspaces: [], reason: 'stub' } }), 'srpe');
  }
  if (!/T-1/.test(input)) return reply('READY', 'srpe');
  const branch = git('symbolic-ref', '--short', 'HEAD');
  fs.writeFileSync(fe + '/code.txt', 'v2\n');
  fs.appendFileSync(fe + '/` + DONE + String.raw`', '### [T-1] closed\n- completed: today\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'chore: T-1', ...(${withTrailer} ? ['-m', 'Generated with Claude Code'] : []));
  git('checkout', '-q', 'develop');
  git('merge', '-q', '--no-ff', '-m', 'merge T-1', branch);
  reply(block('LOOP-RESULT', { task: 'T-1', subtask: null, status: 'DONE', phase: 'close', summary: 'done', commits: [] }), 'sess-1');
});
`;

for (const withTrailer of [true, false])
  test(`the driver: task commits signed as the owner, ${withTrailer ? 'closed' : 'parked without the trailer'}; records signed by the provider`, { skip: !hasGpg }, async () => {
    const { makeSandbox, runDriver, g, DONE } = await import('../engine/lib/test/sandbox.mjs');
    const k = keyring();
    const s = makeSandbox({ withTarget: false, claude: stub(withTrailer, DONE), todo: '# TODO\n\n## BACKLOG\n\n### [T-1] Rename\n- type: chore | priority: 1\n' });
    try {
      const cfgPath = join(s.fe.work, '.patternflow-ai-factory', 'loop', 'loop.config.json');
      const cfg = JSON.parse(readFileSync(cfgPath, 'utf8'));
      cfg.milestones = [];
      cfg.signing = { enabled: true };
      cfg.records = { publish: 'commit', branch: 'patternflow-records', remote: 'origin', transcripts: 'off' };
      writeFileSync(cfgPath, JSON.stringify(cfg, null, 2));
      g(s.fe.work, 'add', '-A');
      g(s.fe.work, 'commit', '-q', '-m', 'kit config');
      // without keys the run does not start
      const refused = runDriver(s, ['--once'], { GNUPGHOME: mkdtempSync(join(tmpdir(), 'pfg-')) });
      assert.equal(refused.code, 2);
      assert.match(refused.out, /signing is on but cannot sign/);
      const r = runDriver(s, ['--once'], { GNUPGHOME: k.home, ...k.secrets });
      const git = gitIn(s.fe.work, { ...process.env, GNUPGHOME: k.home });
      const work = git('log', '-1', '--format=%an|%GF|%B', 'chore/T-1');
      assert.equal(work.split('|')[0], 'Ana Owner', r.out);
      assert.equal(work.split('|')[1], k.owner.fingerprint, 'the session commit is signed by the owner key');
      if (withTrailer) assert.match(r.journal, /task T-1: done/);
      else {
        assert.match(r.journal, /PARKED for the owner: T-1\n- reason: commits outside the task signing policy: frontend [0-9a-f]{7}: the message lacks "Generated with Claude Code"/);
      }
      assert.match(r.journal, /\[paths\] T-1 plan: 1 relative path\(s\), agents need absolute ones: \.patternflow-ai-factory\/docs\/20-tasks\/TODO\.md/);
      // the records branch is the provider's
      assert.equal(git('log', '-1', '--format=%an <%ae>|%GF', 'patternflow-records'), `Claude <noreply@anthropic.com>|${k.provider.fingerprint}`);
    } finally {
      rmSync(s.dir, { recursive: true, force: true });
      k.done();
    }
  });

test('a cloud session: the environment already signs as the provider, no provider key needed', { skip: !hasGpg }, () => {
  const k = keyring();
  const dir = mkdtempSync(join(tmpdir(), 'pf-envsign-'));
  try {
    // what a Claude Code cloud session has: git as Claude, SSH signing through a program of its own
    const program = join(dir, 'code-sign');
    writeFileSync(program, `#!/bin/sh\nfor last; do :; done\nprintf -- '-----BEGIN SSH SIGNATURE-----\\nU1NIU0lH\\n-----END SSH SIGNATURE-----\\n' > "$last.sig"\n`, { mode: 0o755 });
    const global = join(dir, 'gitconfig');
    writeFileSync(global, `[user]\n\tname = Claude\n\temail = noreply@anthropic.com\n\tsigningkey = /nonexistent/commit_signing_key.pub\n[gpg]\n\tformat = ssh\n[gpg "ssh"]\n\tprogram = ${program}\n[commit]\n\tgpgsign = true\n`);
    const env = { ...k.env, GIT_CONFIG_GLOBAL: global, GIT_SIGNING_KEY: k.secrets.GIT_SIGNING_KEY, OWNER_GIT_NAME: 'Ana Owner', OWNER_GIT_EMAIL: 'ana@example.com' };
    assert.deepEqual(environmentSigning('noreply@anthropic.com', { env }), { format: 'ssh', signingkey: '/nonexistent/commit_signing_key.pub', program });
    assert.equal(environmentSigning('someone@else.io', { env }), null, 'only when git signs as that email');
    const s = resolveSigning({ cfg: { signing: { enabled: true } }, env });
    assert.deepEqual(s.issues, [], 'no PROVIDER_SIGNING_KEY, no provider gpg key: nothing missing');
    assert.equal(s.provider.key, ENVIRONMENT_KEY);
    assert.match(s.provider.via, /this machine's git \(ssh signing by .*code-sign\)/);
    // a kit commit: Claude as author, the environment signs; the owner's task commit still gpg
    const git = gitIn(dir, env);
    git('init', '-q', '-b', 'develop');
    ops.initProject({ root: dir, name: 'envsign', baseBranch: 'develop' });
    const commit = (kind, msg) => spawnSync(process.execPath, [CLI, 'commit', '--kind', kind, '--project', dir, '--', '--allow-empty', '-m', msg], { encoding: 'utf8', env });
    let r = commit('kit', 'docs: x');
    assert.equal(r.status, 0, r.stderr);
    assert.equal(git('log', '-1', '--format=%an <%ae>'), 'Claude <noreply@anthropic.com>');
    assert.match(git('cat-file', 'commit', 'HEAD'), /^gpgsig -----BEGIN SSH SIGNATURE-----/m, 'signed by the environment');
    assert.deepEqual(checkCommits(dir, 'HEAD', { key: ENVIRONMENT_KEY, env }), [], 'present signature, checked by GitHub');
    r = commit('task', 'feat: x');
    assert.equal(r.status, 0, r.stderr);
    assert.equal(git('log', '-1', '--format=%an|%GF'), `Ana Owner|${k.owner.fingerprint}`, 'the owner key overrides the environment for task commits');
    r = commit('spec', 'docs: spec');
    assert.equal(r.status, 0, r.stderr);
    const tag = `cosign/${git('rev-parse', 'HEAD').slice(0, 12)}`;
    assert.match(git('cat-file', 'tag', tag), /-----BEGIN SSH SIGNATURE-----/, 'the co-signature tag is signed by the environment');
    git('-c', 'commit.gpgsign=false', 'commit', '-q', '--allow-empty', '-m', 'unsigned');
    assert.match(checkCommits(dir, 'HEAD', { key: ENVIRONMENT_KEY, env })[0].problem, /not signed/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    k.done();
  }
});

test('gitEnv: author and key; an unsigned kind turns signing off', () => {
  assert.deepEqual(gitEnv({ name: '', email: '', key: null }), {});
  const e = gitEnv({ name: 'A', email: 'a@x', key: 'ABC' });
  assert.equal(e.GIT_CONFIG_COUNT, '6');
  assert.equal(e.GIT_CONFIG_KEY_4, 'commit.gpgsign');
  assert.equal(e.GIT_CONFIG_VALUE_4, 'true');
  const envKey = gitEnv({ name: 'C', email: 'c@x', key: ENVIRONMENT_KEY });
  assert.deepEqual(Object.keys(envKey).filter((k) => k.startsWith('GIT_CONFIG_KEY')).map((k) => envKey[k]), ['user.name', 'user.email', 'commit.gpgsign', 'tag.gpgsign'], "the environment's key, format and program are left alone");
  const u = gitEnv({ name: 'A', email: 'a@x', key: null });
  assert.equal(u.GIT_AUTHOR_NAME, 'A');
  assert.equal(u.GIT_CONFIG_KEY_2, 'commit.gpgsign');
  assert.equal(u.GIT_CONFIG_VALUE_2, 'false');
});

test('the policy is the project\'s: each kind\'s author, signer and lines', () => {
  // the default, when a project sets nothing
  const d = signingConfig({ signing: { enabled: true } });
  assert.deepEqual(d.kinds.spec, { author: 'owner', sign: 'owner+provider-tag', lines: ['Co-authored-by: {provider}'] });
  assert.deepEqual(kindLines(d, 'spec'), ['Co-authored-by: Claude <noreply@anthropic.com>']);
  // another owner's choices: Co-authored-by on every task, tasks unsigned, a kind left out keeps the default
  const cfg = { signing: { enabled: true, provider: { name: 'Bot', email: 'bot@x.io' }, kinds: { task: { sign: 'none', lines: ['Co-authored-by: {provider}'] }, kit: { author: 'owner', sign: 'owner' } } } };
  const sc = signingConfig(cfg);
  assert.deepEqual(sc.kinds.task, { author: 'owner', sign: 'none', lines: ['Co-authored-by: {provider}'] });
  assert.deepEqual(sc.kinds.kit, { author: 'owner', sign: 'owner', lines: [] });
  assert.deepEqual(kindLines(sc, 'task'), ['Co-authored-by: Bot <bot@x.io>']);
  assert.deepEqual(policyNeeds(sc), { ownerIdentity: true, ownerKey: true, providerKey: true }, 'spec still co-signs by default');
  assert.deepEqual(policyNeeds(signingConfig({ signing: { kinds: { task: { sign: 'none' }, spec: { sign: 'none' }, kit: { author: 'owner', sign: 'none' } } } })), { ownerIdentity: true, ownerKey: false, providerKey: false });
  const sign = { kinds: sc.kinds, owner: { name: 'O', email: 'o@x', key: 'OK' }, provider: { name: 'Bot', email: 'bot@x.io', key: 'PK' } };
  assert.deepEqual(identityFor(sign, 'task'), { name: 'O', email: 'o@x', key: null });
  assert.deepEqual(identityFor(sign, 'kit'), { name: 'O', email: 'o@x', key: 'OK' });
  assert.match(signingIssues({ signing: { kinds: { task: { author: 'bot', sign: 'maybe', lines: [''] }, other: {} } } }).join(';'), /kinds\.other: not a kind[\s\S]*task\.author must be owner or provider[\s\S]*task\.sign must be one of[\s\S]*task\.lines must be/);
  assert.deepEqual(signingIssues({ signing: { enabled: true } }), []);
});

test('a custom policy, applied by patternflow commit and the check', { skip: !hasGpg }, () => {
  const k = keyring();
  const dir = mkdtempSync(join(tmpdir(), 'pf-policy-'));
  try {
    const env = { ...k.env, ...k.secrets };
    const git = gitIn(dir, env);
    git('init', '-q', '-b', 'develop');
    ops.initProject({ root: dir, name: 'policy', baseBranch: 'develop' });
    const cfgPath = join(dir, '.patternflow-ai-factory', 'loop', 'loop.config.json');
    const cfg = JSON.parse(readFileSync(cfgPath, 'utf8'));
    cfg.signing = { enabled: true, kinds: { task: { sign: 'provider', lines: ['Co-authored-by: {provider}'] }, kit: { author: 'owner', sign: 'none' } } };
    writeFileSync(cfgPath, JSON.stringify(cfg, null, 2));
    const commit = (kind, msg) => spawnSync(process.execPath, [CLI, 'commit', '--kind', kind, '--project', dir, '--', '--allow-empty', '-m', msg], { encoding: 'utf8', env });
    let r = commit('kit', 'docs: x');
    assert.equal(r.status, 0, r.stderr);
    assert.equal(git('log', '-1', '--format=%an|%G?'), 'Ana Owner|N', 'kit: the owner, unsigned');
    r = commit('task', 'feat: x');
    assert.equal(r.status, 0, r.stderr);
    assert.equal(git('log', '-1', '--format=%an|%GF'), `Ana Owner|${k.provider.fingerprint}`, 'task: the owner authors, the provider signs');
    assert.match(git('log', '-1', '--format=%B'), /Co-authored-by: Claude <noreply@anthropic\.com>/);
    assert.doesNotMatch(git('log', '-1', '--format=%B'), /Generated with/);
    assert.deepEqual(checkCommits(dir, 'HEAD~1..HEAD', { key: k.provider.fingerprint, lines: ['Co-authored-by: Claude <noreply@anthropic.com>'], env }), []);
    assert.deepEqual(checkCommits(dir, 'HEAD~1', { signed: false, lines: [], env }), [], 'an unsigned kind is only checked for its lines');
    const status = spawnSync(process.execPath, [CLI, 'signing', '--project', dir], { encoding: 'utf8', env });
    assert.match(status.stdout, /task  author owner, signed by provider, lines: Co-authored-by: Claude <noreply@anthropic\.com>/);
    assert.match(status.stdout, /kit   author owner, signed by none/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    k.done();
  }
});
