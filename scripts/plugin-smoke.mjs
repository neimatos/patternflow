#!/usr/bin/env node
// Plugin smoke test: installs this checkout as a Claude Code plugin with the real `claude`
// CLI, in a throwaway home folder, then checks the installed copy: enabled, its three
// skills, and its CLI scaffolding a throwaway project. Not part of `npm test` (it needs
// Claude Code on PATH); run it before a release. Exit 0 when every step passes.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const home = mkdtempSync(join(tmpdir(), 'pf-plugin-'));
const env = { ...process.env, HOME: home, USERPROFILE: home };
const steps = [];
const step = (name, fn) => {
  try {
    const detail = fn();
    steps.push(`ok   ${name}${detail ? `: ${detail}` : ''}`);
    return true;
  } catch (e) {
    steps.push(`FAIL ${name}: ${String(e.stderr || e.message || e).trim().split('\n').pop()}`);
    return false;
  }
};
const claude = (...args) => execFileSync('claude', args, { env, cwd: home, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 180000 });

let installed = null;
const ok =
  step('claude on PATH', () => claude('--version').trim()) &&
  step('marketplace added from this checkout', () => (claude('plugin', 'marketplace', 'add', root), '')) &&
  step('plugin installed', () => (claude('plugin', 'install', 'patternflow@patternflow'), '')) &&
  step('plugin enabled', () => {
    const list = claude('plugin', 'list');
    if (!/patternflow@patternflow[\s\S]*?enabled/.test(list)) throw new Error('not listed as enabled');
  }) &&
  step('installed copy found', () => {
    const cache = join(home, '.claude', 'plugins', 'cache', 'patternflow', 'patternflow');
    const version = readdirSync(cache)[0];
    installed = join(cache, version);
    return version;
  }) &&
  step('skills: init, run-loop, dashboard', () => {
    for (const s of ['init', 'run-loop', 'dashboard']) if (!existsSync(join(installed, 'skills', s, 'SKILL.md'))) throw new Error(`${s} missing`);
  }) &&
  step('the installed CLI scaffolds a project', () => {
    const project = mkdtempSync(join(tmpdir(), 'pf-plugin-project-'));
    try {
      execFileSync('git', ['init', '-q', project]);
      const r = spawnSync(process.execPath, [join(installed, 'bin', 'patternflow.mjs'), 'init', '--decisions', 'off'], { cwd: project, encoding: 'utf8' });
      if (r.status !== 0) throw new Error(r.stderr || r.stdout);
      if (!existsSync(join(project, '.patternflow-ai-factory', 'loop', 'loop.config.json'))) throw new Error('no loop.config.json');
      return r.stdout.split('\n')[0].replace(project, '<project>');
    } finally {
      rmSync(project, { recursive: true, force: true });
    }
  });
rmSync(home, { recursive: true, force: true });
console.log(steps.join('\n'));
process.exit(ok ? 0 : 1);
