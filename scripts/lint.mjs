#!/usr/bin/env node
// Lint without dependencies: every JavaScript module parses, every JSON file parses,
// and every text file is clean (LF line ends, final newline, no trailing spaces, no tabs
// in code). Prints each problem as file:line and exits 1 when there is one.
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { extname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const SKIP = new Set(['node_modules', '.git', 'coverage']);
const TEXT = new Set(['.mjs', '.js', '.cjs', '.json', '.md', '.yml', '.yaml', '.html', '.css', '.sh', '']);
const CODE = new Set(['.mjs', '.js', '.cjs', '.json']);
const problems = [];

function walk(dir) {
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name)) continue;
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) walk(p);
    else check(p);
  }
}

function check(p) {
  const rel = relative(root, p).replace(/\\/g, '/');
  const ext = extname(p);
  if (!TEXT.has(ext) || (ext === '' && !rel.startsWith('bin/'))) return;
  const buf = readFileSync(p);
  if (buf.includes(0)) return; // binary
  const text = buf.toString('utf8');
  if (text.includes('\r\n')) problems.push(`${rel}: CRLF line ends (use LF)`);
  if (text.length && !text.endsWith('\n')) problems.push(`${rel}: no newline at the end`);
  text.split('\n').forEach((line, i) => {
    if (/[ \t]+$/.test(line) && !(ext === '.md' && /\S {2}$/.test(line))) problems.push(`${rel}:${i + 1}: trailing whitespace`);
    if (CODE.has(ext) && line.includes('\t')) problems.push(`${rel}:${i + 1}: tab (use spaces)`);
  });
  if (ext === '.json') {
    try {
      JSON.parse(text);
    } catch (e) {
      problems.push(`${rel}: invalid JSON: ${e.message}`);
    }
  }
  // the dashboard page's inline script must parse too
  if (ext === '.html') {
    for (const m of text.matchAll(/<script>([\s\S]*?)<\/script>/g)) {
      try {
        new Function(m[1]);
      } catch (e) {
        problems.push(`${rel}: inline script does not parse: ${e.message}`);
      }
    }
  }
  if (ext === '.mjs' || ext === '.js' || ext === '.cjs') {
    const r = spawnSync(process.execPath, ['--check', p], { encoding: 'utf8' });
    if (r.status !== 0) problems.push(`${rel}: ${r.stderr.split('\n').find((l) => /Error/.test(l)) || 'does not parse'}`);
  }
}

walk(root);
for (const p of problems) console.log(p);
console.log(problems.length ? `\n${problems.length} problem(s)` : 'lint: ok');
process.exit(problems.length ? 1 : 0);
