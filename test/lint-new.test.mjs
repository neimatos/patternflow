// The lint gate: only the lines a task changed, from the folder given (a repository or an
// area of one, with its own ESLint config), and a clean skip where there is no ESLint.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const here = import.meta.dirname;
const LINT = join(here, '..', 'engine', 'lib', 'lint-new.mjs');
const g = (root, ...a) => execFileSync('git', ['-C', root, ...a], { encoding: 'utf8', stdio: 'pipe' });
const lint = (cwd, arg, env = {}) => spawnSync(process.execPath, [LINT, arg, 'main'], { cwd, encoding: 'utf8', env: { ...process.env, FACTORY_PROJECT_ROOT: '', ...env } });

function repo() {
  const root = mkdtempSync(join(tmpdir(), 'pf-lint-'));
  g(root, 'init', '-q', '-b', 'main');
  g(root, 'config', 'user.email', 't@example.invalid');
  g(root, 'config', 'user.name', 't');
  writeFileSync(join(root, 'README.md'), 'x\n');
  g(root, 'add', '-A');
  g(root, 'commit', '-q', '-m', 'init');
  g(root, 'checkout', '-q', '-b', 'task');
  return root;
}

test('no ESLint config: the gate skips and says so, instead of failing the task', () => {
  const root = repo();
  try {
    writeFileSync(join(root, 'a.js'), 'export const a = 1;\n');
    const r = lint(root, '.');
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /lint-new: SKIP - no ESLint config in \. or above it: 1 changed file\(s\) not linted/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('an area is linted alone, from its folder, with its own config and the extra rules of the project', () => {
  const root = repo();
  try {
    // ESLint from this checkout, for the area
    mkdirSync(join(root, 'backend', 'node_modules'), { recursive: true });
    symlinkSync(join(here, '..', 'node_modules', 'eslint'), join(root, 'backend', 'node_modules', 'eslint'), 'dir');
    mkdirSync(join(root, 'backend', 'node_modules', '.bin'));
    symlinkSync(join(here, '..', 'node_modules', 'eslint', 'bin', 'eslint.js'), join(root, 'backend', 'node_modules', '.bin', 'eslint'));
    writeFileSync(join(root, 'backend', 'eslint.config.mjs'), 'export default [{ files: ["**/*.js"], rules: { "no-unused-vars": "error" } }];\n');
    writeFileSync(join(root, 'backend', 'ok.js'), 'export const used = 1;\n');
    // a problem outside the area is not the area's
    writeFileSync(join(root, 'outside.js'), 'const unused = 1;\n');
    let r = lint(join(root, 'backend'), join(root, 'backend'));
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /PASS - 0 new problems in 1 changed file/);

    writeFileSync(join(root, 'backend', 'bad.js'), 'const unused = 1;\nexport const x = 2;\n');
    r = lint(join(root, 'backend'), join(root, 'backend'));
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.match(r.stdout, /bad\.js:1:7 {2}error .*\(no-unused-vars\)/);

    // extra rules of the area from the factory config
    rmSync(join(root, 'backend', 'bad.js'));
    writeFileSync(join(root, 'backend', 'eq.js'), 'export const same = (a, b) => a == b;\n');
    const kit = join(root, '.patternflow-ai-factory');
    mkdirSync(join(kit, 'loop'), { recursive: true });
    writeFileSync(join(kit, 'loop', 'loop.config.json'), '{}');
    writeFileSync(join(kit, 'factory.config.json'), JSON.stringify({ lint_new: { rules: { backend: ['eqeqeq: error'] } } }));
    r = lint(join(root, 'backend'), join(root, 'backend'), { FACTORY_PROJECT_ROOT: root });
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.match(r.stdout, /eq\.js:1:.*\(eqeqeq\)/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
