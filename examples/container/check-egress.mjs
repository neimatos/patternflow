// Checks the network of the run container, from inside it:
//   node /usr/local/bin/check-egress.mjs
// The proxy lets allowed hosts through and refuses others with 403, and nothing
// leaves without the proxy. Uses only Node, so it runs in any image of this example.
import { connect } from 'node:net';
import { request } from 'node:http';

const proxy = new URL(process.env.HTTPS_PROXY || process.env.https_proxy || 'http://egress:8888');
let failed = 0;
const say = (ok, what) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${what}`);
  if (!ok) failed = 1;
};
// The status the proxy answers to CONNECT host:443.
const viaProxy = (host) =>
  new Promise((done) => {
    const r = request({
      host: proxy.hostname,
      port: proxy.port,
      method: 'CONNECT',
      path: `${host}:443`,
      timeout: 20000,
    });
    r.on('connect', (res, socket) => (socket.destroy(), done(res.statusCode)));
    r.on('response', (res) => done(res.statusCode));
    r.on('timeout', () => (r.destroy(), done('timeout')));
    r.on('error', (e) => done(e.code || e.message));
    r.end();
  });
// A direct connection, without the proxy: it must not get out.
const direct = (host) =>
  new Promise((done) => {
    const s = connect({ host, port: 443, timeout: 8000 });
    s.on('connect', () => (s.destroy(), done(true)));
    s.on('timeout', () => (s.destroy(), done(false)));
    s.on('error', () => done(false));
  });

for (const host of (process.env.CHECK_ALLOWED || 'registry.npmjs.org,github.com').split(',')) {
  const code = await viaProxy(host);
  say(code !== 403, `allowed host passes the filter: ${host} (proxy answered ${code})`);
}
for (const host of (process.env.CHECK_DENIED || 'example.com,pypi.org').split(',')) {
  const code = await viaProxy(host);
  say(code === 403, `other host refused: ${host} (proxy answered ${code})`);
}
for (const host of ['registry.npmjs.org', '1.1.1.1'])
  say(!(await direct(host)), `no route out without the proxy: ${host}`);
process.exit(failed);
