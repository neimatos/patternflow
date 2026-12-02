// The dashboard over HTTP: token, host check (DNS rebinding), same-origin writes,
// security headers, input validation. Starts the real server on a free port.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { initProject } from '../bin/ops.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const TOKEN = 'test-token-123';

function call(port, { method = 'GET', path = '/', headers = {}, body } = {}) {
  return new Promise((done, fail) => {
    const req = request({ host: '127.0.0.1', port, method, path, headers: { host: `127.0.0.1:${port}`, ...headers } }, (res) => {
      let data = '';
      res.on('data', (d) => (data += d));
      res.on('end', () => done({ status: res.statusCode, headers: res.headers, body: data }));
    });
    req.on('error', fail);
    if (body !== undefined) req.write(typeof body === 'string' ? body : JSON.stringify(body));
    req.end();
  });
}

async function start() {
  const home = mkdtempSync(join(tmpdir(), 'pf-http-'));
  const child = spawn(process.execPath, [join(here, '..', 'server', 'server.mjs'), '--port', '0', '--token', TOKEN], {
    env: { ...process.env, PATTERNFLOW_HOME: home, FACTORY_PORT: '0' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const port = await new Promise((done, fail) => {
    let out = '';
    child.stdout.on('data', (d) => {
      out += d;
      const m = /http:\/\/[^:]+:(\d+)\//.exec(out);
      if (m) done(Number(m[1]));
    });
    child.on('exit', (code) => fail(new Error(`server exited ${code}: ${out}`)));
    setTimeout(() => fail(new Error(`no port in: ${out}`)), 10000);
  });
  return { port, stop: () => (child.kill(), rmSync(home, { recursive: true, force: true })) };
}

test('dashboard: token, host, origin, headers and input checks', async () => {
  const s = await start();
  try {
    const page = await call(s.port);
    assert.equal(page.status, 200);
    assert.match(page.headers['content-security-policy'], /default-src 'self'/);
    assert.equal(page.headers['x-frame-options'], 'DENY');
    assert.equal(page.headers['referrer-policy'], 'no-referrer');
    // links the user clicks are fine; nothing is loaded from outside
    assert.doesNotMatch(page.body, /\ssrc\s*=\s*["']https?:|<link[^>]+href\s*=\s*["']https?:|url\(\s*["']?https?:|@import/i, 'the page loads nothing from outside');
    assert.match(page.body, /<a class="repo" href="https:\/\/github\.com\/neimatos\/patternflow" target="_blank" rel="noopener noreferrer"/);
    // the brand files: favicon and logos, by a fixed list; nothing else in public/
    for (const [path, type] of [['/favicon.ico', 'image/x-icon'], ['/favicon.svg', 'image/svg+xml'], ['/apple-touch-icon.png', 'image/png'], ['/logo-dark.svg', 'image/svg+xml'], ['/logo-light.svg', 'image/svg+xml']]) {
      const r = await call(s.port, { path });
      assert.equal(r.status, 200, path);
      assert.equal(r.headers['content-type'], type, path);
      assert.match(page.body, new RegExp(`(href|src)="${path}"`), `${path} is used by the page`);
    }
    assert.equal((await call(s.port, { path: '/server.mjs' })).status, 404);
    assert.equal((await call(s.port, { path: '/../package.json' })).status, 404);

    assert.equal((await call(s.port, { path: '/api/projects' })).status, 401);
    assert.equal((await call(s.port, { path: '/api/projects', headers: { 'x-factory-token': 'wrong-token-12' } })).status, 401);
    const ok = await call(s.port, { path: '/api/projects', headers: { 'x-factory-token': TOKEN } });
    assert.equal(ok.status, 200);
    assert.deepEqual(JSON.parse(ok.body).projects, []);
    // DNS rebinding: a foreign host name is refused before anything else
    assert.equal((await call(s.port, { path: '/api/projects', headers: { host: 'evil.example:80', 'x-factory-token': TOKEN } })).status, 421);
    // writes: token in the header, and no other origin
    const add = { method: 'POST', path: '/api/projects', body: { root: tmpdir() } };
    assert.equal((await call(s.port, { ...add, path: `/api/projects?t=${TOKEN}` })).status, 403);
    assert.equal((await call(s.port, { ...add, headers: { 'x-factory-token': TOKEN, origin: 'https://evil.example' } })).status, 403);
    const refused = await call(s.port, { ...add, headers: { 'x-factory-token': TOKEN, 'content-type': 'application/json' } });
    assert.equal(refused.status, 400);
    assert.match(JSON.parse(refused.body).error, /no \.patternflow-ai-factory folder/);
    assert.equal((await call(s.port, { path: '/api/p/nope/status', headers: { 'x-factory-token': TOKEN } })).status, 404);
    assert.equal((await call(s.port, { path: '/api/p/../../etc', headers: { 'x-factory-token': TOKEN } })).status, 404);
  } finally {
    s.stop();
  }
});

test('dashboard: the kit documents, by topic, with each page help, in English and Portuguese', async () => {
  const s = await start();
  try {
    const auth = { 'x-factory-token': TOKEN };
    assert.equal((await call(s.port, { path: '/api/docs' })).status, 401, 'the catalogue needs the token');
    const cat = JSON.parse((await call(s.port, { path: '/api/docs', headers: auth })).body);
    const ids = cat.topics.flatMap((t) => t.docs.map((d) => d.id));
    assert.ok(cat.topics.length >= 5 && ids.includes('overview') && ids.includes('lanes'));
    for (const [page, list] of Object.entries(cat.help)) for (const id of list) assert.ok(ids.includes(id), `${page} help: ${id} is in the catalogue`);
    const en = JSON.parse((await call(s.port, { path: '/api/docs/architecture', headers: auth })).body);
    assert.equal(en.lang, 'en');
    assert.equal(en.path, 'docs/architecture.md');
    assert.match(en.markdown, /^# /);
    assert.equal(en.url, 'https://github.com/neimatos/patternflow/blob/main/docs/architecture.md');
    const pt = JSON.parse((await call(s.port, { path: '/api/docs/architecture?lang=pt-BR', headers: auth })).body);
    assert.equal(pt.path, 'docs/pt-BR/architecture.md');
    const onlyEn = JSON.parse((await call(s.port, { path: '/api/docs/lanes?lang=pt-BR', headers: auth })).body);
    assert.equal(onlyEn.lang, 'en', 'English when there is no Portuguese version');
    assert.equal((await call(s.port, { path: '/api/docs/nope', headers: auth })).status, 404);
    assert.equal((await call(s.port, { path: '/api/docs/..%2Fpackage', headers: auth })).status, 404);
    // images the documents show: docs/images only, by a strict name
    const img = await call(s.port, { path: '/docs-img/patternflow-logo-dark.svg' });
    assert.equal(img.status, 200);
    assert.equal(img.headers['content-type'], 'image/svg+xml');
    for (const bad of ['/docs-img/..%2F..%2Fpackage.json', '/docs-img/nope.png', '/docs-img/x.js']) assert.equal((await call(s.port, { path: bad })).status, 404, bad);
    // the page: Docs tab, the ? per page and the language switch beside the theme
    const page = (await call(s.port)).body;
    assert.match(page, /\['docs', 'Docs'\]/);
    assert.match(page, /<button id="lang"[^>]*><\/button>\s*<button id="theme"/);
    assert.match(page, /class: 'help'/);
  } finally {
    s.stop();
  }
});

test('dashboard: the control endpoint takes only its documented commands and fields', async () => {
  const s = await start();
  const root = mkdtempSync(join(tmpdir(), 'pf-ctl-'));
  try {
    execFileSync('git', ['init', '-q', root]);
    initProject({ root });
    const auth = { 'x-factory-token': TOKEN, 'content-type': 'application/json' };
    const added = await call(s.port, { method: 'POST', path: '/api/projects', headers: auth, body: { root } });
    assert.equal(added.status, 201);
    const id = JSON.parse(added.body).id;
    const control = (body) => call(s.port, { method: 'POST', path: `/api/p/${id}/control`, headers: auth, body });
    assert.equal((await control({ cmd: 'set_cap', scope: 'run', key: 'runBudgetUsd', value: 9999 })).status, 400);
    assert.equal((await control({ cmd: 'rm -rf' })).status, 400);
    assert.equal((await control({ cmd: 'pause', key: 'runBudgetUsd', value: 1, reason: 'x' })).status, 202);
    const dir = join(root, '.patternflow-ai-factory', 'state', 'control');
    const files = readdirSync(dir);
    assert.equal(files.length, 1);
    assert.deepEqual(JSON.parse(readFileSync(join(dir, files[0]), 'utf8')), { cmd: 'pause' });
  } finally {
    s.stop();
    rmSync(root, { recursive: true, force: true });
  }
});
