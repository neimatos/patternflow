// PreToolUse/PostToolUse hook: appends session-level events to the live stream and
// the per-run ledger (EVENT-SCHEMA.md). Part of the unattended loop (.patternflow-ai-factory/loop).
// Observes only: always exits 0 and writes nothing to stdout, so it can never block or
// alter a tool call. Reads the hook input from stdin and the run context from env:
// FACTORY_RUN_ID, FACTORY_SESSION_ID, FACTORY_PARENT_ID, FACTORY_EVENTS_CURRENT,
// FACTORY_EVENTS_LEDGER, FACTORY_EMIT (tool_calls,file_io,git), FACTORY_TASK, FACTORY_LANE.
// Git and deny resolution come from ../lib/bash-policy.mjs (shared with bash-guard.mjs).
import { readFileSync, appendFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { denyReason, gitTarget, segments } from '../lib/bash-policy.mjs';
import { redactValue } from '../lib/redact.mjs';

const env = process.env;
const targets = [env.FACTORY_EVENTS_CURRENT, env.FACTORY_EVENTS_LEDGER].filter(
  Boolean,
);
const enabled = new Set(
  String(env.FACTORY_EMIT || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
);

const READ_TOOLS = ['Read', 'Glob', 'Grep'];
const WRITE_TOOLS = ['Write', 'Edit', 'MultiEdit', 'NotebookEdit'];
// Verify profiles, tested at the start of each shell segment (see verifyProfile);
// first match wins.
const VERIFY = [
  ['tsc', /^tsc\b/],
  ['eslint', /^eslint\b/],
  ['npm run lint', /^npm run lint\b/],
  ['npm run build', /^npm run build\b/],
  ['npm run test', /^npm run test\b|^npm test\b/],
  ['jest', /^jest\b/],
  ['vitest', /^vitest\b/],
  ['nest build', /^nest build\b/],
];
const HEREDOC = /<<-?\s*(['"]?)(\w+)\1[^\n]*\n[\s\S]*?\n[ \t]*\2\b/g;
const QUOTED = /"(?:[^"\\]|\\.)*"|'[^']*'/g;

// Splits a Bash command into the commands the shell runs: heredoc bodies and quoted
// strings dropped, split on && || ; | and newlines, then each segment without its
// leading `cd <path>`, env assignments and runner wrappers (npx pnpm yarn bunx time).
// `pnpm run lint` / `yarn build` are normalised to the npm spelling.
function shellSegments(cmd) {
  return String(cmd || '')
    .replace(HEREDOC, ' ')
    .replace(QUOTED, ' ')
    .split(/&&|\|\||[;|\n]/)
    .map((seg) =>
      seg
        .trim()
        .replace(/^cd\s+\S+\s*/, '')
        .replace(/^(?:\w+=\S*\s+)+/, '')
        .replace(/^(?:time\s+)?(?:npx|bunx)\s+(?:-{1,2}[\w-]+\s+)*/, '')
        .replace(/^(?:pnpm|yarn|bun)\s+(?:run\s+)?(lint|build|test)\b/, 'npm run $1')
        .replace(/^(?:pnpm|yarn|bun)\s+(?:exec\s+|dlx\s+)?/, ''),
    )
    .filter(Boolean);
}

// The lint gate (loop/lib/lint-new.mjs) is a `node <script>` segment, not a bare
// eslint; quote-aware tokens keep its path, so a commit message naming it is no verify.
const isLintNew = (cmd) =>
  segments(cmd).some((t) => {
    const i = t.findIndex((x) => !/^\w+=/.test(x));
    return /^node(\.exe)?$/.test(t[i] || '') && /lint-new\.mjs$/.test(t[i + 1] || '');
  });

function verifyProfile(cmd) {
  const lintNew = isLintNew(cmd);
  for (const seg of shellSegments(cmd)) {
    if (lintNew && /^node(\.exe)?\b/.test(seg)) return 'eslint';
    const hit = VERIFY.find(([, re]) => re.test(seg));
    if (hit) return hit[0];
  }
  return null;
}
const VERIFY_FAIL =
  /lint-new: (?:FAIL|ERROR)|error TS\d+|npm ERR!|\bFAIL\b|[1-9]\d* failed\b|✖ \d+ problems?|\b[1-9]\d* errors?\b|\bError:/;

function readStdin() {
  try {
    return readFileSync(0, 'utf8');
  } catch {
    return '';
  }
}

function clip(s, n) {
  const t = String(s ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  return t.length > n ? t.slice(0, n - 1) + '…' : t;
}

function emit(kind, payload, sessionId) {
  const line =
    JSON.stringify({
      ts: new Date().toISOString(),
      runId: env.FACTORY_RUN_ID || null,
      parentId: env.FACTORY_PARENT_ID || env.FACTORY_RUN_ID || null,
      sessionId,
      kind,
      payload: redactValue(env.FACTORY_LANE ? { ...payload, lane: env.FACTORY_LANE } : payload),
    }) + '\n';
  for (const f of targets) {
    try {
      mkdirSync(dirname(f), { recursive: true });
      appendFileSync(f, line);
    } catch {
      /* never break the session */
    }
  }
}

// Text a tool response carries, whatever its shape.
function responseText(resp) {
  if (resp == null) return '';
  if (typeof resp === 'string') return resp;
  if (Array.isArray(resp))
    return resp
      .map((r) => (typeof r === 'string' ? r : (r?.text ?? '')))
      .join('\n');
  return [resp.stdout, resp.stderr, resp.output, resp.content, resp.error]
    .filter((x) => typeof x === 'string')
    .join('\n');
}

function responseOk(resp) {
  if (resp == null) return true;
  if (typeof resp !== 'object') return true;
  return !(resp.is_error === true || resp.interrupted === true || resp.error);
}

// -m message of a git commit command; heredoc form takes its first line.
function commitMessage(cmd) {
  const m = /-m\s+(?:"((?:[^"\\]|\\.)*)"|'([^']*)'|(\S+))/.exec(cmd);
  if (m) {
    const s = m[1] ?? m[2] ?? m[3] ?? '';
    if (!/^\$\(/.test(s)) return s.replace(/\\"/g, '"');
  }
  const h = /<<-?\s*'?"?(\w+)'?"?\r?\n([\s\S]*?)\r?\n\1\b/.exec(cmd);
  if (h) return h[2].split(/\r?\n/)[0];
  return '';
}

function main() {
  if (!targets.length) return;
  let input;
  try {
    input = JSON.parse(readStdin() || '{}');
  } catch {
    return;
  }
  const phase = input.hook_event_name === 'PostToolUse' ? 'post' : 'pre';
  const tool = input.tool_name || '';
  const ti = input.tool_input || {};
  const resp = input.tool_response;
  const sessionId = env.FACTORY_SESSION_ID || input.session_id || null;
  const task = env.FACTORY_TASK || null;
  const cwd = input.cwd || process.cwd();

  if (enabled.has('tool_calls')) {
    const payload = { tool, phase, args: clip(JSON.stringify(ti), 200) };
    // Parsed from the raw input: the 200-char clip would drop them.
    if (tool === 'Agent') {
      payload.subagentType = ti.subagent_type ?? null;
      payload.description = clip(ti.description, 120) || null;
    }
    if (tool === 'Skill') payload.skill = ti.skill ?? null;
    // Calls made inside a subagent carry its type and id, so a call is attributed to
    // the agent that made it and not only to the session that launched it.
    if (input.agent_type) payload.agentType = input.agent_type;
    if (input.agent_id) payload.agentId = input.agent_id;
    if (phase === 'post') payload.ok = responseOk(resp);
    emit('session.tool', payload, sessionId);
  }

  if (enabled.has('file_io')) {
    if (phase === 'pre' && READ_TOOLS.includes(tool)) {
      const path = tool === 'Read' ? ti.file_path : ti.path;
      emit('session.file_read', { path: path || null, pattern: ti.pattern ?? null }, sessionId);
    }
    if (phase === 'post' && WRITE_TOOLS.includes(tool)) {
      emit(
        'session.file_write',
        { path: ti.file_path || ti.notebook_path || null },
        sessionId,
      );
    }
  }

  if (tool !== 'Bash') return;
  const cmd = String(ti.command || '');

  if (enabled.has('git')) {
    // repo/repoPath: the repo the command targets (git -C, a leading cd, or the cwd).
    const commit = phase === 'post' ? gitTarget(cmd, cwd, ['commit']) : null;
    if (commit) {
      const text = responseText(resp);
      const sha = /\[[^\]\n]*?\b([0-9a-f]{7,40})\]/.exec(text)?.[1] ?? null;
      emit(
        'git.commit',
        {
          repo: commit.repo,
          repoPath: commit.repoPath,
          sha,
          message: clip(commitMessage(cmd), 200),
          ok: responseOk(resp),
        },
        sessionId,
      );
    }
    const push = phase === 'pre' ? gitTarget(cmd, cwd, ['push']) : null;
    if (push) {
      emit(
        'git.push_attempt',
        { repo: push.repo, repoPath: push.repoPath, command: clip(cmd, 200) },
        sessionId,
      );
    }
  }

  const profile = verifyProfile(cmd);
  // bash-guard.mjs denies with the same rules (lib/bash-policy.mjs): a denied command
  // does not run, so it becomes policy.denied and never verify.started without verify.completed.
  if (phase === 'pre') {
    const reason = denyReason(cmd, cwd);
    if (reason) {
      emit(
        'policy.denied',
        { task, tool: 'Bash', profile, command: clip(cmd, 200), reason: clip(reason, 300) },
        sessionId,
      );
      return;
    }
  }
  if (!profile) return;
  if (phase === 'pre') {
    emit('verify.started', { task, profile, command: clip(cmd, 200) }, sessionId);
  } else {
    const text = responseText(resp);
    const status = responseOk(resp) && !VERIFY_FAIL.test(text) ? 'pass' : 'fail';
    emit(
      'verify.completed',
      { task, profile, status, summary: clip(text.slice(-1200), 300) },
      sessionId,
    );
  }
}

try {
  main();
} catch {
  /* observe only */
}
process.exit(0);
