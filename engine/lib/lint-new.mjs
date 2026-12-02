#!/usr/bin/env node
// Lint gate of the L3 loop (.patternflow-ai-factory/loop): judges only what the task introduced.
// Usage: node .patternflow-ai-factory/loop/lib/lint-new.mjs <repoRoot> [baseRef]
// Base = git merge-base HEAD <baseRef|FACTORY_TARGET_BASE|base branch>. Files changed since the base
// (commits, staged, unstaged and untracked; existing .ts/.tsx/.js) go through ONE
// eslint process with -f json. Only problems on added/modified lines are kept
// according to `git diff -U0 <base>` (a new file counts whole). Old problems on
// untouched lines show up only as a count. Exits 1 on any new problem,
// 2 when eslint itself or git fail.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import { dirname, resolve, join, relative } from 'node:path';
import { baseBranch, loadProject } from './project.mjs';

// ESLint configuration files, flat and legacy: without one, there is nothing to lint with.
const ESLINT_CONFIGS = ['eslint.config.js', 'eslint.config.mjs', 'eslint.config.cjs', 'eslint.config.ts', 'eslint.config.mts', 'eslint.config.cts', '.eslintrc', '.eslintrc.js', '.eslintrc.cjs', '.eslintrc.json', '.eslintrc.yml', '.eslintrc.yaml'];
function hasEslintConfig(from, top) {
  for (let dir = from; ; dir = dirname(dir)) {
    if (ESLINT_CONFIGS.some((f) => existsSync(join(dir, f)))) return true;
    if (dir === top || dirname(dir) === dir) return false;
  }
}
// Extra rules for one area or repo, from the factory config: `lint_new.rules.<area>`.
function extraRules(areaName) {
  try {
    const rules = loadProject().factory?.lint_new?.rules?.[areaName];
    return Array.isArray(rules) ? rules.filter((r) => typeof r === 'string') : [];
  } catch {
    return [];
  }
}

const EXT = /\.(ts|tsx|js)$/;

function git(root, args) {
  return execFileSync('git', ['-C', root, ...args], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function fail(msg) {
  console.log(`lint-new: ERROR - ${msg}`);
  process.exit(2);
}

const lines = (s) => s.split(/\r?\n/).filter(Boolean);

// Lines added/modified per file, from the hunk headers
// `@@ -a,b +c,d @@` of the zero-context diff (d absent = 1; d = 0 is a pure deletion).
function addedLines(root, base, files) {
  const map = new Map();
  if (!files.length) return map;
  const diff = git(root, ['diff', '-U0', '--no-color', '--no-ext-diff', base, '--', ...files]);
  let current = null;
  for (const l of diff.split(/\r?\n/)) {
    const f = /^\+\+\+ (?:b\/)?(.+)$/.exec(l);
    if (f) {
      current = f[1] === '/dev/null' ? null : f[1];
      if (current && !map.has(current)) map.set(current, new Set());
      continue;
    }
    const h = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(l);
    if (h && current) {
      const start = Number(h[1]);
      const count = h[2] === undefined ? 1 : Number(h[2]);
      for (let i = 0; i < count; i++) map.get(current).add(start + i);
    }
  }
  return map;
}

function main() {
  const [rootArg, baseArg] = process.argv.slice(2);
  if (!rootArg) fail('usage: patternflow lint-new <repoRoot> [baseRef]');
  let root;
  // The argument may be a folder inside the repository (an area such as frontend/): only
  // its files are linted, from it, so its own ESLint config applies.
  const area = resolve(rootArg);
  try {
    root = git(area, ['rev-parse', '--show-toplevel']).trim();
  } catch {
    fail(`${rootArg} is not a git repository`);
  }
  // Real paths on both sides: git answers with the real one (/private/var on macOS for /var).
  const prefix = relative(realpathSync(root), realpathSync(area)).replace(/\\/g, '/');
  const inArea = (f) => !prefix || f.startsWith(`${prefix}/`);
  const toArea = (f) => (prefix ? f.slice(prefix.length + 1) : f);
  const ref = baseArg || process.env.FACTORY_TARGET_BASE || baseBranch();
  let base;
  try {
    base = git(root, ['merge-base', 'HEAD', ref]).trim();
  } catch {
    fail(`no merge-base between HEAD and ${ref} in ${root}`);
  }

  // New files (A in the diff or untracked) count whole.
  const status = lines(git(root, ['diff', '--name-status', '--no-renames', base]));
  const changed = new Map();
  for (const row of status) {
    const [st, file] = row.split('\t');
    if (st.startsWith('D')) continue;
    changed.set(file, st.startsWith('A'));
  }
  for (const file of lines(git(root, ['ls-files', '--others', '--exclude-standard'])))
    changed.set(file, true);
  const files = [...changed.keys()].filter(
    (f) => EXT.test(f) && inArea(f) && existsSync(join(root, f))
  );
  if (!files.length) {
    console.log(`lint-new: PASS - no changed .ts/.tsx/.js files since ${base.slice(0, 7)}`);
    return;
  }

  const touched = addedLines(
    root,
    base,
    files.filter((f) => !changed.get(f))
  );
  if (!hasEslintConfig(area, root)) {
    console.log(`lint-new: SKIP - no ESLint config in ${prefix || '.'} or above it: ${files.length} changed file(s) not linted (add an ESLint config to turn the lint gate on)`);
    return;
  }
  // A single eslint process for all files (the secondary repo's typed lint is slow).
  const ruleArgs = extraRules(prefix ? prefix.split('/').pop() : 'default').flatMap((rule) => ['--rule', rule]);
  const r = spawnSync('npx', ['--no-install', 'eslint', '-f', 'json', ...ruleArgs, ...files.map(toArea)], {
    cwd: area,
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
    shell: process.platform === 'win32',
    windowsHide: true,
  });
  let report;
  try {
    report = JSON.parse(r.stdout || '');
  } catch {
    fail(`eslint produced no JSON (exit ${r.status}): ${String(r.stderr || r.stdout).trim().slice(-600)}`);
  }

  const fresh = [];
  let preexisting = 0;
  for (const res of report) {
    const rel = res.filePath
      .replace(/\\/g, '/')
      .slice(root.replace(/\\/g, '/').length + 1);
    const isNew = changed.get(rel) === true;
    const added = touched.get(rel) || new Set();
    for (const m of res.messages) {
      if (/^File ignored\b/.test(m.message || '')) continue;
      if (isNew || m.fatal || added.has(m.line)) fresh.push({ rel, ...m });
      else preexisting += 1;
    }
  }

  for (const m of fresh)
    console.log(
      `${m.rel}:${m.line ?? 0}:${m.column ?? 0}  ${m.severity === 2 ? 'error' : 'warning'}  ${String(m.message).replace(/\s+/g, ' ')}  (${m.ruleId || 'fatal'})`
    );
  const errs = fresh.filter((m) => m.severity === 2).length;
  console.log(
    `pre-existing on untouched lines: ${preexisting} (not counted)`
  );
  if (fresh.length) {
    console.log(
      `lint-new: FAIL - ${fresh.length} new problem(s) (${errs} error-level, ${fresh.length - errs} warning-level) in ${files.length} changed file(s) since ${base.slice(0, 7)}`
    );
    process.exit(1);
  }
  console.log(
    `lint-new: PASS - 0 new problems in ${files.length} changed file(s) since ${base.slice(0, 7)}`
  );
}

main();
