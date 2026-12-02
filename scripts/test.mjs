#!/usr/bin/env node
// Runs every test file with the Node test runner. No shell globs, so it works the same
// on Linux, macOS and Windows. `--coverage` adds the coverage report (Node 22+).
import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const DIRS = ['engine/lib/test', 'engine/decisions/test', 'test'];
const files = DIRS.flatMap((d) =>
  readdirSync(join(root, d))
    .filter((f) => f.endsWith('.test.mjs'))
    .sort()
    .map((f) => relative(root, join(root, d, f))),
);
const only = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const picked = only.length ? files.filter((f) => only.some((o) => f.includes(o))) : files;
const coverage = process.argv.includes('--coverage');
const args = ['--test', ...(coverage ? ['--experimental-test-coverage', '--test-coverage-exclude=**/test/**'] : []), ...picked];
const r = spawnSync(process.execPath, args, { cwd: root, stdio: 'inherit' });
process.exit(r.status ?? 1);
