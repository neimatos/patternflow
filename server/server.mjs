#!/usr/bin/env node
// Web dashboard and HTTP API of PatternFlow. Zero dependencies.
// One server serves every project in the registry (~/.patternflow/projects.json). For each
// it reads what the driver writes (event stream, per-run ledgers, journals, state, gates),
// the run history kept in the repository's git refs, and the Claude Code session
// transcripts of the project. It acts only through the channels a person uses: control
// files, the gate-answer tool and a detached `patternflow run`. It never edits driver state.
//
// Usage: patternflow serve [--project <dir>] [--port 4321] [--host 127.0.0.1] [--token <t>]
//        [--no-output]   leave command output out of the session views
import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, readFileSync, statSync, openSync, readSync, closeSync, writeFileSync } from 'node:fs';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ENGINE_DIR, findProjectRoot, loadProject } from '../engine/lib/project.mjs';
import * as ops from '../bin/ops.mjs';
import { addProject, homeDir, listProjects, removeProject } from './registry.mjs';
import { fetchHistory } from './history.mjs';
import { docImage } from './docs.mjs';
import { readApi } from './read-api.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const opt = (n, d) => {
  const i = argv.indexOf(n);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : d;
};

// The project of the working directory (or --project) joins the registry on start.
try {
  const here = findProjectRoot();
  if (here) addProject(here);
} catch {
  /* not a project: the registry alone decides what is served */
}
const PORT = Number(opt('--port', process.env.FACTORY_PORT || 4321));
const HOST = opt('--host', process.env.FACTORY_HOST || '127.0.0.1');
const WITH_OUTPUT = !argv.includes('--no-output');

// A project is loaded on every request, so a config change needs no restart.
function projectOf(id) {
  const entry = listProjects().find((p) => p.id === id);
  if (!entry) return null;
  return loadProject({ root: entry.root });
}

// Access token: every /api call needs it. Kept in ~/.patternflow so a restart keeps
// existing links valid.
const tokenFile = join(homeDir(), 'dashboard.token');
const TOKEN = (() => {
  const given = opt('--token', process.env.FACTORY_TOKEN);
  if (given) return given;
  if (existsSync(tokenFile)) return readFileSync(tokenFile, 'utf8').trim();
  const t = randomBytes(18).toString('base64url');
  mkdirSync(dirname(tokenFile), { recursive: true });
  writeFileSync(tokenFile, t, { mode: 0o600 });
  return t;
})();
const authorised = (req, url) => {
  const got = req.headers['x-factory-token'] || url.searchParams.get('t') || '';
  const a = Buffer.from(String(got));
  const b = Buffer.from(TOKEN);
  return a.length === b.length && timingSafeEqual(a, b);
};

// The page has no external resources: everything it loads comes from this server.
const SECURITY_HEADERS = {
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer',
  'content-security-policy': "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
};
const LOOPBACK = ['127.0.0.1', 'localhost', '::1', '[::1]'];
// DNS rebinding: bound to this machine, the server answers only to a local host name.
const hostAllowed = (req) => {
  if (!LOOPBACK.includes(HOST)) return true;
  const name = String(req.headers.host || '').replace(/:\d+$/, '').toLowerCase();
  return LOOPBACK.includes(name);
};
// A request that changes something comes from this page: no Origin, or this server's own.
const sameOrigin = (req) => {
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    return new URL(origin).host === req.headers.host;
  } catch {
    return false;
  }
};

const send = (res, code, body, type = 'application/json; charset=utf-8') => {
  const data = typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body);
  res.writeHead(code, { 'content-type': type, ...SECURITY_HEADERS });
  res.end(data);
};
const fail = (res, code, message) => send(res, code, { error: message });

function readBody(req, limit = 256 * 1024) {
  return new Promise((done, bad) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        bad(new Error('request body too large'));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => {
      try {
        done(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {});
      } catch {
        bad(new Error('request body is not valid JSON'));
      }
    });
    req.on('error', bad);
  });
}

const TASK_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,80}$/;
const BRANCH = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,80}$/;
const LANES = ['mechanical', 'pattern', 'novel'];

// Driver arguments a client may pass, validated one by one (never a free-form string).
function driverArgs(project, body) {
  const out = [];
  if (body.once) out.push('--once');
  if (body.task != null) {
    if (!TASK_ID.test(body.task)) throw new Error('task: invalid id');
    out.push('--task', body.task);
  }
  if (body.lane != null) {
    if (!LANES.includes(body.lane)) throw new Error('lane: expected mechanical, pattern or novel');
    out.push('--lane', body.lane);
  }
  if (body.laneGate != null) {
    if (!['open', 'closed'].includes(body.laneGate)) throw new Error('laneGate: expected open or closed');
    out.push('--lane-gate', body.laneGate);
  }
  if (body.targetBase != null) {
    if (!BRANCH.test(body.targetBase)) throw new Error('targetBase: invalid branch name');
    out.push('--target-base-branch', body.targetBase);
  }
  if (body.approve != null) {
    if (!project.milestones.includes(body.approve)) throw new Error('approve: unknown milestone');
    out.push('--approve', body.approve);
  }
  // The dashboard answers lane gates itself, so the driver exits at a gate instead of
  // blocking on a console prompt nobody sees.
  out.push('--lane-gate-exit');
  return out;
}

function gateAnswer(project, task, body) {
  const args = [join(ENGINE_DIR, 'gate-answer.mjs'), task];
  if (body.confirmed) args.push('confirmed');
  else {
    if (!LANES.includes(body.lane)) throw new Error('lane: expected mechanical, pattern or novel');
    const reasoning = String(body.reasoning || '').trim();
    if (!reasoning) throw new Error('reasoning is required when the lane is chosen explicitly');
    args.push(body.lane, '--reasoning', reasoning.slice(0, 4000));
  }
  return new Promise((done) =>
    execFile(process.execPath, args, { cwd: project.root, env: { ...process.env, FACTORY_PROJECT_ROOT: project.root } }, (err, stdout, stderr) =>
      done({ ok: !err, output: `${stdout}${stderr}`.trim() })
    )
  );
}

// Server-sent events: the live stream file is polled and every new complete line is sent.
function stream(project, req, res) {
  const P = ops.paths(project);
  res.writeHead(200, { 'content-type': 'text/event-stream', ...SECURITY_HEADERS, connection: 'keep-alive' });
  let offset = 0;
  let inode = null;
  let rest = '';
  const tick = () => {
    let st;
    try {
      st = statSync(P.current);
    } catch {
      return;
    }
    // A new run truncates the file: start over.
    if (st.ino !== inode || st.size < offset) {
      inode = st.ino;
      offset = 0;
      rest = '';
      res.write('event: reset\ndata: {}\n\n');
    }
    if (st.size === offset) return;
    const fd = openSync(P.current, 'r');
    const buf = Buffer.alloc(st.size - offset);
    readSync(fd, buf, 0, buf.length, offset);
    closeSync(fd);
    offset = st.size;
    const lines = (rest + buf.toString('utf8')).split('\n');
    rest = lines.pop() || '';
    for (const l of lines) if (l.trim()) res.write(`data: ${l}\n\n`);
  };
  tick();
  const poll = setInterval(tick, 1000);
  const beat = setInterval(() => res.write(': keep-alive\n\n'), 20000);
  req.on('close', () => {
    clearInterval(poll);
    clearInterval(beat);
  });
}

async function api(req, res, url) {
  const path = url.pathname.replace(/\/+$/, '');
  const m = req.method;

  // Everything the page reads (read-api.mjs); what is left below streams or changes something.
  if (m === 'GET') {
    const r = readApi(url.pathname + url.search, { entries: listProjects, output: WITH_OUTPUT });
    if (r) return send(res, r.code, r.body, r.type);
  }
  if (m === 'POST' && path === '/api/projects') {
    try {
      return send(res, 201, addProject(String((await readBody(req)).root || '')));
    } catch (e) {
      return fail(res, 400, String(e.message || e));
    }
  }
  const one = /^\/api\/projects\/([a-z0-9-]+)$/.exec(path);
  if (m === 'DELETE' && one) return removeProject(one[1]) ? send(res, 200, { removed: one[1] }) : fail(res, 404, 'project not found');

  const scoped = /^\/api\/p\/([a-z0-9-]+)(\/.*)?$/.exec(path);
  if (!scoped) return fail(res, 404, 'not found');
  let project;
  try {
    project = projectOf(scoped[1]);
  } catch (e) {
    return fail(res, 409, String(e.message || e));
  }
  if (!project) return fail(res, 404, 'project not found');
  const sub = scoped[2] || '';

  if (m === 'GET' && sub === '/events/stream') return stream(project, req, res);

  if (m === 'POST' && sub === '/fetch') return send(res, 200, fetchHistory(project));
  if (m === 'POST' && sub === '/control') {
    const body = await readBody(req);
    // Only the documented commands and fields: the rest of the protocol (set_cap) is for the owner's shell.
    const cmd = body.cmd;
    if (!['pause', 'resume', 'kill', 'skip', 'retry', 'approve', 'start_task'].includes(cmd)) return fail(res, 400, 'cmd: not a command this API accepts');
    const args = {};
    for (const k of ['task', 'milestone']) {
      if (body[k] == null) continue;
      if (!TASK_ID.test(String(body[k]))) return fail(res, 400, `${k}: invalid value`);
      args[k] = String(body[k]);
    }
    try {
      ops.writeControl(project, cmd, args);
      return send(res, 202, { sent: cmd, driver: ops.runningDriver(project) });
    } catch (e) {
      return fail(res, 400, String(e.message || e));
    }
  }
  if (m === 'POST' && sub === '/run') {
    try {
      const started = ops.startDriver(project, driverArgs(project, await readBody(req)));
      return send(res, 202, started);
    } catch (e) {
      return fail(res, 409, String(e.message || e));
    }
  }
  const gate = /^\/gates\/([^/]+)\/answer$/.exec(sub);
  if (m === 'POST' && gate) {
    const task = decodeURIComponent(gate[1]);
    if (!TASK_ID.test(task)) return fail(res, 400, 'invalid task id');
    try {
      const r = await gateAnswer(project, task, await readBody(req));
      return send(res, r.ok ? 200 : 400, r);
    } catch (e) {
      return fail(res, 400, String(e.message || e));
    }
  }
  return fail(res, 404, 'not found');
}

// The brand files next to the page, by a fixed list: nothing else in public/ is served.
const ASSETS = {
  '/favicon.ico': 'image/x-icon',
  '/favicon.svg': 'image/svg+xml',
  '/apple-touch-icon.png': 'image/png',
  '/logo-dark.svg': 'image/svg+xml',
  '/logo-light.svg': 'image/svg+xml',
};

const server = createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  try {
    if (!hostAllowed(req)) return fail(res, 421, 'unknown host: open the dashboard at localhost or 127.0.0.1');
    if (url.pathname.startsWith('/api/')) {
      if (!authorised(req, url)) return fail(res, 401, 'missing or wrong token');
      if (req.method !== 'GET' && !sameOrigin(req)) return fail(res, 403, 'cross-origin request refused');
      // Requests that change something must come from this page, not from another site.
      if (req.method !== 'GET' && !req.headers['x-factory-token']) return fail(res, 403, 'send the token in the x-factory-token header');
      return await api(req, res, url);
    }
    if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html'))
      return send(res, 200, readFileSync(join(here, 'public', 'index.html')), 'text/html; charset=utf-8');
    const img = req.method === 'GET' && /^\/docs-img\/([^/]+)$/.exec(url.pathname);
    if (img) {
      const f = docImage(img[1]);
      return f ? send(res, 200, f.body, f.type) : fail(res, 404, 'not found');
    }
    if (req.method === 'GET' && Object.hasOwn(ASSETS, url.pathname))
      return send(res, 200, readFileSync(join(here, 'public', url.pathname.slice(1))), ASSETS[url.pathname]);
    return fail(res, 404, 'not found');
  } catch (e) {
    return fail(res, 500, String(e.message || e));
  }
});

server.listen(PORT, HOST, () => {
  const shown = HOST === '0.0.0.0' || HOST === '::' ? 'localhost' : HOST;
  console.log(`PatternFlow dashboard: ${listProjects().length} project(s)`);
  console.log(`  http://${shown}:${server.address().port}/?t=${TOKEN}`);
  if (HOST !== '127.0.0.1' && HOST !== 'localhost') console.log('  listening beyond this machine: anyone with the link can control the loop');
});
