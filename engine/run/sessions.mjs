// Coding CLI sessions: one session with its guards and events, the usage-limit
// recovery, the session settings, the run records and the Sr. PE's planning session.
// Moved out of run.mjs: what it needs of the run (state, config, other parts) comes through
// `ctx`, bound once by the driver (bindRun), so every read sees the current value.
// pt-BR: Sessões da CLI de código: uma sessão com os seus guards e eventos, a recuperação do
// limite de uso, as configurações da sessão, os registros da execução e a sessão de
// planejamento do Sr. PE.
// Saiu do run.mjs: o que ele precisa da execução (estado, config, outras partes) chega por
// `ctx`, ligado uma vez pelo driver (bindRun), então toda leitura vê o valor atual.
import { randomUUID } from 'node:crypto';
import { costDelta, spawnSession } from './session.mjs';
import { snapshotKit } from '../lib/session-guard.mjs';
import { gitEnv } from '../lib/signing.mjs';
import { parseUsageReset } from '../lib/usage-limit.mjs';
import { join, relative, resolve } from 'node:path';
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { publishRecords } from '../lib/records.mjs';
import { readSession } from '../lib/transcripts.mjs';

/** @type {any} */
let ctx = null;
/** @param {any} c the driver's context: getters (and setters) over its run state */
export const bindRun = (c) => {
  ctx = c;
};

// Spawns one session of the provider's CLI; the prompt goes through stdin so no shell
// quoting applies to it. A provider without hooks gets the kit checked after the session.
export async function runSession({
  cwd,
  promptText,
  model,
  effort,
  resume,
  sessionId,
  settingsFile,
  budgetUsd,
  timeoutMin,
  label,
  task,
  lane,
  branch,
}) {
  const hooks = ctx.PROVIDER.capabilities.hooks;
  // A CLI without sub-agents follows the agent files itself.
  const note = ctx.PROVIDER.capabilities.subagents ? '' : `\n\n${ctx.fragment('provider-note')}`;
  const inv = ctx.PROVIDER.invocation({
    promptText: promptText + note,
    model,
    effort,
    resume,
    sessionId: ctx.PROVIDER.capabilities.sessionId ? sessionId : undefined,
    settingsFile: hooks ? settingsFile : undefined,
    budgetUsd,
    addDirs: ctx.BE ? [ctx.BE] : [],
  });
  const sid = sessionId || resume || randomUUID();
  ctx.RUN_SESSIONS.add(sid); // [records]
  // [events] The emit-event hook reads these to append session-level events itself.
  const emitKinds = [
    ctx.factory.events?.emit_tool_calls && 'tool_calls',
    ctx.factory.events?.emit_file_io && 'file_io',
    ctx.factory.events?.emit_git && 'git',
  ].filter(Boolean);
  const env = {
    ...process.env,
    FACTORY_RUN_ID: ctx.runId,
    FACTORY_SESSION_ID: sid,
    FACTORY_PARENT_ID: ctx.runId,
    FACTORY_EVENTS_CURRENT: ctx.eventsCurrent,
    FACTORY_EVENTS_LEDGER: ctx.eventsLedger,
    FACTORY_EMIT: emitKinds.join(','),
    FACTORY_TASK: task || '',
    FACTORY_LANE: lane || '',
    FACTORY_TASK_BRANCH: branch || '',
    FACTORY_SKIP_PRECOMMIT_TESTS: '1',
    ...(ctx.SIGN ? gitEnv(ctx.TASK_ID) : {}), // [signing] task commits: the policy's author and key
    FACTORY_PROJECT_ROOT: ctx.FE,
    FACTORY_SECONDARY_ROOT: ctx.BE || '',
    FACTORY_REPO_PRIMARY: ctx.P,
    FACTORY_REPO_SECONDARY: ctx.S || '',
    FACTORY_BASE_BRANCH: ctx.MAIN,
    FACTORY_LOOP_DATA: ctx.DATA,
    FACTORY_TARGET_BASE: ctx.TARGET_BASE || '', // [target-base] lint-new and bash-guard read it
  };
  delete env.CLAUDECODE;
  delete env.TYPESAFE_API_KEY; // [decisions] the key never reaches the sessions
  // New session: known total = 0, so a session that died without JSON and is resumed
  // later counts all its cost (never counted before). A --resume without a recorded
  // total is a session predating the tracking: the baseline stays unknown.
  if (!resume && ctx.state.sessionTotals[sid] === undefined) {
    ctx.state.sessionTotals[sid] = 0;
    ctx.saveState();
  }
  const started = Date.now();
  // [events] session.start fires before the spawn; session.end fires on close.
  ctx.emit(
    'session.start',
    {
      role: label,
      provider: ctx.PROVIDER.id,
      model: ctx.PROVIDER.model(model),
      effort: effort || null,
      resume: !!resume,
      task: task || null,
      lane: lane || null,
    },
    { sessionId: sid }
  );
  let refsBefore = {};
  try {
    refsBefore = ctx.snapshotRemoteRefs();
  } catch {
    /* never break the driver */
  }
  // [session-guard] no hooks: remember the kit as it is, to put it back after the session
  let kitBefore = null;
  if (!hooks) {
    try {
      kitBefore = snapshotKit(ctx.kitRepos(), ctx.DRIVER_OWNED);
    } catch {
      /* never break the driver */
    }
  }
  // [lanes] Task reference: minutes checked live; cost only at the end (the CLI reports
  // the cost only on exit).
  const meter = ctx.METER;
  const { code, out, err, timedOut } = await spawnSession({
    command: inv.command,
    stdin: inv.stdin,
    cwd,
    env,
    timeoutMin,
    tick: meter ? { ms: 30_000, fn: () => ctx.checkReference(meter, (Date.now() - started) / 60_000, sid) } : null,
    onChild: (c) => (ctx.current = c),
  });
  ctx.sweepOrphans(started, label);
  ctx.reportPushes(refsBefore, label);
  if (kitBefore) ctx.guardKit(kitBefore, label);
  const parsed = ctx.PROVIDER.parse({ stdout: out, stderr: err, code });
  const json = parsed.json;
  const result = parsed.result;
  // The cost is the session's running total (restored on resume): only the delta counts.
  const costTotal = parsed.costTotal;
  const costKey = parsed.sessionId ?? sid;
  const { cost, baselineUnknown } = costDelta({ costTotal, costKey, resume, totals: ctx.state.sessionTotals });
  ctx.runSpent += cost;
  ctx.state.spentUsd += cost;
  ctx.saveState();
  const minutes = ((Date.now() - started) / 60_000).toFixed(1);
  if (meter) {
    meter.usd += cost;
    meter.minutes += Number(minutes);
    meter.sessions += 1;
    ctx.persistMeter(meter);
    ctx.checkReference(meter, 0, parsed.sessionId ?? sid);
  }
  // [events] session.end + budget warnings.
  const stopInfo = ctx.PROVIDER.classify({ parsed, code, stdout: out, stderr: err });
  ctx.emit(
    'session.end',
    {
      status: code === 0 ? 'COMPLETED' : 'FAILED',
      cost: costTotal,
      costDelta: cost,
      ...(baselineUnknown ? { costBaseline: 'unknown' } : {}),
      minutes: Number(minutes),
      exitCode: code,
      timedOut,
      capHit: stopInfo.capHit,
      usageLimited: stopInfo.usageLimited,
      tokensIn: parsed.tokensIn,
      tokensOut: parsed.tokensOut,
    },
    { sessionId: parsed.sessionId ?? sid }
  );
  if (
    ctx.cfg.caps.runBudgetUsd &&
    ctx.runSpent >= ctx.cfg.caps.runBudgetUsd * 0.8 &&
    ctx.runSpent < ctx.cfg.caps.runBudgetUsd
  ) {
    ctx.emit('budget.warn', {
      scope: 'run',
      spent: ctx.runSpent,
      cap: ctx.cfg.caps.runBudgetUsd,
    });
  }
  ctx.journal(
    `[${label}] exit=${code} cost=$${cost.toFixed(3)} total=$${costTotal.toFixed(3)} min=${minutes} session=${parsed.sessionId ?? sessionId ?? resume ?? '?'}${timedOut ? ' TIMEOUT' : ''}`
  );
  return {
    code,
    json,
    result,
    cost,
    costTotal,
    timedOut,
    sessionId: parsed.sessionId ?? sessionId ?? resume ?? (ctx.PROVIDER.capabilities.sessionId ? undefined : sid),
    ...stopInfo,
    stderr: err,
  };
}

// Retries the same session while the account usage limit is in force. The resume
// prompt depends on the session kind (spec.resumePrompt): task sessions must end
// with LOOP-RESULT, Sr. PE sessions with LOOP-PLAN or LOOP-DECISION.
// The wait is the reset time the CLI prints ("resets 8:10pm (America/Cayenne)") plus
// 90 s, or usageLimitPollMinutes when no reset time is found. Waits accumulate per
// call; past usageLimitMaxWaitMinutes the result carries usageExceeded and the
// caller parks the task.
export async function runWithUsageRecovery(spec) {
  const resumePrompt = spec.resumePrompt || 'task-resume-limit';
  const maxWaitMs = (ctx.cfg.usageLimitMaxWaitMinutes ?? 480) * 60_000;
  let waitedMs = 0;
  let r = await runSession(spec);
  while (r.usageLimited) {
    ctx.emit('budget.warn', {
      scope: 'account',
      kind: 'usage_limit',
      label: spec.label,
    }); // [events]
    const reset = parseUsageReset(`${r.result}\n${r.stderr}`);
    const until = reset
      ? new Date(reset.until.getTime() + 90_000)
      : new Date(Date.now() + ctx.cfg.usageLimitPollMinutes * 60_000);
    const waitMs = Math.max(0, until.getTime() - Date.now());
    if (waitedMs + waitMs > maxWaitMs) {
      ctx.journal(
        `[${spec.label}] usage limit; next wait (until ${until.toISOString()}) would exceed usageLimitMaxWaitMinutes=${ctx.cfg.usageLimitMaxWaitMinutes ?? 480}; giving up`
      );
      return { ...r, usageExceeded: true };
    }
    const label = reset
      ? reset.label
      : `${ctx.cfg.usageLimitPollMinutes} min poll (no reset time in the CLI text)`;
    ctx.emit('run.paused', {
      reason: 'usage_limit',
      label: spec.label,
      until: until.toISOString(),
      resetLabel: label,
    }); // [events]
    ctx.journal(
      `[${spec.label}] usage limit; sleeping until ${label}, local ${until.toTimeString().slice(0, 5)}`
    );
    await ctx.sleep(waitMs);
    waitedMs += waitMs;
    ctx.emit('run.resumed', { reason: 'usage_limit', label: spec.label }); // [events]
    // A CLI that cannot resume starts the session again with the original prompt.
    r = await runSession(
      ctx.PROVIDER.capabilities.resume
        ? { ...spec, resume: r.sessionId, sessionId: undefined, promptText: ctx.prompt(resumePrompt) }
        : { ...spec, sessionId: randomUUID() }
    );
  }
  return r;
}

// Per-session hook settings (Claude Code). A provider without hooks gets none: the read
// scope stays a prompt rule and the kit is checked after the session (guardKit).
export function writeSessionSettings(taskId, allow) {
  if (!ctx.PROVIDER.sessionSettings) return null;
  const allowAbs = [...ctx.cfg.alwaysAllow, ...allow].map((p) => resolve(ctx.FE, p).replace(/\\/g, '/'));
  return ctx.PROVIDER.sessionSettings({ stateDir: ctx.stateDir, hooksDir: join(ctx.here, 'hooks'), taskId, allowAbs });
}

export function publishRunRecords(quiet = false) {
  if (!ctx.PROJECT || !['commit', 'push'].includes(ctx.RECORDS.publish)) return;
  try {
    const relOf = (abs) => ctx.posixPath(relative(ctx.FE, abs));
    const files = [];
    for (const dir of new Set([ctx.journalDir, ctx.eventsLedgerDir]))
      if (existsSync(dir))
        for (const f of readdirSync(dir))
          if (/\.(md|ndjson)$|\.seal\.json$/.test(f)) files.push({ path: relOf(join(dir, f)), abs: join(dir, f) });
    if (existsSync(ctx.statsPath)) files.push({ path: relOf(ctx.statsPath), abs: ctx.statsPath });
    if (ctx.PROVIDER.capabilities.transcripts && ['calls', 'full'].includes(ctx.RECORDS.transcripts)) {
      const out = join(ctx.stateDir, 'sessions-export');
      mkdirSync(out, { recursive: true });
      for (const sid of ctx.RUN_SESSIONS) {
        let tree = null;
        try {
          tree = readSession(ctx.PROJECT, sid, { output: ctx.RECORDS.transcripts === 'full' });
        } catch {
          /* unreadable transcript: skipped */
        }
        if (!tree) continue;
        const abs = join(out, `${sid}.json`);
        writeFileSync(abs, JSON.stringify({ runId: ctx.runId, exportedAt: new Date().toISOString(), tree }));
        files.push({ path: `.patternflow-ai-factory/loop/sessions/${sid}.json`, abs });
      }
    }
    const r = publishRecords({ root: ctx.FE, files, branch: ctx.RECORDS.branch, remote: ctx.RECORDS.remote, push: ctx.RECORDS.publish === 'push', message: `records: ${ctx.runId}`, identity: ctx.KIT_ID });
    const line = `${r.status}${r.detail ? ` (${r.detail})` : ''}`;
    if (!quiet && r.status !== 'unchanged' && line !== ctx.RECORDS_LAST) {
      ctx.RECORDS_LAST = line;
      ctx.emit('records.published', { status: r.status, branch: ctx.RECORDS.branch, files: files.length, detail: r.detail ?? null }); // [events]
      ctx.journal(`[records] ${ctx.RECORDS.branch}: ${line}`);
    }
  } catch {
    /* never break the driver */
  }
}

// ---- Sr. Principal Engineer session -----------------------------------------------
// ---- pt-BR: Sessão do Sr. Principal Engineer --------------------------------------
export async function srpe(promptText, label) {
  const first = !ctx.state.srpeSessionId;
  const r = await runWithUsageRecovery({
    cwd: ctx.FE,
    promptText,
    model: ctx.cfg.models.srpe,
    effort: ctx.cfg.models.srpeEffort,
    label: `srpe:${label}`,
    resume: first ? undefined : ctx.state.srpeSessionId,
    sessionId: first ? randomUUID() : undefined,
    budgetUsd: ctx.cfg.caps.srpeBudgetUsd,
    timeoutMin: 90,
    resumePrompt: 'srpe-resume-limit',
  });
  if (r.sessionId && !ctx.state.srpeSessionId) {
    ctx.state.srpeSessionId = r.sessionId;
    ctx.saveState();
  }
  if (r.usageExceeded)
    throw new Error(
      `${ctx.SRPE.label} (${label}): usage limit exceeded max wait; rerun the driver later`
    );
  return r;
}

export async function ensureSrpe() {
  if (ctx.state.srpeSessionId) return;
  ctx.journal(`bootstrapping the ${ctx.SRPE.label} session`);
  const r = await srpe(ctx.prompt('srpe-bootstrap'), 'bootstrap');
  if (!/READY/.test(r.result))
    throw new Error(
      `${ctx.SRPE.label} bootstrap did not answer READY:\n${r.result}\n${r.stderr}`
    );
}
