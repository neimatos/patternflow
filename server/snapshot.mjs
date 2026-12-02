// The dashboard as one self-contained page: the same page `patternflow serve` sends, with
// the answers of the read API embedded in it (read-api.mjs). For where no browser reaches
// the server, a provider's cloud session: the page is published there as a file.
// It only shows: nothing in it can start, pause or answer; that goes through the CLI.
// pt-BR: O dashboard como uma página única e autossuficiente: a mesma página que o
// `patternflow serve` envia, com as respostas da API de leitura embutidas (read-api.mjs).
// Para onde nenhum navegador alcança o servidor, a sessão em nuvem de um provider: a página
// é publicada lá como arquivo. Ela só mostra: nada nela inicia, pausa ou responde; isso
// passa pela CLI.
import { readFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { docImage } from './docs.mjs';
import { readApi } from './read-api.mjs';
import { slug } from './registry.mjs';

const here = dirname(fileURLToPath(import.meta.url));
export const SNAPSHOT_MARK = '/*__SNAPSHOT__*/null';
export const DEFAULT_MAX_BYTES = 12 * 1024 * 1024;
const TIMING_CHOICES = [10, 15, 30, 60]; // the page's "Last N tasks" choices
const LANGS = ['en', 'pt-BR'];

const dataUri = (body, type) => `data:${type};base64,${Buffer.from(body).toString('base64')}`;
const sizeOf = (v) => Buffer.byteLength(typeof v === 'string' ? v : JSON.stringify(v));

/**
 * @param {{ project: { root: string }, runs?: number, sessions?: number, output?: boolean,
 *   maxBytes?: number, now?: Date }} o
 *   `runs`: how many of the newest runs carry their events and journal (every run keeps
 *   its summary, phases and tool metrics); `sessions`: how many of the newest sessions carry
 *   their tree; `output` false leaves command output out; `maxBytes`: the page's size
 *   limit, older runs and sessions are left out first.
 * @returns {{ html: string, bytes: number, runs: { total: number, full: number },
 *   sessions: { total: number, full: number }, project: string }}
 */
export function buildSnapshot({ project, runs = 10, sessions = 20, output = true, maxBytes = DEFAULT_MAX_BYTES, now = new Date() }) {
  const id = slug(basename(project.root));
  const entries = () => [{ id, root: project.root }];
  const api = {};
  const get = (path) => {
    const r = readApi(path, { entries, output });
    if (!r || r.code !== 200) return null;
    api[path] = r.body;
    return r.body;
  };

  // The page's shell and the brand files it names, inlined.
  let html = readFileSync(join(here, 'public', 'index.html'), 'utf8');
  if (!html.includes(SNAPSHOT_MARK)) throw new Error('the dashboard page has no snapshot mark');
  const asset = (name, type) => dataUri(readFileSync(join(here, 'public', name)), type);
  html = html
    .replace(/<link rel="icon" href="\/favicon\.ico"[^>]*>\n?/, '')
    .replace(/<link rel="apple-touch-icon"[^>]*>\n?/, '')
    .replace('href="/favicon.svg"', () => `href="${asset('favicon.svg', 'image/svg+xml')}"`)
    .replace('src="/logo-dark.svg"', () => `src="${asset('logo-dark.svg', 'image/svg+xml')}"`)
    .replace('src="/logo-light.svg"', () => `src="${asset('logo-light.svg', 'image/svg+xml')}"`);

  // Small answers first: every page of the dashboard, every document, in both languages.
  get('/api/projects');
  const p = `/api/p/${id}`;
  for (const sub of ['/project', '/tasks', '/gates', '/registry', '/box', '/events/current']) get(p + sub);
  for (const n of TIMING_CHOICES) get(`${p}/timing?tasks=${n}`);
  const images = {};
  const catalog = get('/api/docs');
  for (const d of catalog.topics.flatMap((t) => t.docs))
    for (const lang of LANGS) {
      const doc = get(`/api/docs/${d.id}?lang=${encodeURIComponent(lang)}`);
      for (const m of String(doc?.markdown || '').matchAll(/images\/([\w-]+\.(?:png|svg))/g)) images[m[1]] ??= null;
    }

  const runRows = get(`${p}/runs`) || [];
  const sessionRows = get(`${p}/sessions`) || [];
  for (const r of runRows) for (const part of ['', '/gantt', '/metrics']) get(`${p}/runs/${r.runId}${part}`);

  // The heavy parts, newest first, while the page stays under its limit.
  let used = sizeOf(html) + sizeOf(api);
  const fits = (bytes) => used + bytes <= maxBytes;
  const add = (path) => {
    const r = readApi(path, { entries, output });
    if (!r || r.code !== 200) return true; // nothing to carry is not a reason to stop
    const bytes = sizeOf(r.body) + path.length;
    if (!fits(bytes)) return false;
    api[path] = r.body;
    used += bytes;
    return true;
  };
  let fullRuns = 0;
  for (const r of runRows.slice(0, Math.max(0, runs))) {
    if (!add(`${p}/runs/${r.runId}/events`)) break;
    add(`${p}/runs/${r.runId}/journal`);
    fullRuns++;
  }
  let fullSessions = 0;
  for (const s of sessionRows.slice(0, Math.max(0, sessions))) {
    if (!add(`${p}/sessions/${s.id}`)) break;
    fullSessions++;
  }
  // The documents' images last: the dashboard's data comes before the manual's pictures.
  for (const name of Object.keys(images)) {
    const f = docImage(name);
    const uri = f && dataUri(f.body, f.type);
    if (uri && fits(uri.length)) {
      images[name] = uri;
      used += uri.length;
    } else delete images[name];
  }

  const snap = {
    at: now.toISOString(),
    project: id,
    runs: { total: runRows.length, full: fullRuns },
    sessions: { total: sessionRows.length, full: fullSessions },
    output,
    api,
    images,
  };
  // `<` escaped so no text of a run can close the script element.
  const json = JSON.stringify(snap).replace(/</g, '\\u003c').replace(/[\u2028\u2029]/g, (c) => (c === '\u2028' ? '\\u2028' : '\\u2029'));
  html = html.replace(SNAPSHOT_MARK, () => json);
  return { html, bytes: Buffer.byteLength(html), runs: snap.runs, sessions: snap.sessions, project: id };
}
