// Direct-change requests (--direct-change-adhoc) and the owner-language copies
// of requests, gates and journals.
// Moved out of run.mjs: what it needs of the run (state, config, other parts) comes through
// `ctx`, bound once by the driver (bindRun), so every read sees the current value.
// pt-BR: Pedidos de mudança direta (--direct-change-adhoc) e as cópias, no idioma do dono,
// dos pedidos, gates e journals.
// Saiu do run.mjs: o que ele precisa da execução (estado, config, outras partes) chega por
// `ctx`, ligado uma vez pelo driver (bindRun), então toda leitura vê o valor atual.
import { git } from './git.mjs';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { adhocHeadline, doneHasEntry, nextAdhocId } from '../lib/adhoc.mjs';
import { randomUUID } from 'node:crypto';
import { extractBlock } from './text.mjs';
import { modelCall } from '../lib/model-call.mjs';
import { isEnglish, readGlossary, translate as translateText } from '../lib/i18n.mjs';

/** @type {any} */
let ctx = null;
/** @param {any} c the driver's context: getters (and setters) over its run state */
export const bindRun = (c) => {
  ctx = c;
};

// Local branch */<id> in each repo (the task-orchestrator creates them in the session).
export function adhocBranches(id) {
  const out = {};
  for (const repo of ctx.REPO_PAIRS.map(([n]) => n)) {
    const refs = git(ctx.repoRoot(repo), ['for-each-ref', '--format=%(refname:short)', 'refs/heads/']).out
      .split(/\r?\n/)
      .filter(Boolean);
    const b = refs.find((r) => r.endsWith(`/${id}`));
    if (b) out[repo] = b;
  }
  return out;
}

// T-ADHOC-<YYYYMMDD>-<n>: n above any id of the day in DONE (and files), in the branches
// and in the local state, so a new container does not repeat the number.
export function nextAdhocTaskId() {
  const ymd = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const tasksDir = join(ctx.FE, '.patternflow-ai-factory/docs/20-tasks');
  const files = [join(tasksDir, 'DONE.md')];
  const archive = join(tasksDir, 'archive');
  if (existsSync(archive))
    for (const f of readdirSync(archive)) if (/^DONE-.*\.md$/.test(f)) files.push(join(archive, f));
  const texts = [Object.keys(ctx.state.tasks).join('\n')];
  for (const f of files) if (existsSync(f)) texts.push(readFileSync(f, 'utf8'));
  for (const repo of ctx.REPO_PAIRS.map(([n]) => n))
    texts.push(
      git(ctx.repoRoot(repo), ['for-each-ref', '--format=%(refname:short)', 'refs/heads/', 'refs/remotes/origin/']).out
    );
  return nextAdhocId(texts, ymd);
}

export async function executeAdhoc(original) {
  const request = await requestInEnglish(original); // [i18n]
  const id = nextAdhocTaskId();
  const date = new Date().toISOString().slice(0, 10);
  const t = (ctx.state.tasks[id] ||= { attempts: 0, sessions: {} });
  Object.assign(t, { adhoc: true, base: ctx.BASE, request, attempts: t.attempts + 1 });
  const key = `${id}@adhoc`;
  ctx.saveState();
  ctx.journal(`[adhoc] ${id}: ${adhocHeadline(request)}`);
  ctx.emit('task.started', { task: id, attempt: t.attempts, lane: 'adhoc', pipeline: 'adhoc', resumed: false }); // [events]
  // Without a plan there is no allow-list: the task-orchestrator must read both repos.
  const settingsFile = ctx.writeSessionSettings(id, [ctx.FE, ctx.BE].filter(Boolean));
  const sid = randomUUID();
  ctx.markRunning(t, key, sid, { lane: 'adhoc' });
  const r = await ctx.runWithUsageRecovery({
    cwd: ctx.FE,
    promptText: ctx.prompt('adhoc-task', {
      task: id,
      date,
      request, // last: nothing of the request is reinterpolated
    }),
    model: ctx.cfg.models.task,
    effort: ctx.cfg.models.taskEffort,
    label: key,
    sessionId: sid,
    settingsFile,
    budgetUsd: ctx.cfg.caps.taskBudgetUsd,
    timeoutMin: ctx.cfg.caps.taskTimeoutMinutes,
    task: id,
    lane: 'adhoc',
    branch: '',
  });
  const res = extractBlock(r.result, 'LOOP-RESULT');
  const summary =
    res?.summary || (r.timedOut ? 'timeout' : r.capHit ? 'cost cap' : String(r.stderr || '').slice(-400));
  t.sessions[key] = {
    ...t.sessions[key],
    sessionId: r.sessionId,
    status: res?.status || 'FAILED',
    summary,
    endedAt: ctx.now(),
  };
  ctx.saveState();
  ctx.journal(
    `[${key}] ${res?.status || 'NO-RESULT'} ${res?.phase || ''} ${res?.summary || ''} ${res?.commits?.length ? 'commits=' + res.commits.join(' | ') : ''}`
  );
  let outcome = res?.status === 'DONE' ? 'done' : 'parked';
  let why = summary || 'session ended without a LOOP-RESULT';
  if (r.usageExceeded) {
    outcome = 'parked';
    why = 'usage limit exceeded max wait';
  }
  t.branches = adhocBranches(id);
  // The owner's rule: the task goes straight into DONE. Without the entry on the base it is not DONE.
  if (outcome === 'done') {
    const doneText = git(ctx.FE, ['show', `${ctx.BASE}:.patternflow-ai-factory/docs/20-tasks/DONE.md`]).out;
    if (!doneHasEntry(doneText, id)) {
      outcome = 'parked';
      why = `DONE reported, but the entry of ${id} is not in DONE.md on ${ctx.BASE}`;
    }
  }
  const leftOn = ctx.settleBranches(id, t, Object.keys(t.branches), outcome);
  ctx.saveState();
  ctx.emit(outcome === 'done' ? 'task.completed' : 'task.parked', {
    task: id,
    status: outcome,
    lane: 'adhoc',
    usd: Number((r.cost ?? 0).toFixed(3)),
    leftOn,
  }); // [events]
  ctx.journal(`task ${id}: ${outcome}`);
  if (outcome === 'done') {
    ctx.runTasksDone += 1;
    ctx.publishTask(id);
  } else
    ctx.park(
      id,
      why,
      'nothing was added to DONE; check the branches left in the repos, then send the request again or register it in the backlog'
    );
  return outcome;
}

// Requests run in order; the first one that does not close stops the run.
export async function runAdhocRequests() {
  const stop = ctx.returnToBase();
  if (stop) {
    ctx.emit('run.stopped', { reason: stop, by: 'driver' }); // [events]
    ctx.journal(`stopping before the ad hoc change: ${stop}`);
    return;
  }
  for (const request of ctx.ADHOC_REQUESTS) if ((await executeAdhoc(request)) !== 'done') break;
}

export async function i18nCall(prompt, label) {
  const r = await modelCall(ctx.cfg, prompt);
  ctx.runSpent += r.cost || 0;
  ctx.state.spentUsd += r.cost || 0;
  ctx.saveState();
  ctx.journal(`[i18n] ${label}: ${r.ok ? 'ok' : `failed (${r.error})`} cost=$${(r.cost || 0).toFixed(3)}`);
  if (!r.ok) throw new Error(r.error);
  return r.text;
}

// A direct-change request in the owner's language reaches the session in English.
export async function requestInEnglish(request) {
  if (!ctx.I18N || isEnglish(request)) return request;
  try {
    const r = await translateText({ text: request, language: ctx.I18N.language, condense: ctx.I18N.condense, glossary: readGlossary(ctx.FE, ctx.I18N), run: (p) => i18nCall(p, 'direct change') });
    if (r.ok) return r.text;
    ctx.journal(`[i18n] direct change left as written: ${r.missing.join('; ')}`);
  } catch {
    /* journaled by i18nCall */
  }
  return request;
}

// Owner-language copies of what the owner reads (i18n.outputs); never read by the agents.
export async function ownerCopy(kind, fn) {
  if (!ctx.I18N?.outputs.includes(kind)) return;
  try {
    ctx.journal(`[i18n] ${kind} in ${ctx.I18N.language}: ${ctx.posixPath(relative(ctx.FE, await fn((p) => i18nCall(p, kind))))}`);
  } catch {
    /* the English version stands */
  }
}
