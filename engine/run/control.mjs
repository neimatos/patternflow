// Run control: the cost and time meter of a session, the lane's cost references,
// and the control commands the owner sends (pause, resume, kill, skip, retry, approve).
// Moved out of run.mjs: what it needs of the run (state, config, other parts) comes through
// `ctx`, bound once by the driver (bindRun), so every read sees the current value.
// pt-BR: Controle da execução: o medidor de custo e tempo de uma sessão, as referências de
// custo da lane e os comandos de controle que o dono envia (pause, resume, kill, skip,
// retry, approve).
// Saiu do run.mjs: o que ele precisa da execução (estado, config, outras partes) chega por
// `ctx`, ligado uma vez pelo driver (bindRun), então toda leitura vê o valor atual.
import { existsSync, readFileSync, readdirSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { killTree } from './processes.mjs';

/** @type {any} */
let ctx = null;
/** @param {any} c the driver's context: getters (and setters) over its run state */
export const bindRun = (c) => {
  ctx = c;
};

export function persistMeter(m) {
  const t = ctx.state.tasks[m.task];
  if (!t) return;
  t.meter = {
    usd: m.usd,
    minutes: m.minutes,
    sessions: m.sessions,
    laneUsd: m.laneUsd,
    laneMinutes: m.laneMinutes,
  };
  ctx.saveState();
}

// Warns once per metric when the task passes the reference; informational only.
export function checkReference(m, liveMinutes, session) {
  const ref = m.reference || {};
  const over = [
    ['minutes', m.minutes + liveMinutes, ref.minutes],
    ['usd', m.usd, ref.usd],
  ];
  for (const [metric, value, reference] of over) {
    if (!reference || m.flags[metric] || value <= reference) continue;
    m.flags[metric] = true;
    ctx.emit('budget.reference_exceeded', {
      task: m.task,
      lane: m.lane,
      fallback: m.fallback,
      metric,
      value: Number(value.toFixed(metric === 'usd' ? 3 : 1)),
      reference,
      basis: ref.basis,
      session,
    }); // [events]
    ctx.journal(
      `[reference] ${m.task} passed its ${m.lane} reference: ${metric} ${value.toFixed(metric === 'usd' ? 2 : 1)} > ${reference} (${ref.basis}); informational, the session continues`
    );
  }
}

// [control] Reads state/control/*.json, applies each command, deletes the file.
export function drainControl() {
  if (!existsSync(ctx.controlDir)) return;
  let files = [];
  try {
    files = readdirSync(ctx.controlDir)
      .filter((f) => f.endsWith('.json'))
      .sort();
  } catch {
    return;
  }
  for (const f of files) {
    const p = join(ctx.controlDir, f);
    let cmd;
    try {
      cmd = JSON.parse(readFileSync(p, 'utf8'));
    } catch (e) {
      ctx.emit('control.rejected', { file: f, reason: `parse: ${e.message}` });
      try {
        unlinkSync(p);
      } catch {
        /* fine */
      }
      continue;
    }
    ctx.emit('control.received', { cmd: cmd.cmd, args: cmd });
    try {
      switch (cmd.cmd) {
        case 'pause':
          ctx.PAUSED = true;
          ctx.emit('control.applied', { cmd: 'pause' });
          break;
        case 'resume':
          ctx.PAUSED = false;
          ctx.emit('control.applied', { cmd: 'resume' });
          break;
        case 'kill':
          if (ctx.current) {
            killTree(ctx.current.pid);
            ctx.emit('control.applied', { cmd: 'kill', pid: ctx.current.pid });
          } else if (ctx.GATE_WAIT) {
            // [decisions] With no live session, a kill during the gate wait ends the run;
            // the gate stays pending for the next run.
            ctx.ABORT_GATE_WAIT = true;
            ctx.emit('control.applied', { cmd: 'kill', gate: 'lane', task: ctx.GATE_WAIT });
          } else
            ctx.emit('control.rejected', {
              cmd: 'kill',
              reason: 'no active session',
            });
          break;
        case 'skip':
          ctx.SKIP_TASK = cmd.task;
          ctx.emit('control.applied', { cmd: 'skip', task: cmd.task });
          break;
        case 'retry':
          if (ctx.state.tasks[cmd.task]) {
            ctx.state.tasks[cmd.task].attempts = 0;
            ctx.saveState();
          }
          ctx.emit('control.applied', { cmd: 'retry', task: cmd.task });
          break;
        case 'set_cap':
          ctx.cfg.caps[cmd.key] = cmd.value;
          ctx.emit('control.applied', {
            cmd: 'set_cap',
            scope: cmd.scope,
            key: cmd.key,
            value: cmd.value,
          });
          break;
        case 'approve':
          ctx.state.milestones[cmd.milestone] = ctx.now();
          ctx.markMilestoneApproved(cmd.milestone, ctx.state.milestones[cmd.milestone]);
          ctx.state.doneArchivePending = cmd.milestone; // [done-archive]
          ctx.state.milestoneReached = null;
          ctx.saveState();
          ctx.emit('control.applied', { cmd: 'approve', milestone: cmd.milestone });
          break;
        case 'start_task':
          ctx.FORCED_TASK = cmd.task;
          ctx.emit('control.applied', { cmd: 'start_task', task: cmd.task });
          break;
        default:
          ctx.emit('control.rejected', { cmd: cmd.cmd, reason: 'unknown command' });
      }
    } catch (e) {
      ctx.emit('control.rejected', { cmd: cmd.cmd, reason: e.message });
    }
    try {
      unlinkSync(p);
    } catch {
      /* fine */
    }
  }
}
