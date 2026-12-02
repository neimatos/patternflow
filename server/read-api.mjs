// The read side of the HTTP API: what every GET under /api answers, as plain data.
// The server sends it over HTTP (server.mjs); a snapshot embeds it in the page
// (snapshot.mjs). One source, so both show the same.
// pt-BR: O lado de leitura da API HTTP: o que cada GET em /api responde, como dados.
// O servidor envia por HTTP (server.mjs); um snapshot embute na página (snapshot.mjs).
// Uma fonte só, então os dois mostram o mesmo.
import { loadProject } from '../engine/lib/project.mjs';
import * as ops from '../bin/ops.mjs';
import { listExportedSessions, listRuns, readExportedSession, readRun, recentTaskTimings } from './history.mjs';
import { listSessions, readSession } from '../engine/lib/transcripts.mjs';
import { docsCatalog, readDoc } from './docs.mjs';

export const RUN_ID = /^[0-9]{4}-[0-9]{2}-[0-9]{2}-run-[0-9]+$/;

const ok = (body, type) => ({ code: 200, body, ...(type ? { type } : {}) });
const no = (code, message) => ({ code, body: { error: message } });

/** One row per project, for the project list. @param {{ id: string, root: string }[]} entries */
export function projectRows(entries) {
  return entries.map((entry) => {
    try {
      const project = loadProject({ root: entry.root });
      const runs = listRuns(project, { refs: false });
      return {
        id: entry.id,
        root: entry.root,
        name: project.name,
        baseBranch: project.baseBranch,
        driverPid: ops.runningDriver(project),
        gates: ops.listGates(project).length,
        liveSessions: listSessions(project).filter((x) => x.live).length,
        lastRun: runs[0] || null,
      };
    } catch (e) {
      return { id: entry.id, root: entry.root, name: entry.id, error: String(e.message || e) };
    }
  });
}

/** Sessions of this machine, then the ones other machines exported with their runs. */
export function sessionRows(project) {
  const local = listSessions(project).map((x) => ({ ...x, source: 'this machine' }));
  const have = new Set(local.map((x) => x.id));
  const rows = [...local, ...listExportedSessions(project).filter((x) => !have.has(x.id))];
  return rows.sort((a, b) => String(b.last).localeCompare(String(a.last)));
}

/**
 * The answer to one GET. `null` when the path is not a read route (the server then tries
 * its own: the live stream and the routes that change something).
 *
 * @param {string} pathAndQuery - as the page asks for it, e.g. `/api/p/demo/timing?tasks=15`
 * @param {{ entries: () => { id: string, root: string }[], output?: boolean }} o
 *   `entries` lists the projects served; `output` false leaves command output out of sessions
 * @returns {{ code: number, body: any, type?: string } | null}
 */
export function readApi(pathAndQuery, { entries, output = true }) {
  const url = new URL(pathAndQuery, 'http://localhost');
  const path = url.pathname.replace(/\/+$/, '');

  if (path === '/api/projects') return ok({ version: ops.VERSION, projects: projectRows(entries()) });
  // The kit's documents (Docs page and each page's help), from the installed package.
  if (path === '/api/docs') return ok(docsCatalog());
  const doc = /^\/api\/docs\/([a-z0-9-]+)$/.exec(path);
  if (doc) {
    const d = readDoc(doc[1], url.searchParams.get('lang') || 'en');
    return d ? ok(d) : no(404, `no document ${doc[1]}`);
  }

  const scoped = /^\/api\/p\/([a-z0-9-]+)(\/.*)?$/.exec(path);
  if (!scoped) return null;
  const entry = entries().find((p) => p.id === scoped[1]);
  if (!entry) return no(404, 'project not found');
  let project;
  try {
    // Loaded on every request, so a config change needs no restart.
    project = loadProject({ root: entry.root });
  } catch (e) {
    return no(409, String(e.message || e));
  }
  const sub = scoped[2] || '';

  if (sub === '/project') return ok(ops.overview(project));
  if (sub === '/runs') return ok(listRuns(project));
  if (sub === '/tasks') return ok(ops.listTasks(project));
  if (sub === '/timing') return ok(recentTaskTimings(project, Math.min(60, Math.max(1, Number(url.searchParams.get('tasks')) || 15))));
  if (sub === '/gates') return ok(ops.listGates(project));
  if (sub === '/registry') return ok(ops.registrySummary(project));
  if (sub === '/box') return ok(ops.boxView(project));
  if (sub === '/sessions') return ok(sessionRows(project));
  if (sub === '/events/current') return ok(ops.readNdjson(ops.paths(project).current, { after: Number(url.searchParams.get('after')) || 0 }));

  const session = /^\/sessions\/([A-Za-z0-9-]+)$/.exec(sub);
  if (session) {
    const tree = readSession(project, session[1], { output }) || readExportedSession(project, session[1]);
    return tree ? ok(tree) : no(404, 'session not found');
  }

  const run = /^\/runs\/([^/]+)(\/(events|metrics|journal|gantt))?$/.exec(sub);
  if (run) {
    const runId = decodeURIComponent(run[1]);
    if (!RUN_ID.test(runId)) return no(400, 'invalid run id');
    const data = readRun(project, runId);
    if (!data) return no(404, 'run not found');
    if (run[3] === 'journal') return ok(data.journal, 'text/markdown; charset=utf-8');
    if (run[3] === 'events') {
      const after = Number(url.searchParams.get('after')) || 0;
      return ok({ events: data.events.slice(after), total: data.events.length, source: data.source });
    }
    if (run[3] === 'metrics') return ok(ops.toolMetrics(data.events));
    if (run[3] === 'gantt') return ok({ phases: ops.PHASES, ...ops.phaseTimeline(data.events) });
    return ok({ ...ops.summariseRun(runId, data.events), source: data.source });
  }
  return null;
}
