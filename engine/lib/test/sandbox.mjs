// Sandbox for the tests that run the real driver (run.mjs): a copy of the loop inside
// a clone of the primary repo, two real git origins (primary and secondary), a fake `claude` on
// PATH and a call log. Helper, not a test.
import { execFileSync, spawnSync } from 'node:child_process';
import {
  chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
export const ENGINE = resolve(here, '..', '..'); // engine/
export const LOOP = ENGINE;
export const TEMPLATE = resolve(ENGINE, '..', 'template');
export const TODO = '.patternflow-ai-factory/docs/20-tasks/TODO.md';
export const DONE = '.patternflow-ai-factory/docs/20-tasks/DONE.md';
// Kept for the tests that skip when a dependency is missing: the engine has none.
export const MODULES = ENGINE;
// The tests keep the vocabulary of the project the kit came from: repo ids
// frontend/backend, base branch develop and its milestone names.
export const MILESTONES = [
  'tenant-panel', 'marketplace', 'saas-admin', 'security-boundaries',
  'tenant-launch-review', 'sms-providers', 'platform-wallet', 'platform-general',
];
process.env.FACTORY_BASE_BRANCH = 'develop';

export const ENV = {
  ...process.env,
  GIT_AUTHOR_NAME: 't',
  GIT_AUTHOR_EMAIL: 't@t',
  GIT_COMMITTER_NAME: 't',
  GIT_COMMITTER_EMAIL: 't@t',
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_SYSTEM: '/dev/null',
};
export const g = (cwd, ...args) =>
  execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', env: ENV, stdio: ['ignore', 'pipe', 'pipe'] }).trimEnd();

function makeRepo(dir, name, { withTarget, todo }) {
  const origin = join(dir, `${name}-origin.git`);
  const seed = join(dir, `${name}-seed`);
  const work = join(dir, name);
  execFileSync('git', ['init', '-q', '--bare', '-b', 'develop', origin], { env: ENV });
  execFileSync('git', ['init', '-q', '-b', 'develop', seed], { env: ENV });
  mkdirSync(join(seed, dirname(TODO)), { recursive: true });
  writeFileSync(join(seed, TODO), todo ?? '# TODO\n- A\n');
  writeFileSync(join(seed, DONE), '# DONE\n');
  writeFileSync(join(seed, 'code.txt'), 'v1\n');
  g(seed, 'add', '-A');
  g(seed, 'commit', '-q', '-m', 'init');
  g(seed, 'remote', 'add', 'origin', origin);
  g(seed, 'push', '-q', 'origin', 'develop');
  if (withTarget) {
    g(seed, 'branch', 'develop-seller');
    g(seed, 'push', '-q', 'origin', 'develop-seller');
  }
  execFileSync('git', ['clone', '-q', '--single-branch', '-b', 'develop', origin, work], { env: ENV });
  return { origin, seed, work };
}

/**
 * @param {{ withTarget?: boolean, claude?: string, todo?: string }} opts - claude: (node) body of the
 *   fake `claude` (without it the fake only records the call and fails); todo: TODO.md of both repos.
 */
export function makeSandbox({ withTarget = true, claude, todo } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'loop-sandbox-'));
  const fe = makeRepo(dir, 'fe', { withTarget, todo });
  const be = makeRepo(dir, 'be', { withTarget, todo });
  // project config of the sandbox: template defaults, two repos, base branch develop
  const kit = join(fe.work, '.patternflow-ai-factory');
  mkdirSync(join(kit, 'loop'), { recursive: true });
  const cfg = JSON.parse(readFileSync(join(TEMPLATE, 'loop.config.json'), 'utf8'));
  Object.assign(cfg, {
    project: 'sandbox',
    repos: { primary: { name: 'frontend' }, secondary: { name: 'backend', root: be.work } },
    git: { baseBranch: 'develop' },
    milestones: MILESTONES,
  });
  writeFileSync(join(kit, 'loop', 'loop.config.json'), JSON.stringify(cfg, null, 2));
  cpSync(join(TEMPLATE, 'factory.config.json'), join(kit, 'factory.config.json'));
  // fake `claude`: always records the call; the test body decides the rest
  const bin = join(dir, 'bin');
  mkdirSync(bin);
  const marker = join(dir, 'claude-called');
  writeFileSync(
    join(bin, 'claude'),
    `#!/usr/bin/env node\nrequire('node:fs').appendFileSync(${JSON.stringify(marker)}, 'call\\n');\n${claude ?? 'process.exit(1);'}\n`
  );
  chmodSync(join(bin, 'claude'), 0o755);
  return { dir, fe, be, bin, marker };
}

export function claudeCalls(s) {
  return existsSync(s.marker) ? readFileSync(s.marker, 'utf8').split('\n').filter(Boolean).length : 0;
}

export function runDriver(s, args, extraEnv = {}) {
  const r = spawnSync('node', [join(ENGINE, 'run.mjs'), ...args], {
    cwd: s.fe.work,
    encoding: 'utf8',
    env: {
      ...ENV,
      PATH: `${s.bin}:${process.env.PATH}`,
      FACTORY_PROJECT_ROOT: s.fe.work,
      FACTORY_SECONDARY_ROOT: s.be.work,
      // read by the fake `claude` bodies of the tests
      FACTORY_FRONTEND_ROOT: s.fe.work,
      FACTORY_BACKEND_ROOT: s.be.work,
      ...extraEnv,
    },
    timeout: 90000,
  });
  const jdir = join(s.fe.work, '.patternflow-ai-factory', 'loop', 'journal');
  const journal = existsSync(jdir)
    ? readdirSync(jdir).filter((f) => f.endsWith('.md')).map((f) => readFileSync(join(jdir, f), 'utf8')).join('\n')
    : '';
  return { code: r.status, out: `${r.stdout}${r.stderr}`, journal };
}

export const journalFiles = (s) => {
  const jdir = join(s.fe.work, '.patternflow-ai-factory', 'loop', 'journal');
  return existsSync(jdir) ? readdirSync(jdir).join(',') : '';
};
