// Publishing a finished task or subtask, the merges subtasks wait on, and the
// lane statistics of each outcome.
// Moved out of run.mjs: what it needs of the run (state, config, other parts) comes through
// `ctx`, bound once by the driver (bindRun), so every read sees the current value.
// pt-BR: A publicação de uma tarefa ou subtarefa concluída, os merges que as subtarefas
// esperam e as estatísticas da lane para cada resultado.
// Saiu do run.mjs: o que ele precisa da execução (estado, config, outras partes) chega por
// `ctx`, ligado uma vez pelo driver (bindRun), então toda leitura vê o valor atual.
import { currentBranch, git } from './git.mjs';
import { ciConfig, ciLabels } from '../lib/ci-tiers.mjs';
import { execFileSync } from 'node:child_process';
import { publishBaseFor } from '../lib/target-base.mjs';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { pendingMerges, publishedBranches, publishedInBase } from '../lib/pr-per-subtask.mjs';
import { addFallback, addSample, loadStats, saveStats } from '../lib/lane-stats.mjs';

/** @type {any} */
let ctx = null;
/** @param {any} c the driver's context: getters (and setters) over its run state */
export const bindRun = (c) => {
  ctx = c;
};

// [publish] In the cloud (FACTORY_PUBLISH_TASK set by cloud/loop.sh) each completed
// task becomes its own branch on origin/<base> (origin/<base> with
// --target-base-branch), without stacking, and the single record PR (TODO/DONE, journal,
// always onto the base branch) is redone; the session opens the PRs from
// .patternflow-ai-factory/state/pending-prs/ and tells the owner to merge.
// Root of a repo named in a publisher record: its id, its folder name or its origin name.
export function publishedRoot(repo) {
  if (!ctx.BE) return ctx.FE;
  const origin = git(ctx.BE, ['config', '--get', 'remote.origin.url']).out || '';
  const names = [ctx.S, ctx.BE.split(/[\\/]/).pop(), origin.replace(/\.git$/, '').split(/[\\/:]/).pop()];
  return names.includes(repo) ? ctx.BE : ctx.FE;
}

// [ci] What the publisher puts on the pull request: the labels of the Sr. PE's CI tier.
export function ciEnv(ci) {
  if (!ci) return {};
  return {
    FACTORY_CI_TIER: String(ci.tier),
    FACTORY_CI_WORKSPACES: ci.workspaces.join(','),
    FACTORY_CI_LABELS: ciLabels(ci, ciConfig(ctx.factory)).join(','),
    FACTORY_CI_REASON: ci.reason || '',
  };
}

export function publishTask(taskId) {
  const script = process.env.FACTORY_PUBLISH_TASK;
  if (!script) return;
  // [publish-base] the base registered by the task outranks this run's flag
  const taskBase = publishBaseFor(ctx.state.tasks[taskId]?.base, ctx.TARGET_BASE);
  const env = { ...ctx.PUBLISH_ENV, FACTORY_TARGET_BASE: taskBase, ...ciEnv(ctx.state.tasks[taskId]?.ci) };
  // [target-push] Milestone on develop-<name>: no task branch and no PR per task. The
  // publisher redoes the task's commits on origin/<base> without the kit records
  // (TODO, DONE, active, plans, journals, calibration, lane stats) and pushes them straight to
  // origin/<base>, fast-forward only. The records go in the record PR, to the base branch. With
  // --pr-per-subtask the task follows the old flow.
  const direct = taskBase && !ctx.state.tasks[taskId]?.prPerSubtask;
  for (const args of direct ? [['--push-direct', taskId], ['--bookkeeping']] : [[taskId], ['--bookkeeping']]) {
    let out = '';
    try {
      out = execFileSync('python3', [script, ...args], {
        cwd: ctx.FE,
        encoding: 'utf8',
        env,
      });
    } catch (e) {
      out = `${e.stdout || ''}${e.stderr || ''}failed: ${e.message}`;
    }
    for (const line of out.split('\n').filter(Boolean)) ctx.journal(`[publish] ${line}`);
  }
  ctx.emit('task.published', { task: taskId }); // [events]
}

// [pr-per-subtask] Publishes the subtask that finished as its own branch on
// origin/<base> (the publisher script <subtask ID>, without the record PR) and records the
// published commit of each repo, which the next subtask waits to see in
// origin/<base>. Returns the run's stop reason.
export function publishSubtask(t, key) {
  const script = process.env.FACTORY_PUBLISH_TASK;
  if (!script)
    return `${key} committed on its branch; no publisher configured (FACTORY_PUBLISH_TASK), open its PR by hand, merge it, then rerun`;
  let out = '';
  try {
    out = execFileSync('python3', [script, key], {
      cwd: ctx.FE,
      encoding: 'utf8',
      env: { ...ctx.PUBLISH_ENV, ...ciEnv(t.ci) },
    });
  } catch (e) {
    out = `${e.stdout || ''}${e.stderr || ''}failed: ${e.message}`;
  }
  for (const line of out.split('\n').filter(Boolean)) ctx.journal(`[publish] ${line}`);
  let record = null;
  try {
    record = JSON.parse(
      readFileSync(join(ctx.FE, '.patternflow-ai-factory/state/pending-prs', `${key}.json`), 'utf8')
    );
  } catch {
    /* no record: handled below */
  }
  const pub = publishedBranches(record);
  if (!pub.ok) return `${key} not published (${pub.reason}); fix and rerun`;
  const published = {};
  for (const [repo, branch] of Object.entries(pub.branches)) {
    const root = publishedRoot(repo);
    git(root, ['fetch', '-q', 'origin', branch]);
    published[repo] = { branch, sha: git(root, ['rev-parse', 'FETCH_HEAD']).out };
  }
  t.sessions[key] = { ...t.sessions[key], published, publishedAt: ctx.now() };
  ctx.saveState();
  ctx.emit('task.published', { task: key, subtask: true }); // [events]
  return `${key} published (${Object.values(published)
    .map((p) => p.branch)
    .join(', ')}); merge its PRs, then rerun`;
}

// [pr-per-subtask] Before a subtask: the previous published ones must be in
// origin/<base> (origin/<base> with --target-base-branch). Once the merge is confirmed, the local base branch
// goes back to origin/<base> (the previous session merged its own branch locally)
// so the new subtask is born from the integrated base. The target base is not reset: its
// local commits include the records, which go to the base branch and do not exist in
// origin/<base>. Returns the wait reason, or null to continue.
export function awaitSubtaskMerges(t, subtasks, st) {
  const waiting = pendingMerges(subtasks, t.sessions, st);
  if (!waiting.length) return null;
  for (const [, root] of ctx.REPO_PAIRS)
    git(root, ['fetch', '-q', 'origin', `+refs/heads/${ctx.BASE}:refs/remotes/origin/${ctx.BASE}`]);
  for (const id of waiting) {
    for (const [repo, p] of Object.entries(t.sessions[id].published)) {
      const root = publishedRoot(repo);
      if (!publishedInBase(git, root, p.sha, `origin/${ctx.BASE}`))
        return `${id} is not merged yet (${repo} ${p.branch}); merge its PR, then rerun`;
    }
    t.sessions[id].mergedAt = ctx.now();
    ctx.journal(`[pr-per-subtask] ${id} is on origin/${ctx.BASE}`);
  }
  ctx.saveState();
  for (const [repo, root] of ctx.REPO_PAIRS) {
    if (currentBranch(root) !== ctx.BASE) {
      const r = ctx.gitSwitch(root, ['checkout', ctx.BASE]);
      if (!r.ok) return `${repo}: git checkout ${ctx.BASE} failed: ${r.err}`;
    }
    if (ctx.TARGET_BASE) {
      ctx.journal(`[pr-per-subtask] ${repo}: ${ctx.BASE} keeps its local commits (records live on ${ctx.MAIN})`);
      continue;
    }
    // The run's journal, which sessions track on the local base branch, would block the reset:
    // the current content stays in memory, the journal goes back to HEAD and is rewritten later.
    const jdir = relative(root, ctx.journalDir).replace(/\\/g, '/');
    const saved = jdir.startsWith('..')
      ? []
      : git(root, ['status', '--porcelain', '--untracked-files=all', '--', jdir])
          .out.split(/\r?\n/)
          .filter(Boolean)
          .map((l) => l.slice(3))
          .filter((f) => existsSync(join(root, f)))
          .map((f) => [f, readFileSync(join(root, f))]);
    if (saved.length) git(root, ['checkout', '-q', 'HEAD', '--', jdir]);
    const r = git(root, ['reset', '-q', '--keep', `origin/${ctx.MAIN}`]);
    for (const [f, body] of saved) writeFileSync(join(root, f), body);
    if (!r.ok) return `${repo}: could not move ${ctx.MAIN} to origin/${ctx.MAIN}: ${r.err}`;
    ctx.journal(`[pr-per-subtask] ${repo}: ${ctx.MAIN} reset to origin/${ctx.MAIN}`);
  }
  return null;
}

// [lanes] Only a task completed in its own lane feeds the average; a lane that fell
// into novel becomes a record in `fallbacks` (visible, outside the average).
export function recordLaneOutcome(taskId, routedLane, shape, meter, outcome, t) {
  try {
    const stats = loadStats(ctx.statsPath);
    const base = { task: taskId, kind: shape.kind, repos: shape.repos, runId: ctx.runId };
    if (meter.fallback) {
      const stop = t.sessions[`${taskId}@${routedLane}`]?.stop ?? null;
      addFallback(stats, {
        ...base,
        from: routedLane,
        stop,
        laneUsd: meter.laneUsd,
        laneMinutes: meter.laneMinutes,
        totalUsd: meter.usd,
        totalMinutes: meter.minutes,
        outcome,
      });
      ctx.journal(
        `[reference] ${taskId}: ${routedLane} lane fell back to novel (stop ${stop}); lane $${(meter.laneUsd ?? 0).toFixed(2)}/${(meter.laneMinutes ?? 0).toFixed(1)} min, total $${meter.usd.toFixed(2)}/${meter.minutes.toFixed(1)} min, ${outcome}; recorded as a fallback, not a ${routedLane} sample`
      );
    } else if (outcome === 'done') {
      addSample(stats, {
        ...base,
        lane: routedLane,
        usd: meter.usd,
        minutes: meter.minutes,
        sessions: meter.sessions,
      });
      ctx.journal(
        `[reference] ${taskId}: ${routedLane} sample ${shape.kind}:${shape.repos} $${meter.usd.toFixed(2)}/${meter.minutes.toFixed(1)} min recorded`
      );
    } else return;
    saveStats(ctx.statsPath, stats);
  } catch (e) {
    ctx.journal(`[reference] could not record lane stats for ${taskId}: ${e.message}`);
  }
}
