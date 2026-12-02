// Egress proxy for the run container: the only way out of its private network.
// HTTPS (CONNECT) and plain HTTP go through only to the hosts in allowed-hosts.txt;
// everything else gets 403. No dependencies: plain Node.
import { createServer, request } from 'node:http';
import { connect } from 'node:net';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/** The rules of an allow-list text: one host per line, `*.domain` for subdomains, # comments. */
export const parseRules = (text) =>
  String(text)
    .split('\n')
    .map((l) => l.replace(/#.*/, '').trim().toLowerCase())
    .filter(Boolean);

/** Is the host allowed by the rules? Exact names; `*.example.com` covers its subdomains only. */
export function allowed(rules, host) {
  const h = String(host || '')
    .toLowerCase()
    .replace(/\.$/, '');
  return rules.some((r) => (r.startsWith('*.') ? h.endsWith(r.slice(1)) && h.length > r.length - 1 : h === r));
}

/** The proxy server for a set of rules (not listening yet). */
export function createEgress(
  rules,
  log = (verdict, host) => console.log(`${new Date().toISOString()} ${verdict} ${host}`),
) {
  const server = createServer((req, res) => {
    let target;
    try {
      target = new URL(req.url);
    } catch {
      res.writeHead(400).end('absolute URL expected\n');
      return;
    }
    if (target.protocol !== 'http:' || !allowed(rules, target.hostname)) {
      log('DENY', target.hostname);
      res.writeHead(403, { 'content-type': 'text/plain' }).end(`egress: ${target.hostname} is not allowed\n`);
      return;
    }
    log('ALLOW', target.hostname);
    const up = request(target, { method: req.method, headers: req.headers }, (r) => {
      res.writeHead(r.statusCode || 502, r.headers);
      r.pipe(res);
    });
    up.on('error', (e) => res.writeHead(502).end(`egress: ${e.message}\n`));
    req.pipe(up);
  });

  server.on('connect', (req, client, head) => {
    const [host, port = '443'] = String(req.url).split(':');
    if (port !== '443' || !allowed(rules, host)) {
      log('DENY', `${host}:${port}`);
      client.end('HTTP/1.1 403 Forbidden\r\n\r\n');
      return;
    }
    log('ALLOW', `${host}:${port}`);
    const up = connect(Number(port), host, () => {
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (head?.length) up.write(head);
      up.pipe(client);
      client.pipe(up);
    });
    up.on('error', () => client.end('HTTP/1.1 502 Bad Gateway\r\n\r\n'));
    client.on('error', () => up.destroy());
  });

  return server;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const port = Number(process.env.PORT || 8888);
  const rules = parseRules(
    readFileSync(process.env.ALLOWED_HOSTS_FILE || new URL('./allowed-hosts.txt', import.meta.url), 'utf8'),
  );
  createEgress(rules).listen(port, '0.0.0.0', () =>
    console.log(`egress proxy on :${port}, ${rules.length} allowed host rule(s)`),
  );
}
