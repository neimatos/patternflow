// The lane gate: opening it with its report, waiting for and checking the owner's
// answer (dashboard, gate-answer or terminal), and running a task once it passes.
// Moved out of run.mjs: what it needs of the run (state, config, other parts) comes through
// `ctx`, bound once by the driver (bindRun), so every read sees the current value.
// pt-BR: O lane gate: abrir o gate com o seu relatório, esperar e conferir a resposta do dono
// (dashboard, gate-answer ou terminal) e rodar a tarefa depois que ela passa.
// Saiu do run.mjs: o que ele precisa da execução (estado, config, outras partes) chega por
// `ctx`, ligado uma vez pelo driver (bindRun), então toda leitura vê o valor atual.
import { spawn } from 'node:child_process';
import { gateInOwnerLanguage, originalOf } from '../lib/i18n.mjs';
import { closeGate, gatePaths, readGateAnswer, writeGate } from '../decisions/gate.mjs';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import * as laneRouter from '../decisions/lane-router.mjs';
import { LANES } from './registry.mjs';
import { createInterface } from 'node:readline';

/** @type {any} */
let ctx = null;
/** @param {any} c the driver's context: getters (and setters) over its run state */
export const bindRun = (c) => {
  ctx = c;
};

export function winMessage(text) {
  if (process.platform !== 'win32') return;
  try {
    spawn('msg', ['*', '/TIME:0', text], {
      windowsHide: true,
      stdio: 'ignore',
    }).on('error', () => {});
  } catch {
    /* best effort */
  }
}

// Opens the gate: pending case (module reading kept), report, state, event,
// journal section and notice to the owner. The run then waits in place (passLaneGate).
// [i18n] The lane gate report in the owner's language too (i18n.outputs: gate).
export async function withOwnerCopy(gate, task) {
  await ctx.ownerCopy('gate', (run) => gateInOwnerLanguage(ctx.FE, ctx.I18N, gatePaths(ctx.gatesDir, task, 'lane').report, run));
  return gate;
}

export function openLaneGate(plan, r, input, d, reason, shadow) {
  const t = (ctx.state.tasks[plan.task] ||= { attempts: 0, sessions: {} });
  const openedAt = ctx.now();
  const paths = gatePaths(ctx.gatesDir, plan.task, 'lane');
  const showModule = reason === 'closed-unsure' || shadow.show;
  const agreement = laneRouter.agreementSummary(ctx.LR); // before this gate's pending case
  let caseFile = null;
  try {
    caseFile = laneRouter.openCase(input, d, {
      runId: ctx.runId,
      openedAt,
      gateReason: reason,
      shownToOwner: showModule && d.ok,
      config: ctx.LR,
    });
  } catch (e) {
    ctx.journal(
      `[lane-router] ${plan.task}: could not write the pending case (${e.message})`
    );
  }
  const md = laneRouter.gateReport(
    {
      ...input,
      runId: ctx.runId,
      openedAt,
      gateSource: ctx.LANE_GATE.source,
      gateReason: reason,
      showModule,
      shadow,
      answerPath: ctx.feRel(paths.answer),
      casePath: caseFile ? ctx.feRel(caseFile) : null,
      agreement,
    },
    d,
    laneRouter.answerTemplate(plan.task, r.lane)
  );
  // [i18n] The owner's own words next to the English entry the agents read.
  const own = ctx.I18N ? originalOf(ctx.FE, plan.task) : null;
  writeGate(ctx.gatesDir, plan.task, 'lane', own ? `${md}\n## Original (${ctx.I18N.language})\n\nThe task as you wrote it; check that the English entry above means the same.\n\n${own}` : md);
  t.gate = {
    kind: 'lane',
    status: 'pending',
    reason,
    openedAt,
    runId: ctx.runId,
    file: paths.report,
    answer: paths.answer,
    case: caseFile,
    proposal: ctx.routedForState(r),
  };
  ctx.saveState();
  ctx.emit('gate.hit', {
    gate: 'lane',
    task: plan.task,
    file: paths.report,
    answer: paths.answer,
    reason,
    proposed: r.lane,
    shadow: showModule,
    module: showModule && d.ok ? laneRouter.brief(d) : null,
  }); // [events]
  appendFileSync(
    ctx.journalPath,
    `\n### LANE GATE for the owner: ${plan.task}\n${md}\n\n`
  );
  return paths;
}

// Reads and validates an owner answer. {} = no new answer; { rejected } = invalid
// answer (the gate stays pending); { routed } = gate passed, calibrated and closed.
export async function resolveLaneGate(taskId, rejectedStamp) {
  const t = ctx.state.tasks[taskId];
  const got = readGateAnswer(ctx.gatesDir, taskId, 'lane');
  if (got.missing || got.stamp === rejectedStamp) return {};
  const reject = (reason) => ({ rejected: true, reason, stamp: got.stamp });
  if (got.error) return reject(got.error);
  const a = got.answer;
  if (a.task !== taskId) return reject(`task must be ${taskId}`);
  if (!LANES.includes(a.lane))
    return reject(`lane must be one of ${LANES.join(', ')}`);
  if (!String(a.reasoning || '').trim()) return reject('reasoning is required');
  const issues = laneRouter.answerIssues(a, ctx.LR);
  if (issues.length)
    return reject(`calibration fields: ${issues.slice(0, 4).join('; ')}`);
  let routed;
  if (a.lane === 'pattern') {
    const x = ctx.laneFromPlan(
      {
        ...t.plan,
        lane: 'pattern',
        exemplar: a.exemplar ?? t.plan.exemplar,
        units: a.units ?? t.plan.units,
        delta: a.delta ?? t.plan.delta,
      },
      ctx.loadRegistry()
    );
    if (x.routed?.lane !== 'pattern')
      return reject(
        `pattern does not resolve: ${x.issue || x.routed?.rationale || 'unknown'}`
      );
    routed = x.routed;
  } else
    routed = {
      ...ctx.routedFromState(t.gate.proposal),
      lane: a.lane,
      exemplar: a.lane === 'novel' ? null : t.gate.proposal.exemplar,
    };
  const reasoning = String(a.reasoning).trim();
  routed = {
    ...routed,
    source: 'owner',
    rationale: `owner at lane gate: ${reasoning.split(/\r?\n/)[0]}`,
  };
  const cal = await laneRouter
    .calibrate(
      { task: taskId, runId: ctx.runId, gate: t.gate, answer: a },
      { emit: ctx.emit, journal: ctx.journal, mode: 'calibration', config: ctx.LR }
    )
    .catch((e) => ({ ok: false, reason: e.message }));
  if (!cal.ok)
    ctx.journal(
      `[lane-router] ${taskId}: calibration skipped (${cal.reason}); the owner's lane stands`
    );
  try {
    // Line right below the "- lane:" block (and its sub-bullets); without a block, at the end.
    const pf = ctx.planFile(taskId);
    const [head, ...rest] = reasoning.split(/\r?\n/);
    const note = [
      `- lane decided at gate: ${a.lane} by owner - ${head}`,
      ...rest.filter((l) => l.trim()).map((l) => `  ${l.trim()}`),
    ].join('\n');
    const lines = readFileSync(pf, 'utf8').split(/\r?\n/);
    const at = lines.findIndex((l) => /^-\s*lane:/.test(l));
    if (at < 0) appendFileSync(pf, `\n${note}\n`);
    else {
      let end = at + 1;
      while (end < lines.length && /^\s+\S/.test(lines[end])) end++;
      lines.splice(end, 0, note);
      writeFileSync(pf, lines.join('\n'));
    }
  } catch {
    /* plan missing: the journal records it */
  }
  ctx.emit('gate.passed', {
    gate: 'lane',
    task: taskId,
    lane: a.lane,
    by: 'owner',
    storeVersion: cal.version ?? null,
  }); // [events]
  ctx.emit('router.classified', {
    task: taskId,
    lane: routed.lane,
    confidence: null,
    exemplar: routed.exemplar ?? null,
    delta: routed.delta ?? null,
    standards: routed.standards ?? [],
    rationale: routed.rationale,
    source: 'owner',
    units: ctx.unitsBrief(routed.units),
  }); // [events]
  ctx.journal(`[owner] ${taskId} -> ${routed.lane} at the lane gate (${reasoning.split(/\r?\n/)[0]})`);
  closeGate(ctx.gatesDir, taskId, 'lane');
  return { routed };
}

// Pending gate: the run pauses in place and checks the answer file every
// decisions.laneRouter.gatePollSeconds. Honours pause/resume, skip and kill from the
// control channel; without --lane-gate-timeout it waits indefinitely. Returns { routed } (gate
// passed), { skipped } or { stop } (timeout or kill: the gate stays pending).
export async function passLaneGate(taskId) {
  const paths = gatePaths(ctx.gatesDir, taskId, 'lane');
  const pollMs = Math.max(1, Number(ctx.LR.gatePollSeconds) || 15) * 1000;
  const deadline = ctx.LANE_GATE_TIMEOUT_MIN
    ? Date.now() + ctx.LANE_GATE_TIMEOUT_MIN * 60_000
    : null;
  const line = `LANE GATE ${taskId}: the run is waiting for the owner. Read ${ctx.feRel(paths.report)} and write your answer to ${paths.answer.replace(/\\/g, '/')} (checked every ${pollMs / 1000}s${deadline ? `, timeout ${ctx.LANE_GATE_TIMEOUT_MIN} min` : ', no timeout'}).`;
  console.log(`\n${line}\n`);
  ctx.journal(line);
  // Interactive terminal: the gate opens right here, in the owner's console.
  const useConsole =
    !ctx.LANE_GATE_EXIT && ctx.LR.gateConsole !== false && !!process.stdin.isTTY;
  let con = useConsole ? consoleGate(taskId, paths) : null;
  if (!useConsole && !ctx.LANE_GATE_EXIT)
    winMessage(
      `${ctx.PROJECT.name} loop: lane gate for ${taskId}. Read ${ctx.feRel(paths.report)} and write ${ctx.feRel(paths.answer)}; the run waits for it.`
    );
  ctx.emit('run.paused', {
    reason: 'lane_gate',
    task: taskId,
    file: paths.report,
    answer: paths.answer,
  }); // [events]
  let rejectedStamp = null;
  let userPaused = false;
  ctx.GATE_WAIT = taskId;
  try {
    for (;;) {
      ctx.drainControl();
      if (ctx.ABORT_GATE_WAIT) {
        ctx.ABORT_GATE_WAIT = false;
        notifyLaneGate(taskId, 'wait ended by a kill control command');
        return { stop: true };
      }
      if (ctx.SKIP_TASK === taskId) {
        ctx.SKIP_TASK = null;
        const t = ctx.state.tasks[taskId];
        delete t.plan;
        delete t.routed;
        delete t.gate;
        ctx.saveState();
        closeGate(ctx.gatesDir, taskId, 'lane');
        ctx.emit('run.resumed', { reason: 'lane_gate', task: taskId, skipped: true }); // [events]
        ctx.journal(
          `skipped ${taskId} at its lane gate by control command; ${ctx.BASE} may still carry ${ctx.SRPE.the}'s plan and registry edits for it`
        );
        return { skipped: true };
      }
      if (ctx.PAUSED) {
        if (!userPaused) {
          ctx.emit('run.paused', { reason: 'user' }); // [events]
          ctx.journal('paused by control command during the lane gate wait');
          userPaused = true;
        }
        await ctx.sleep(Math.min(pollMs, 5000));
        continue;
      }
      if (userPaused) {
        ctx.emit('run.resumed', {}); // [events]
        ctx.journal('resumed');
        userPaused = false;
      }
      const res = await resolveLaneGate(taskId, rejectedStamp);
      if (res.routed) {
        ctx.emit('run.resumed', { reason: 'lane_gate', task: taskId }); // [events]
        if (con) console.log(`LANE GATE ${taskId}: running on ${res.routed.lane}.\n`);
        return { routed: res.routed };
      }
      if (res.rejected) {
        rejectedStamp = res.stamp;
        // Console answer refused: shows the reason and asks again.
        if (con?.finished) {
          console.log(`Answer rejected: ${res.reason}`);
          con.close();
          con = consoleGate(taskId, paths, true);
        }
        ctx.journal(
          `[lane gate] ${taskId}: answer rejected: ${res.reason}; edit ${ctx.feRel(paths.answer)} (still waiting)`
        );
      }
      if (ctx.LANE_GATE_EXIT) {
        exitAtLaneGate(taskId, paths, res.rejected ? res.reason : null);
        return { stop: true };
      }
      if (deadline && Date.now() >= deadline) {
        notifyLaneGate(
          taskId,
          `no valid answer within ${ctx.LANE_GATE_TIMEOUT_MIN} min`
        );
        return { stop: true };
      }
      await ctx.sleep(pollMs);
    }
  } finally {
    ctx.GATE_WAIT = null;
    con?.close();
  }
}

// Gate in the owner's console: shows the report in the driver's terminal and reads the decision.
// "Confirmed" accepts the Sr. PE's lane; any other text is the owner's reasoning
// (up to an empty line), followed by the lane to run. The answer becomes the same
// .answer.json the polling already validates; a hand-written file still counts.
export function consoleGate(taskId, paths, again = false) {
  const t = ctx.state.tasks[taskId];
  const proposed = t.gate?.proposal?.lane || 'novel';
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  rl.on('SIGINT', () => {
    rl.close();
    process.kill(process.pid, 'SIGINT');
  });
  const box = { finished: false, closed: false, close: () => {} };
  box.close = () => {
    if (box.closed) return;
    box.closed = true;
    rl.close();
  };
  // Line queue: a pasted block arrives at once and no line is lost.
  const queue = [];
  let waiter = null;
  rl.on('line', (l) => {
    if (waiter) {
      const w = waiter;
      waiter = null;
      w.res(l);
    } else queue.push(l);
  });
  rl.on('close', () => {
    box.closed = true;
    waiter?.rej(new Error('closed'));
    waiter = null;
  });
  const ask = (text) => {
    process.stdout.write(text);
    if (queue.length) return Promise.resolve(queue.shift());
    if (box.closed) return Promise.reject(new Error('closed'));
    return new Promise((res, rej) => (waiter = { res, rej }));
  };
  (async () => {
    if (again) return ask0();
    let report = '';
    try {
      report = readFileSync(paths.report, 'utf8');
    } catch {
      report = `(report ${ctx.feRel(paths.report)} not found)`;
    }
    console.log(`\n${'='.repeat(72)}\n${report}\n${'='.repeat(72)}`);
    return ask0();
  })().catch(() => {
    /* console closed: the gate continues through the file */
  });
  async function ask0() {
    for (;;) {
      const first = (
        await ask(
          `\nLANE GATE ${taskId}: ${ctx.SRPE.the} chose ${proposed}. Type "Confirmed" to run it on ${proposed}, or write your considerations (end with an empty line):\n> `
        )
      ).trim();
      if (!first) continue;
      let lane = proposed;
      let reasoning = 'Confirmed by the owner at the lane gate';
      if (!/^confirm(ed)?\.?$/i.test(first)) {
        const lines = [first];
        for (;;) {
          const l = await ask('> ');
          if (!l.trim()) break;
          lines.push(l.trimEnd());
        }
        reasoning = lines.join('\n');
        lane = '';
        while (!LANES.includes(lane))
          lane = (await ask(`Lane to execute (${LANES.join(' | ')}): `))
            .trim()
            .toLowerCase();
      }
      writeFileSync(
        paths.answer,
        JSON.stringify(
          {
            ...laneRouter.answerTemplate(taskId, lane),
            task: taskId,
            lane,
            reasoning,
          },
          null,
          2
        ) + '\n'
      );
      box.finished = true;
      console.log(`Answer written (${lane}); checking it...`);
      return;
    }
  }
  return box;
}

// Cloud: ends the run with the gate pending and prints the report for the session that
// orchestrates the loop to show the owner in the chat; the answer comes through gate-answer.mjs and the
// next run resumes the gate.
export function exitAtLaneGate(taskId, paths, rejected) {
  let report = '';
  try {
    report = readFileSync(paths.report, 'utf8');
  } catch {
    report = `(report ${ctx.feRel(paths.report)} not found)`;
  }
  const proposed = ctx.state.tasks[taskId]?.gate?.proposal?.lane || 'novel';
  console.log(
    [
      '',
      `LANE GATE PENDING ${taskId} (${ctx.SRPE.label} lane: ${proposed})`,
      ...(rejected ? [`previous answer rejected: ${rejected}`] : []),
      '----- gate report -----',
      report.trimEnd(),
      '----- end of gate report -----',
      'Show the report to the owner and wait for the reply. Then, from the primary repo root:',
      `  "Confirmed"   -> patternflow gate-answer ${taskId} confirmed`,
      `  other lane    -> patternflow gate-answer ${taskId} <mechanical|pattern|novel> --reasoning "<owner's considerations, verbatim>"`,
      'and rerun the loop; it resolves this gate first.',
      '',
    ].join('\n')
  );
  ctx.emit('run.stopped', { reason: `lane gate pending: ${taskId}`, by: 'driver' }); // [events]
  ctx.journal(
    `LANE GATE ${taskId}: stopping with the gate pending for the owner's answer in chat${rejected ? ` (previous answer rejected: ${rejected})` : ''}`
  );
}

// Run ended with the gate pending (timeout or kill); the next run resumes the wait.
export function notifyLaneGate(taskId, why) {
  const text = `${ctx.PROJECT.name} loop: lane gate for ${taskId} still pending (${why}). Write .patternflow-ai-factory/loop/gates/${taskId}.lane.answer.json and rerun the driver; it resumes the wait and continues on your lane.`;
  ctx.emit('run.stopped', { reason: `lane gate pending: ${taskId}`, by: 'driver' }); // [events]
  ctx.journal(`LANE GATE ${taskId}: ${why}; stopping with the gate pending`);
  console.log('\n' + text + '\n');
  winMessage(text);
}

// {{lane_feedback}} block of srpe-plan: the last gates resolved by the owner.
export function laneFeedbackBlock() {
  try {
    return laneRouter.laneFeedback(ctx.LR.laneFeedbackCases ?? 10, ctx.LR);
  } catch {
    return 'none yet';
  }
}

// Gate passed: records the owner's routing and runs the task in this same run.
export async function runGatedTask(taskId, routed) {
  const g = ctx.state.tasks[taskId];
  g.routed = ctx.routedForState(routed);
  delete g.gate;
  ctx.saveState();
  await ctx.executeTask(g.plan, routed);
}
