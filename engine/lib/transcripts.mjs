// Reads Claude Code session transcripts (~/.claude/projects/<project>/<session>.jsonl) and
// builds, for one session, the tree of its subagents with every command, file read and
// write, error and timing. This covers any session opened on the project, not only the
// ones the loop driver starts, and it attributes each call to the agent that made it:
// every subagent has its own transcript next to the session's.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, relative, sep } from 'node:path';
import { redact } from './redact.mjs';

const projectsRoot = () => join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), 'projects');
const LIVE_MS = 120000;
const MAX_EVENTS = 1500;

// Credentials are masked before anything leaves this process (lib/redact.mjs).
export { redact };
const clip = (s, n) => {
  const t = redact(String(s ?? '').replace(/\s+/g, ' ').trim());
  return t.length > n ? `${t.slice(0, n - 3)}...` : t;
};
const block = (s, n) => {
  const t = redact(String(s ?? '').trim());
  return t.length > n ? `${t.slice(0, n - 3)}...` : t;
};
const tail = (s, n) => {
  const t = redact(String(s ?? '').trimEnd());
  return t.length > n ? `...${t.slice(-n)}` : t;
};
const rel = (p, cwd) => (cwd && p && p.startsWith(`${cwd}/`) ? p.slice(cwd.length + 1) : p);
const lineCount = (s) => (s ? String(s).split('\n').length : 0);

const CATS = {
  Bash: 'cmd', BashOutput: 'cmd', KillShell: 'cmd', Monitor: 'cmd',
  Read: 'read', NotebookRead: 'read',
  Write: 'write', Edit: 'write', MultiEdit: 'write', NotebookEdit: 'write',
  Grep: 'search', Glob: 'search', LS: 'search',
  Agent: 'agent', Task: 'agent', SendMessage: 'agent', Workflow: 'agent', Skill: 'agent',
  WebFetch: 'web', WebSearch: 'web',
};
const category = (name) => CATS[name] || (name.startsWith('mcp__') ? 'mcp' : 'other');

// A short, specific label for a tool call.
function describe(name, input = {}, cwd) {
  const f = rel(input.file_path || input.notebook_path, cwd);
  switch (name) {
    case 'Bash': return { text: clip(input.description || input.command, 160), cmd: block(input.command, 1200) };
    case 'Read': return { text: f + (input.offset ? ` (from line ${input.offset})` : ''), file: f, op: 'r' };
    case 'Write': return { text: `${f} (${lineCount(input.content)} lines)`, file: f, op: 'w' };
    case 'Edit': return { text: `${f} (-${lineCount(input.old_string)} +${lineCount(input.new_string)})`, file: f, op: 'w' };
    case 'MultiEdit': return { text: `${f} (${input.edits?.length || 0} edits)`, file: f, op: 'w' };
    case 'NotebookEdit': return { text: f, file: f, op: 'w' };
    case 'Grep': return { text: `/${clip(input.pattern, 100)}/ ${rel(input.path, cwd) || ''} ${input.glob || ''}`.trim() };
    case 'Glob': return { text: `${clip(input.pattern, 120)} ${rel(input.path, cwd) || ''}`.trim() };
    default:
  }
  if (input.description) return { text: clip(input.description, 160) };
  for (const k of ['url', 'query', 'title', 'skill', 'name', 'path', 'prompt', 'message'])
    if (typeof input[k] === 'string') return { text: clip(input[k], 160) };
  return { text: '' };
}

const resultText = (c) =>
  typeof c === 'string' ? c : Array.isArray(c) ? c.filter((b) => b.type === 'text').map((b) => b.text).join('\n') : '';

function readJsonl(file) {
  const out = [];
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    try {
      out.push(JSON.parse(line));
    } catch {
      /* a line being written */
    }
  }
  return out;
}

function parseTranscript(file, { output = true } = {}) {
  const events = [];
  const byId = new Map();
  const usage = new Map();
  const tools = {};
  const files = {};
  let title, model, first, last, prompt, cwd;
  let errors = 0;
  for (const r of readJsonl(file)) {
    if (r.type === 'ai-title') title = r.aiTitle;
    if (r.type !== 'user' && r.type !== 'assistant') continue;
    cwd ??= r.cwd;
    const t = r.timestamp;
    if (t) {
      first ??= t;
      last = t;
    }
    const m = r.message || {};
    if (m.model && !m.model.startsWith('<')) model = m.model;
    if (m.id && m.usage) usage.set(m.id, m.usage);
    const blocks = typeof m.content === 'string' ? [{ type: 'text', text: m.content }] : m.content || [];
    for (const b of blocks) {
      if (r.type === 'user' && b.type === 'text') {
        if (r.isMeta || /^<(system-reminder|command|local-command|task-notification)/.test(b.text)) continue;
        prompt ??= clip(b.text, 800);
        events.push({ t, kind: 'user', text: clip(b.text, 500) });
      } else if (r.type === 'assistant' && b.type === 'text' && b.text.trim()) {
        events.push({ t, kind: 'text', text: clip(b.text, 500) });
      } else if (b.type === 'tool_use') {
        tools[b.name] = (tools[b.name] || 0) + 1;
        const ev = { t, kind: 'tool', name: b.name, id: b.id, cat: category(b.name), ...describe(b.name, b.input, cwd) };
        if (ev.file) (files[ev.file] ||= { r: 0, w: 0 })[ev.op]++;
        if (b.name === 'Agent' || b.name === 'Task') ev.agentType = b.input?.subagent_type || 'general-purpose';
        events.push(ev);
        byId.set(b.id, ev);
      } else if (b.type === 'tool_result') {
        const ev = byId.get(b.tool_use_id);
        if (!ev) continue;
        const tr = r.toolUseResult;
        if (b.is_error || tr?.interrupted) {
          if (!ev.error) errors++;
          ev.error = true;
        }
        if (t && ev.t) ev.ms = new Date(t) - new Date(ev.t);
        if (output && (ev.cat === 'cmd' || b.is_error)) {
          const out = tr && typeof tr === 'object' && 'stdout' in tr ? [tr.stdout, tr.stderr].filter(Boolean).join('\n') : resultText(b.content);
          if (out.trim()) ev.out = tail(out, 700);
        }
      }
    }
  }
  let tokensIn = 0;
  let tokensOut = 0;
  for (const u of usage.values()) {
    tokensIn += (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0);
    tokensOut += u.output_tokens || 0;
  }
  const calls = Object.values(tools).reduce((a, b) => a + b, 0);
  return { title, model, first, last, prompt, cwd, events, tools, files, calls, errors, tokensIn, tokensOut };
}

function walk(dir, acc = []) {
  if (!existsSync(dir)) return acc;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p, acc);
    else if (e.name.endsWith('.jsonl')) acc.push(p);
  }
  return acc;
}

/** Transcript folders of a project: one per repository root (Claude Code names them after the path). */
export function transcriptDirs(project) {
  const roots = [project.repos.primary.root, project.repos.secondary?.root].filter(Boolean);
  return roots.map((r) => join(projectsRoot(), r.replace(/[^a-zA-Z0-9]/g, '-'))).filter((d) => existsSync(d));
}

const stamp = (file) => {
  const st = statSync(file);
  return { key: `${st.mtimeMs}:${st.size}`, mtime: st.mtimeMs };
};
const agentFiles = (file) => walk(join(dirname(file), basename(file, '.jsonl')));
const listCache = new Map();

/** Sessions of the project, newest first. Summaries are cached until a transcript changes. */
export function listSessions(project) {
  const out = [];
  for (const dir of transcriptDirs(project))
    for (const f of readdirSync(dir).filter((x) => x.endsWith('.jsonl'))) {
      const file = join(dir, f);
      const subs = agentFiles(file);
      const stamps = [file, ...subs].map(stamp);
      const key = stamps.map((s) => s.key).join('|');
      let row = listCache.get(file);
      if (!row || row.key !== key) {
        const main = parseTranscript(file, { output: false });
        const agents = subs.map((s) => parseTranscript(s, { output: false }));
        row = {
          key,
          summary: {
            id: basename(f, '.jsonl'),
            title: main.title || main.prompt || '',
            model: main.model || null,
            first: main.first || null,
            last: [main.last, ...agents.map((a) => a.last)].filter(Boolean).sort().pop() || null,
            agents: subs.length,
            calls: main.calls + agents.reduce((n, a) => n + a.calls, 0),
            errors: main.errors + agents.reduce((n, a) => n + a.errors, 0),
            tokensIn: main.tokensIn + agents.reduce((n, a) => n + a.tokensIn, 0),
            tokensOut: main.tokensOut + agents.reduce((n, a) => n + a.tokensOut, 0),
          },
        };
        listCache.set(file, row);
      }
      out.push({ ...row.summary, live: Date.now() - Math.max(...stamps.map((s) => s.mtime)) < LIVE_MS });
    }
  return out.filter((s) => s.first).sort((a, b) => String(b.last).localeCompare(String(a.last)));
}

/** One session as a tree: the session, its subagents nested under the call that launched them. */
export function readSession(project, id, { output = true } = {}) {
  if (!/^[A-Za-z0-9-]{8,64}$/.test(id)) return null;
  const file = transcriptDirs(project).map((d) => join(d, `${id}.jsonl`)).find((f) => existsSync(f));
  if (!file) return null;
  const dir = join(dirname(file), id);
  const trim = (n) => {
    if (n.events.length > MAX_EVENTS) {
      n.omitted = n.events.length - MAX_EVENTS;
      n.events = n.events.slice(-MAX_EVENTS);
    }
    return n;
  };
  const root = trim({ id, kind: 'session', ...parseTranscript(file, { output }), children: [] });
  const nodes = [root];
  for (const f of agentFiles(file)) {
    let meta = {};
    try {
      meta = JSON.parse(readFileSync(f.replace(/\.jsonl$/, '.meta.json'), 'utf8'));
    } catch {
      /* no metadata */
    }
    const group = relative(dir, dirname(f)).split(sep).filter((s) => s && s !== 'subagents').join('/');
    nodes.push(
      trim({
        id: basename(f, '.jsonl').replace(/^agent-/, ''),
        kind: /workflow/i.test(group) ? 'workflow-agent' : 'agent',
        agentType: meta.agentType || null,
        description: meta.description || null,
        background: meta.requestShape === 'background',
        toolUseId: meta.toolUseId || null,
        live: Date.now() - stamp(f).mtime < LIVE_MS,
        ...parseTranscript(f, { output }),
        children: [],
      })
    );
  }
  const owner = new Map();
  for (const n of nodes) for (const e of n.events) if (e.id) owner.set(e.id, n);
  for (const n of nodes.slice(1)) {
    const parent = (n.toolUseId && owner.get(n.toolUseId)) || root;
    const ev = parent.events.find((e) => e.id === n.toolUseId);
    if (ev) ev.child = n.id;
    parent.children.push(n);
  }
  root.live = Date.now() - Math.max(stamp(file).mtime, ...agentFiles(file).map((f) => stamp(f).mtime)) < LIVE_MS;
  return root;
}
