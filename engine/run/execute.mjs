// One task from plan to close: its lane, its sessions, verify, its outcome.
// Moved out of run.mjs: what it needs of the run (state, config, other parts) comes through
// `ctx`, bound once by the driver (bindRun), so every read sees the current value.
// pt-BR: Uma tarefa do plano ao fechamento: a lane, as sessões, o verify e o resultado.
// Saiu do run.mjs: o que ele precisa da execução (estado, config, outras partes) chega por
// `ctx`, ligado uma vez pelo driver (bindRun), então toda leitura vê o valor atual.
import { ciConfig, planCi } from '../lib/ci-tiers.mjs';
import { git } from './git.mjs';
import { normalizeSubtasks } from '../lib/subtasks.mjs';
import { checkCommits } from '../lib/signing.mjs';
import { doneHasEntry } from '../lib/adhoc.mjs';
import { loadStats, referenceFor, repoSet, taskKind } from '../lib/lane-stats.mjs';

/** @type {any} */
let ctx = null;
/** @param {any} c the driver's context: getters (and setters) over its run state */
export const bindRun = (c) => {
  ctx = c;
};

// Runs one planned and routed task to done/parked, novel fallback included.
// [lanes] The lane reference (lane-stats.json average for the task's shape, else the
// seed) is shown in task.picked and watched by checkReference; it never stops a
// session. [branches] Repos touched are fixed here; runTask/runLaneSession check out
// the task branch before every session, settleBranches decides where repos end.
export async function executeTask(plan, routed, opts = {}) {
  try {
    return await executeTaskInner(plan, routed, opts);
  } finally {
    ctx.publishRunRecords(); // [records]
  }
}

// [ci] The Sr. PE's CI tier for the task's pull request (docs/ci.md); without a valid one,
// the default tier, with the reason. Decided once per task, kept across resumes.
export function planTaskCi(plan, t) {
  if (t.ci) return;
  const ciCfg = ciConfig(ctx.factory);
  const checked = planCi(plan.ci, ciCfg);
  t.ci = checked.ok ? checked.ci : { tier: ciCfg.defaultTier, workspaces: [], reason: `default: ${checked.error}` };
  ctx.saveState();
  ctx.journal(`[ci] ${plan.task}: tier ${t.ci.tier}${t.ci.workspaces.length ? ` (${t.ci.workspaces.join(', ')})` : ''}: ${t.ci.reason || 'no reason given'}`);
}

export const ciEvent = (t) => (t.ci ? { ci: { tier: t.ci.tier, workspaces: t.ci.workspaces } } : {});

export async function executeTaskInner(plan, routed, { resumed = false } = {}) {
  let lane = routed.lane;
  const t = (ctx.state.tasks[plan.task] ||= { attempts: 0, sessions: {} });
  planTaskCi(plan, t);
  const repos = ctx.taskRepos(plan, routed);
  const shape = { kind: taskKind(routed), repos: repoSet(repos) };
  const reference = referenceFor(
    loadStats(ctx.statsPath),
    lane,
    shape,
    ctx.referenceSeed(lane)
  );
  ctx.emit('task.picked', {
    task: plan.task,
    lane,
    laneSource: routed.source ?? null,
    pipeline: plan.pipeline,
    resumed,
    repos,
    shape,
    reference,
    caps: { usd: ctx.cfg.caps.taskBudgetUsd, minutes: ctx.cfg.caps.taskTimeoutMinutes },
  }); // [events]
  ctx.journal(
    `[reference] ${plan.task} ${lane} ${shape.kind}:${shape.repos}: usd=${reference.usd ?? 'n/a'} minutes=${reference.minutes ?? 'n/a'} (${reference.basis}); informational, no lane cap`
  );
  // Meter restored from the state when the driver restarts mid-task.
  const saved = resumed ? t.meter || {} : {};
  const meter = (ctx.METER = {
    task: plan.task,
    lane,
    reference,
    fallback: !!(resumed && t.fallbackFrom),
    usd: saved.usd || 0,
    minutes: saved.minutes || 0,
    sessions: saved.sessions || 0,
    laneUsd: saved.laneUsd ?? null,
    laneMinutes: saved.laneMinutes ?? null,
    flags: {},
  });
  ctx.persistMeter(meter);
  let outcome;
  let attempt = null;
  try {
    if (lane === 'novel') outcome = await ctx.runTask(plan, { resumed, repos });
    else {
      // Resume after a fallback already started: straight to the novel path.
      const resumedFallback = resumed && t.fallbackFrom === lane;
      const laneOutcome = resumedFallback
        ? 'fallback'
        : lane === 'pattern'
          ? await ctx.runPatternTask(plan, routed, { resumed, repos })
          : await ctx.runMechanicalTask(plan, routed, { resumed, repos });
      if (laneOutcome === 'done' || laneOutcome === 'parked')
        outcome = laneOutcome;
      else {
        if (!resumedFallback) {
          attempt = ctx.captureLaneAttempt(plan.task, lane, repos, t);
          const ls = t.sessions[`${plan.task}@${lane}`];
          if (ls) ls.status = 'FALLBACK'; // not resumable: the novel session takes over
          t.fallbackFrom = lane;
          meter.laneUsd = meter.usd;
          meter.laneMinutes = meter.minutes;
          meter.fallback = true;
          ctx.persistMeter(meter);
          ctx.emit('router.fallback', {
            task: plan.task,
            reason: 'lane-failed',
            stop: attempt.stop,
            previousAttempt: attempt.brief,
          }); // [events]
          ctx.journal(
            `[${lane}] ${plan.task} did not finish in its lane (stop: ${attempt.stop}); running the novel path with the lane's work as its starting point: ${Object.entries(
              attempt.brief
            )
              .map(
                ([r, b]) =>
                  `${r} on ${b.branch}, ${b.changed} uncommitted, ${b.commits} commit(s) ahead of ${ctx.BASE}`
              )
              .join('; ')}`
          );
        }
        lane = 'novel';
        outcome = await ctx.runTask(plan, {
          resumed: resumedFallback,
          repos,
          previousAttempt: attempt,
        });
      }
    }
  } finally {
    ctx.METER = null;
  }
  t.lane = lane;
  // [close] Without the entry in the base's DONE the task is not closed, whatever status
  // the sessions gave. The last session goes back to PARTIAL so the next run asks for closing.
  if (outcome === 'done') {
    const doneText = git(ctx.FE, ['show', `${ctx.BASE}:.patternflow-ai-factory/docs/20-tasks/DONE.md`]).out;
    if (!doneHasEntry(doneText, plan.task)) {
      outcome = 'parked';
      const subs = normalizeSubtasks(plan.task, plan.subtasks || []);
      const lastKey = subs.length ? subs[subs.length - 1].id : plan.task;
      if (t.sessions?.[lastKey]) {
        t.sessions[lastKey].status = 'PARTIAL';
        delete t.sessions[lastKey].closeAsked;
      }
      ctx.park(
        plan.task,
        `reported done, but DONE.md on ${ctx.BASE} has no entry for ${plan.task}: the task close did not run`,
        'rerun the task: its last session is asked to close it'
      );
    }
  }
  // [signing] Every commit of the task follows the `task` policy: signed with its key (unless
  // the policy signs nothing) and ending with its lines; otherwise the task is parked.
  if (outcome === 'done' && ctx.SIGN) {
    const bad = [];
    for (const [repo, b] of Object.entries(t.branchBase || {})) {
      const root = repo === ctx.P ? ctx.FE : ctx.BE;
      if (!root || !b?.sha || !b.branch) continue;
      for (const c of checkCommits(root, `${b.sha}..${b.branch}`, { key: ctx.TASK_ID.key, signed: ctx.SIGN.kinds.task.sign !== 'none', lines: ctx.TASK_LINES }))
        bad.push(`${repo} ${c.sha.slice(0, 7)}: ${c.problem}`);
    }
    if (bad.length) {
      outcome = 'parked';
      ctx.emit('violation', { task: plan.task, kind: 'signing', detail: bad.slice(0, 10).join('; ') }); // [events]
      ctx.park(plan.task, `commits outside the task signing policy: ${bad.slice(0, 5).join('; ')}${bad.length > 5 ? ` (+${bad.length - 5})` : ''}`, 'fix them on the task branch (git rebase --exec "git commit --amend --no-edit -S" re-signs; the message lines are in signing.kinds.task), then rerun');
    }
  }
  // The task ended: forget the plan unless a session was left RUNNING on purpose
  // (usage limit exceeded max wait), which the next run resumes.
  const leftRunning = Object.values(t.sessions || {}).some(
    (s) => s?.status === 'RUNNING'
  );
  let leftOn = null;
  if (!leftRunning && outcome !== 'waiting') {
    leftOn = ctx.settleBranches(plan.task, t, repos, outcome);
    ctx.recordLaneOutcome(plan.task, routed.lane, shape, meter, outcome, t);
    delete t.plan;
    delete t.routed;
    delete t.meter;
    delete t.fallbackFrom;
    delete t.prPerSubtask;
  }
  ctx.saveState();
  const endKind =
    outcome === 'done'
      ? 'task.completed'
      : outcome === 'waiting'
        ? 'task.waiting'
        : 'task.parked';
  ctx.emit(endKind, {
    task: plan.task,
    status: outcome,
    lane,
    fallbackFrom: routed.lane !== lane ? routed.lane : null,
    usd: Number(meter.usd.toFixed(3)),
    minutes: Number(meter.minutes.toFixed(1)),
    leftOn,
  }); // [events]
  if (outcome === 'done') ctx.runTasksDone += 1;
  ctx.journal(`task ${plan.task}: ${outcome}`);
  if (outcome === 'done') ctx.publishTask(plan.task);
  return outcome;
}
