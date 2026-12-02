// Run history of a project. A run's ledger (<runId>.ndjson) and journal (<runId>.md) are
// tracked files, so history exists in two places: the working tree, and the git refs of
// the repository (local branches and remote-tracking branches). Reading the refs is what
// shows runs made elsewhere - another machine or a cloud session - once they are fetched.
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { paths, phaseTimeline, summariseRun, taskTiming, PHASES } from '../bin/ops.mjs';

const RUN_FILE = /(^|\/)(\d{4}-\d{2}-\d{2}-run-\d+)\.ndjson$/;
const MAX_REFS = 40;
const summaries = new Map(); // blob sha (or file stamp) -> summary

function git(root, args, opts = {}) {
  try {
    return execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 256 * 1024 * 1024, ...opts });
  } catch {
    return null;
  }
}
const parse = (text) => {
  const out = [];
  for (const l of String(text || '').split('\n')) {
    if (!l.trim()) continue;
    try {
      out.push(JSON.parse(l));
    } catch {
      /* a line being written */
    }
  }
  return out;
};

/** Refs that may hold history, most recently committed first. */
export function historyRefs(project) {
  const out = git(project.root, ['for-each-ref', '--sort=-committerdate', '--format=%(refname:short)', 'refs/heads', 'refs/remotes']);
  return (out || '').split('\n').map((s) => s.trim()).filter((r) => r && !/\/HEAD$/.test(r)).slice(0, MAX_REFS);
}

/** Every run found in the refs: runId -> { ref, path, sha, size } (the largest copy wins). */
function runsInRefs(project) {
  const dir = relative(project.root, paths(project).ledgerDir).replace(/\\/g, '/');
  const found = new Map();
  for (const ref of historyRefs(project)) {
    const rows = git(project.root, ['ls-tree', '-r', '-l', ref, '--', dir]);
    for (const row of (rows || '').split('\n')) {
      const m = /^\d+ blob ([0-9a-f]+)\s+(\d+)\t(.+)$/.exec(row);
      const run = m && RUN_FILE.exec(m[3]);
      if (!run) continue;
      const cur = found.get(run[2]);
      const size = Number(m[2]);
      if (!cur || size > cur.size) found.set(run[2], { ref, path: m[3], sha: m[1], size });
    }
  }
  return found;
}

/** Runs of the project, newest first: the working tree plus every run only the refs have. */
export function listRuns(project, { refs = true } = {}) {
  const p = paths(project);
  const out = [];
  const seen = new Set();
  if (existsSync(p.ledgerDir))
    for (const f of readdirSync(p.ledgerDir)) {
      const m = RUN_FILE.exec(f);
      if (!m) continue;
      seen.add(m[2]);
      out.push({ ...summariseRun(m[2], parse(readFileSync(join(p.ledgerDir, f), 'utf8'))), source: 'working tree' });
    }
  if (refs)
    for (const [runId, at] of runsInRefs(project)) {
      if (seen.has(runId)) continue;
      let s = summaries.get(at.sha);
      if (!s) {
        s = summariseRun(runId, parse(git(project.root, ['cat-file', 'blob', at.sha])));
        summaries.set(at.sha, s);
      }
      out.push({ ...s, source: at.ref });
    }
  return out.sort((a, b) => String(b.startedAt).localeCompare(String(a.startedAt)));
}

/** Every run's events, from the working tree and the refs (one copy per run): for the benchmark. */
export function allRunEvents(project, { refs = true } = {}) {
  const p = paths(project);
  const out = [];
  const seen = new Set();
  if (existsSync(p.ledgerDir))
    for (const f of readdirSync(p.ledgerDir)) {
      const m = RUN_FILE.exec(f);
      if (!m) continue;
      seen.add(m[2]);
      out.push({ runId: m[2], events: parse(readFileSync(join(p.ledgerDir, f), 'utf8')) });
    }
  if (refs)
    for (const [runId, at] of runsInRefs(project)) if (!seen.has(runId)) out.push({ runId, events: parse(git(project.root, ['cat-file', 'blob', at.sha])) });
  return out;
}

/** Events and journal of one run, from the working tree or from the ref that has it. */
export function readRun(project, runId) {
  const p = paths(project);
  const local = join(p.ledgerDir, `${runId}.ndjson`);
  if (existsSync(local)) {
    const j = join(p.journalDir, `${runId}.md`);
    return { source: 'working tree', events: parse(readFileSync(local, 'utf8')), journal: existsSync(j) ? readFileSync(j, 'utf8') : '' };
  }
  const at = runsInRefs(project).get(runId);
  if (!at) return null;
  return {
    source: at.ref,
    events: parse(git(project.root, ['cat-file', 'blob', at.sha])),
    journal: git(project.root, ['show', `${at.ref}:${at.path.replace(/\.ndjson$/, '.md')}`]) || '',
  };
}

/** Fetches every remote of the repository so runs pushed from elsewhere become visible. */
export function fetchHistory(project) {
  try {
    execFileSync('git', ['-C', project.root, 'fetch', '--all', '--prune', '--quiet'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 120000 });
    return { ok: true, refs: historyRefs(project).length };
  } catch (e) {
    return { ok: false, error: String(e.stderr || e.message || e).trim().split('\n').slice(-2).join(' ') };
  }
}

// ---- exported session trees (records.transcripts) -------------------------------------
// A run can export the tree of each of its sessions to .patternflow-ai-factory/loop/sessions/<id>.json
// on the records branch. These are sessions of other machines: read from the refs.
const SESSION_FILE = /(^|\/)\.patternflow-ai-factory\/loop\/sessions\/([A-Za-z0-9-]{8,64})\.json$/;
const sessionCache = new Map(); // blob sha -> { summary }

function sessionsInRefs(project) {
  const found = new Map();
  for (const ref of historyRefs(project)) {
    const rows = git(project.root, ['ls-tree', '-r', '-l', ref, '--', '.patternflow-ai-factory/loop/sessions']);
    for (const row of (rows || '').split('\n')) {
      const m = /^\d+ blob ([0-9a-f]+)\s+(\d+)\t(.+)$/.exec(row);
      const s = m && SESSION_FILE.exec(m[3]);
      if (!s) continue;
      const cur = found.get(s[2]);
      if (!cur || Number(m[2]) > cur.size) found.set(s[2], { ref, sha: m[1], size: Number(m[2]) });
    }
  }
  return found;
}

function readExport(project, at) {
  try {
    return JSON.parse(git(project.root, ['cat-file', 'blob', at.sha]));
  } catch {
    return null;
  }
}

/** Summaries of the exported sessions, in the shape of the local session list. */
export function listExportedSessions(project) {
  const out = [];
  for (const [id, at] of sessionsInRefs(project)) {
    let row = sessionCache.get(at.sha);
    if (!row) {
      const data = readExport(project, at);
      if (!data?.tree) continue;
      const all = [];
      (function walk(n) {
        all.push(n);
        (n.children || []).forEach(walk);
      })(data.tree);
      const sum = (k) => all.reduce((n, x) => n + (x[k] || 0), 0);
      row = {
        summary: {
          id,
          title: data.tree.title || data.tree.prompt || '',
          model: data.tree.model || null,
          first: data.tree.first || null,
          last: all.map((n) => n.last).filter(Boolean).sort().pop() || null,
          agents: all.length - 1,
          calls: sum('calls'),
          errors: sum('errors'),
          tokensIn: sum('tokensIn'),
          tokensOut: sum('tokensOut'),
          runId: data.runId || null,
        },
      };
      sessionCache.set(at.sha, row);
    }
    out.push({ ...row.summary, live: false, source: at.ref });
  }
  return out;
}

/** The exported tree of one session, or null. */
export function readExportedSession(project, id) {
  const at = sessionsInRefs(project).get(id);
  const data = at && readExport(project, at);
  if (!data?.tree) return null;
  const strip = (n) => {
    n.live = false;
    (n.children || []).forEach(strip);
    return n;
  };
  return { ...strip(data.tree), source: at.ref, runId: data.runId || null };
}

// ---- timing across runs ---------------------------------------------------------------
const MAX_TIMING_RUNS = 80;

/** The last `limit` finished tasks of the project, newest first, with minutes per phase. */
export function recentTaskTimings(project, limit = 15) {
  const out = [];
  for (const run of listRuns(project).slice(0, MAX_TIMING_RUNS)) {
    const data = readRun(project, run.runId);
    if (!data) continue;
    const rows = phaseTimeline(data.events).tasks
      .filter((t) => t.status && t.segments.length)
      .map((t) => taskTiming(run.runId, t))
      .sort((a, b) => String(b.end).localeCompare(String(a.end)));
    out.push(...rows);
    if (out.length >= limit) break;
  }
  return { phases: PHASES, tasks: out.slice(0, limit) };
}
