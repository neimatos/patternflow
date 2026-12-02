// The egress proxy of the container example (examples/container/egress): only the
// listed hosts pass, on HTTPS port 443 or plain HTTP; everything else gets 403.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer, request } from 'node:http';
import { allowed, createEgress, parseRules } from '../examples/container/egress/proxy.mjs';

const listen = (server) => new Promise((done) => server.listen(0, '127.0.0.1', () => done(server.address().port)));
const connectStatus = (port, target) =>
  new Promise((done) => {
    const r = request({ host: '127.0.0.1', port, method: 'CONNECT', path: target });
    r.on('connect', (res, socket) => (socket.destroy(), done(res.statusCode)));
    r.on('response', (res) => done(res.statusCode));
    r.on('error', (e) => done(e.code));
    r.end();
  });
const getVia = (port, url) =>
  new Promise((done) => {
    const r = request({ host: '127.0.0.1', port, method: 'GET', path: url, headers: { host: new URL(url).host } }, (res) => {
      let body = '';
      res.on('data', (d) => (body += d));
      res.on('end', () => done({ status: res.statusCode, body }));
    });
    r.on('error', (e) => done({ status: e.code }));
    r.end();
  });

test('allow-list rules: exact hosts, *.domain for subdomains only, comments ignored', () => {
  const rules = parseRules('# git\ngithub.com\n*.npmjs.org   # registry\n\nAPI.Anthropic.com\n');
  assert.deepEqual(rules, ['github.com', '*.npmjs.org', 'api.anthropic.com']);
  assert.ok(allowed(rules, 'github.com'));
  assert.ok(allowed(rules, 'GitHub.com.'));
  assert.ok(allowed(rules, 'api.anthropic.com'));
  assert.ok(allowed(rules, 'registry.npmjs.org'));
  assert.ok(!allowed(rules, 'npmjs.org'), '*.domain does not cover the domain itself');
  assert.ok(!allowed(rules, 'evilnpmjs.org'));
  assert.ok(!allowed(rules, 'github.com.evil.example'));
  assert.ok(!allowed(rules, 'gist.github.com'), 'an exact host does not cover its subdomains');
  assert.ok(!allowed(rules, ''));
});

test('the proxy: 403 for other hosts and ports, plain HTTP passes only to allowed hosts', async () => {
  const site = createServer((req, res) => res.end('hello'));
  const sitePort = await listen(site);
  const seen = [];
  const proxy = createEgress(parseRules('127.0.0.1\nallowed.example'), (verdict, host) => seen.push(`${verdict} ${host}`));
  const port = await listen(proxy);
  try {
    assert.equal(await connectStatus(port, 'example.com:443'), 403);
    assert.equal(await connectStatus(port, 'allowed.example:22'), 403, 'only port 443 for CONNECT');
    assert.equal((await getVia(port, 'http://example.com/')).status, 403);
    const ok = await getVia(port, `http://127.0.0.1:${sitePort}/`);
    assert.equal(ok.status, 200);
    assert.equal(ok.body, 'hello');
    assert.deepEqual(seen.slice(0, 3), ['DENY example.com:443', 'DENY allowed.example:22', 'DENY example.com']);
    assert.equal(seen[3], 'ALLOW 127.0.0.1');
  } finally {
    proxy.close();
    site.close();
  }
});
