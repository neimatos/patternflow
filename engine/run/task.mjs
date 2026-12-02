// The pipeline session of a task (novel lane), with its subtasks and resumes.
// Moved out of run.mjs: what it needs of the run (state, config, other parts) comes through
// `ctx`, bound once by the driver (bindRun), so every read sees the current value.
// pt-BR: A sessão de pipeline de uma tarefa (lane novel), com as suas subtarefas e retomadas.
// Saiu do run.mjs: o que ele precisa da execução (estado, config, outras partes) chega por
// `ctx`, ligado uma vez pelo driver (bindRun), então toda leitura vê o valor atual.
import { randomUUID } from 'node:crypto';
import { extractBlock } from './text.mjs';
import { git } from './git.mjs';

/** @type {any} */
let ctx = null;
/** @param {any} c the driver's context: getters (and setters) over its run state */
export const bindRun = (c) => {
  ctx = c;
};

// resumed: the driver restarted with this task in flight; attempts are not counted
// and an interrupted (RUNNING) session continues with the resume-limit prompt.
// repos: repos the task touches (branch discipline). previousAttempt: snapshot
// of the failed lane session, appended to the prompt of the first novel session.
export async function runTask(
  plan,
  { resumed = false, repos = ctx.taskRepos(plan, null), previousAttempt = null } = {}
) {
  const taskId = plan.task;
  const t = (ctx.state.tasks[taskId] ||= { attempts: 0, sessions: {} });
  if (!resumed) t.attempts += 1;
  ctx.saveState();
  ctx.emit('task.started', {
    task: taskId,
    attempt: t.attempts,
    pipeline: plan.pipeline,
    resumed,
    ...ctx.ciEvent(t),
  }); // [events]
  if (t.attempts > ctx.cfg.maxAttemptsPerTask) {
    ctx.park(
      taskId,
      `attempted ${t.attempts - 1} times`,
      'inspect the active file and journal'
    );
    return 'parked';
  }
  const subtasks = plan.subtasks?.length
    ? plan.subtasks
    : [{ id: null, scope: 'whole task' }];
  const settingsFile = ctx.writeSessionSettings(taskId, plan.allow || []);
  const escalationsSeen = new Set();

  const lastSt = subtasks[subtasks.length - 1];
  for (const st of subtasks) {
    const key = st.id || taskId;
    // [close] The last subtask closes the task: PARTIAL on it does not end it, it asks for closing.
    const isLast = st === lastSt;
    if (
      t.sessions[key]?.status === 'DONE' ||
      (t.sessions[key]?.status === 'PARTIAL' && !isLast)
    )
      continue;
    if (t.prPerSubtask && st.id) {
      const wait = ctx.awaitSubtaskMerges(t, subtasks, st);
      if (wait) {
        ctx.STOP_RUN = wait;
        ctx.journal(`PR PER SUBTASK WAITING ${taskId}: ${wait}`);
        return 'waiting';
      }
    }
    let sessionId = t.sessions[key]?.sessionId;
    // [branches] Names saved before the prompt: task-start cites them.
    const names = ctx.branchNames(t, plan, st.id ? st : null, repos);
    const branchList = Object.entries(names)
      .map(([r, b]) => `${r} \`${b}\``)
      .join(', ');
    let text;
    if (isLast && sessionId && t.sessions[key]?.status === 'PARTIAL')
      // Previous run: the last subtask stopped at PARTIAL and the task was left unclosed.
      text = ctx.prompt('task-close', { task: taskId, subtask: key });
    else if (sessionId && t.sessions[key]?.status === 'RUNNING')
      // Interrupted by a driver restart, not failed: continue where it stopped.
      text = ctx.prompt('task-resume-limit');
    else if (sessionId)
      text = ctx.prompt('task-resume-failed', {
        task: taskId,
        summary: t.sessions[key]?.summary || 'session ended without a result',
      });
    else
      text =
        ctx.prompt('task-start', {
          task: taskId,
          pipeline: plan.pipeline,
          subtask: st.id || 'none',
          scope: st.scope || '',
          branches: branchList,
          subtask_note: !st.id
            ? ''
            : isLast
              ? ` This is the last subtask (${subtasks.length} of ${subtasks.length}): after its checkpoint, close the whole task as the pipeline's closing phases define (the DONE entry, the removal from TODO, the active file archived, the merge) and report DONE; PARTIAL is not a valid result for the last subtask.`
              : ` This is subtask ${subtasks.indexOf(st) + 1} of ${subtasks.length}: stop at its checkpoint with status PARTIAL; the last subtask closes the task.`,
        }) + (previousAttempt ? `\n\n${previousAttempt.text}` : '');
    let resume = sessionId;

    for (let hop = 0; hop < 12; hop++) {
      const br = ctx.prepareBranches(t, plan, st.id ? st : null, repos);
      if (!br.ok) {
        ctx.park(
          taskId,
          `branch checkout failed: ${br.reason}`,
          'fix the repo state by hand, then rerun'
        );
        return 'parked';
      }
      if (!resume) sessionId = randomUUID();
      ctx.markRunning(t, key, resume || sessionId);
      const r = await ctx.runWithUsageRecovery({
        cwd: ctx.FE,
        promptText: text,
        model: ctx.cfg.models.task,
        effort: ctx.cfg.models.taskEffort,
        label: `${key}`,
        resume,
        sessionId: resume ? undefined : sessionId,
        settingsFile,
        budgetUsd: ctx.cfg.caps.taskBudgetUsd,
        timeoutMin: ctx.cfg.caps.taskTimeoutMinutes,
        task: taskId,
        lane: 'novel',
        branch: br.names[ctx.P] || Object.values(br.names)[0],
      });
      const res = extractBlock(r.result, 'LOOP-RESULT');
      // Keep the retry flags (capHits, noResult, failed) across hops.
      t.sessions[key] = {
        ...t.sessions[key],
        sessionId: r.sessionId,
        status: res?.status || 'FAILED',
        summary:
          res?.summary || (r.timedOut ? 'timeout' : r.stderr.slice(-400)),
        endedAt: ctx.now(),
      };
      ctx.saveState();
      ctx.journal(
        `[${key}] ${res?.status || 'NO-RESULT'} ${res?.phase || ''} ${res?.summary || ''} ${res?.commits?.length ? 'commits=' + res.commits.join(' | ') : ''}`
      );

      if (r.usageExceeded) {
        // Left RUNNING on purpose: the next driver run resumes this session.
        t.sessions[key].status = 'RUNNING';
        ctx.saveState();
        ctx.park(
          taskId,
          'usage limit exceeded max wait',
          'rerun the driver after the account limit resets; the session resumes'
        );
        return 'parked';
      }
      if (r.capHit) {
        ctx.emit('budget.exceeded', {
          scope: 'task',
          task: taskId,
          session: r.sessionId,
          action: 'resume-then-park',
        }); // [events]
        if (t.sessions[key].capHits) {
          ctx.park(
            taskId,
            'session cap hit twice',
            'raise caps.taskBudgetUsd or split the task'
          );
          return 'parked';
        }
        t.sessions[key].capHits = 1;
        ctx.saveState();
        resume = r.sessionId;
        text = ctx.prompt('task-resume-limit');
        continue;
      }
      if (!res) {
        if (t.sessions[key].noResult) {
          ctx.park(
            taskId,
            'two sessions ended without LOOP-RESULT',
            'read the transcript; likely a stuck verify'
          );
          return 'parked';
        }
        t.sessions[key].noResult = 1;
        ctx.saveState();
        resume = r.sessionId;
        text = ctx.prompt('task-resume-failed', {
          task: taskId,
          summary: t.sessions[key].summary,
        });
        continue;
      }
      if (res.status === 'DONE') return 'done';
      if (res.status === 'PARTIAL') {
        // [branches] The next subtask is born from the base: without a merge it does not see this one.
        for (const [repo, b] of Object.entries(br.names))
          if (!git(ctx.repoRoot(repo), ['merge-base', '--is-ancestor', b, ctx.BASE]).ok)
            ctx.journal(
              `[branch] ${key} ${repo}: PARTIAL but ${b} is not merged into ${ctx.BASE}; the next subtask branches from ${ctx.BASE} without it`
            );
        if (t.prPerSubtask && st.id && st !== subtasks[subtasks.length - 1]) {
          ctx.STOP_RUN = ctx.publishSubtask(t, key);
          ctx.journal(`PR PER SUBTASK ${taskId}: ${ctx.STOP_RUN}`);
          return 'waiting';
        }
        if (isLast) {
          // [close] One chance to close, in the same session; PARTIAL again parks the task.
          if (t.sessions[key].closeAsked) {
            ctx.park(
              taskId,
              `the last subtask ${key} stopped at PARTIAL twice; the task close (DONE entry, TODO removal) did not run`,
              'rerun the task: its last session is asked to close it again'
            );
            return 'parked';
          }
          t.sessions[key].closeAsked = 1;
          ctx.saveState();
          ctx.journal(`[close] ${key} is the last subtask and stopped at PARTIAL; asking it to close ${taskId}`);
          resume = r.sessionId;
          text = ctx.prompt('task-close', { task: taskId, subtask: key });
          continue;
        }
        break;
      }
      if (res.status === 'BLOCKED') {
        ctx.park(taskId, res.summary, 'see active file');
        return 'parked';
      }
      if (res.status === 'NEEDS_DECISION') {
        const n = res.escalation;
        if (escalationsSeen.has(n)) {
          ctx.park(
            taskId,
            `escalation ${n} raised twice`,
            'the decision did not unblock the phase'
          );
          return 'parked';
        }
        escalationsSeen.add(n);
        ctx.emit('gate.hit', { task: taskId, gate: 'decision', escalation: n }); // [events]
        const g = await ctx.srpe(
          ctx.prompt('srpe-gate', { task: taskId, escalation: n }),
          `gate:${taskId}#${n}`
        );
        const d = extractBlock(g.result, 'LOOP-DECISION');
        ctx.emit('decision.resolved', {
          task: taskId,
          escalation: n,
          status: d?.status ?? 'none',
          summary: d?.summary ?? '',
        }); // [events]
        ctx.journal(
          `[srpe] escalation ${n} -> ${d?.status || 'NO-DECISION'}: ${d?.summary || g.result.slice(-300)}`
        );
        if (!d || d.status === 'parked') {
          resume = r.sessionId;
          text = ctx.prompt('task-resume-parked', { escalation: n });
          continue;
        }
        resume = r.sessionId;
        text = ctx.prompt('task-resume-decided', { escalation: n });
        continue;
      }
      // FAILED
      if (t.sessions[key].failed) {
        ctx.park(taskId, `failed twice: ${res.summary}`, 'see active file');
        return 'parked';
      }
      t.sessions[key].failed = 1;
      ctx.saveState();
      resume = r.sessionId;
      text = ctx.prompt('task-resume-failed', {
        task: taskId,
        summary: res.summary,
      });
      continue;
    }
  }
  return 'done';
}
