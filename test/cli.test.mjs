// The CLI: help texts list every command, an unknown command fails, the packaged
// files are the ones the CLI needs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const cli = (...a) => spawnSync(process.execPath, [join(root, 'bin', 'patternflow.mjs'), ...a], { encoding: 'utf8', cwd: root });

test('help lists every command; an unknown command fails with the help', () => {
  const h = cli('--help');
  assert.equal(h.status, 0);
  for (const c of ['init', 'doctor', 'status', 'sync-agents', 'new-agent', 'validate-registry', 'srpe', 'translate', 'packs', 'run', 'control', 'gate-answer', 'lint-new', 'serve', 'projects'])
    assert.match(h.stdout, new RegExp(`^  ${c}\\b`, 'm'), c);
  const bad = cli('no-such-command');
  assert.notEqual(bad.status, 0);
  const run = spawnSync(process.execPath, [join(root, 'engine', 'run.mjs'), '--help'], { encoding: 'utf8' });
  assert.equal(run.status, 0);
  assert.match(run.stdout, /--lane <mechanical\|pattern\|novel>/);
});

test('the package ships what the CLI, the plugin and the docs point to', () => {
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  for (const f of pkg.files.filter((x) => !x.startsWith('!'))) assert.ok(existsSync(join(root, f)), `${f} is listed in files but missing`);
  // Internal reports, where the repository has them, stay out of the package.
  if (existsSync(join(root, 'docs', 'reports'))) assert.ok(pkg.files.includes('!docs/reports'), 'internal reports stay out of the package');
  for (const f of ['bin', 'engine', 'server', 'template', 'packs', 'skills', '.claude-plugin', 'LICENSE', 'SECURITY.md'])
    assert.ok(pkg.files.includes(f), `${f} is not packaged`);
  assert.deepEqual(Object.keys(pkg.dependencies || {}), [], 'the kit has no required dependency');
  assert.equal(pkg.engines.node, '>=20.12');
});
