// What the Sr. PE plans with and what the driver does with a plan: the registry,
// the TODO entry, the standards, the lane routing and the decision module.
// Moved out of run.mjs: what it needs of the run (state, config, other parts) comes through
// `ctx`, bound once by the driver (bindRun), so every read sees the current value.
// pt-BR: Com o que o Sr. PE planeja e o que o driver faz com um plano: o registry, a entrada
// do TODO, os padrões, o roteamento por lane e o módulo de decisão.
// Saiu do run.mjs: o que ele precisa da execução (estado, config, outras partes) chega por
// `ctx`, ligado uma vez pelo driver (bindRun), então toda leitura vê o valor atual.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { readRegistry } from '../lib/project.mjs';
import { join, resolve } from 'node:path';
import { ineligibleTasks, runsOnBase } from '../lib/task-base.mjs';
import { firstJsonObject, tree as listTree } from './text.mjs';
import { randomUUID } from 'node:crypto';
import { LANES } from './registry.mjs';
import { loadStats, repoSet, taskKind } from '../lib/lane-stats.mjs';
import * as laneRouter from '../decisions/lane-router.mjs';

/** @type {any} */
let ctx = null;
/** @param {any} c the driver's context: getters (and setters) over its run state */
export const bindRun = (c) => {
  ctx = c;
};

// ---- Router (LANES.md) --------------------------------------------------------------
// ---- pt-BR: Roteador (LANES.md) -----------------------------------------------------
export function loadRegistry() {
  try {
    const r = readRegistry(ctx.FE);
    if (!r) return null;
    return { path: r.path, raw: readFileSync(r.path, 'utf8'), entries: ctx.registryEntries(r.data) };
  } catch {
    return null;
  }
}

export const planFile = (taskId) =>
  join(ctx.FE, '.patternflow-ai-factory/docs/20-tasks/plans', `${taskId}.md`);

// The task's section of TODO.md: its heading through the next heading of any level.
export function todoItem(taskId) {
  let lines = [];
  try {
    lines = readFileSync(
      join(ctx.FE, '.patternflow-ai-factory/docs/20-tasks/TODO.md'),
      'utf8'
    ).split(/\r?\n/);
  } catch {
    return '';
  }
  const start = lines.findIndex(
    (l) => /^#+\s/.test(l) && l.includes(`[${taskId}]`)
  );
  if (start < 0) return '';
  let end = lines.findIndex((l, i) => i > start && /^#+\s/.test(l));
  if (end < 0) end = lines.length;
  return lines.slice(start, end).join('\n').trim();
}

// [task-base] A task bound to a develop-<name> (`branch:` field of the entry in the TODO, or in the
// active file when the TODO has become a pointer) only runs with the same --target-base-branch.
export const entryText = (taskId) => {
  const active = join(ctx.activeDir, `${taskId}.md`);
  return todoItem(taskId) + '\n' + (existsSync(active) ? readFileSync(active, 'utf8') : '');
};

export const taskRunsHere = (taskId) => runsOnBase(entryText(taskId), ctx.TARGET_BASE);

// Phrase of the Sr. PE prompt with the tasks this run ignores; empty when there are none.
export function ignoredNote() {
  let list = [];
  try {
    list = ineligibleTasks(readFileSync(join(ctx.FE, '.patternflow-ai-factory/docs/20-tasks/TODO.md'), 'utf8'), ctx.TARGET_BASE);
  } catch {
    /* no TODO: nothing to ignore */
  }
  if (!list.length) return '';
  return ` Not eligible in this run, whatever their priority: ${list.map((t) => `${t.id} (${t.bound})`).join(', ')}. Their entries are bound to a ${ctx.MAIN}-* branch and this run ${ctx.TARGET_BASE ? `has --target-base-branch ${ctx.TARGET_BASE}` : 'carries no --target-base-branch'}: never choose or plan them.`;
}

// Directory listing relative to the primary repo (engine/run/text.mjs).
export const tree = (root, depth) => listTree(root, depth, ctx.FE);

// Heading outline of router.standards_docs (files or directories of .md), one doc per
// block: the FE-relative path, then its markdown headings. Missing paths are flagged.
export function standardsIndex() {
  const docs = ctx.factory.router?.standards_docs || [];
  const files = [];
  for (const d of docs) {
    const p = resolve(ctx.FE, d);
    if (!existsSync(p)) {
      files.push({ rel: d, missing: true });
      continue;
    }
    if (statSync(p).isDirectory()) {
      for (const f of readdirSync(p).sort())
        if (f.endsWith('.md')) files.push({ rel: `${d}/${f}` });
    } else files.push({ rel: d });
  }
  return (
    files
      .map(({ rel, missing }) => {
        if (missing) return `${rel} (missing)`;
        const heads = readFileSync(resolve(ctx.FE, rel), 'utf8')
          .split(/\r?\n/)
          .filter((l) => /^#{1,6}\s/.test(l))
          .map((l) => l.trim());
        return [rel, ...heads].join('\n');
      })
      .join('\n\n') || 'none'
  );
}

export function recentLanes() {
  return (
    Object.entries(ctx.state.tasks)
      .slice(-5)
      .map(
        ([id, t]) =>
          `${id} lane=${t.lane || 'novel'} attempts=${t.attempts}${t.laneAttempts ? ` laneAttempts=${t.laneAttempts}` : ''}`
      )
      .join('\n') || 'none'
  );
}

// Units summarised for events and journal (without the registry entry).
export const unitsBrief = (units) =>
  (units || []).map(({ repo, unit, match, key, path }) => ({
    repo,
    unit: unit ?? null,
    match: match ?? null,
    key: key ?? null,
    path: path ?? null,
  }));

// Decides the planned task's lane. The Sr. PE's LOOP-PLAN carries the lane (LANES.md,
// "Who decides the lane"): the driver uses it directly and emits router.classified with
// source 'srpe'. The haiku router only runs when the plan carries no valid lane
// (source 'router'); --lane overrides both at execution (source 'cli'). Every
// non-pattern router outcome is explicit: router off, missing registry, no JSON,
// unknown lane or exemplar and confidence below the floor fall into novel with
// router.fallback.
export async function route(plan) {
  const taskId = plan.task;
  const novel = (reason) => {
    ctx.emit('router.fallback', { task: taskId, reason });
    ctx.journal(`[router] ${taskId} -> novel (${reason})`);
    return { lane: 'novel', source: 'router', reason };
  };
  const forced = ctx.opt('--lane');
  if (forced === 'novel' || forced === 'mechanical') {
    ctx.emit('router.classified', {
      task: taskId,
      lane: forced,
      confidence: 1,
      exemplar: null,
      delta: null,
      rationale: 'cli override',
      source: 'cli',
    });
    ctx.journal(`[router] ${taskId} -> ${forced} (cli override)`);
    return {
      lane: forced,
      source: 'cli',
      confidence: 1,
      rationale: 'cli override',
    };
  }
  const registry = loadRegistry();
  // [lanes] Lane from the Sr. PE's plan: no router session.
  const fromPlan = ctx.laneFromPlan(plan, registry, forced);
  if (fromPlan.routed) {
    let r = fromPlan.routed;
    let decision = null;
    if (forced) {
      r.source = 'cli';
      r.rationale = `cli override; ${r.rationale || 'plan keys'}`;
    } else {
      // [decisions] lane-router reads the proposal; a novel proposal may hold the task at the gate.
      const c = await consultLaneRouter(plan, r, registry);
      if (c.gate) return { lane: 'gate', task: taskId, gate: c.gate };
      r = c.routed;
      decision = c.brief;
    }
    ctx.emit('router.classified', {
      task: taskId,
      lane: r.lane,
      confidence: r.confidence,
      exemplar: r.exemplar ?? null,
      delta: r.delta ?? null,
      standards: r.standards,
      rationale: r.rationale,
      source: r.source,
      units: unitsBrief(r.units),
      ...(decision ? { decision } : {}),
    });
    ctx.journal(
      `[${r.source}] ${taskId} -> ${r.lane}${r.exemplar ? ` exemplar=${r.exemplar}` : ''} units=${(r.units || []).map((u) => `${u.repo || '?'}:${u.match || '?'}${u.key ? `:${u.key}` : ''}`).join(',') || 'none'} (${r.rationale || 'no rationale'})`
    );
    return r;
  }
  const planIssue = fromPlan.issue;
  ctx.journal(`[router] ${taskId}: ${planIssue}; the fallback router decides`);
  if (!ctx.factory.router?.enabled) return novel(`router disabled; ${planIssue}`);
  if (!registry) return novel('registry missing');
  const floor = ctx.factory.router.confidence_floor ?? 0.7;
  const promptText = ctx.interpolate(
    readFileSync(ctx.factory.router.prompt ? resolve(ctx.FE, ctx.factory.router.prompt) : ctx.promptFile('router'), 'utf8'),
    {
      task: taskId,
      todo_item: todoItem(taskId) || 'not found in TODO.md',
      plan: existsSync(planFile(taskId))
        ? readFileSync(planFile(taskId), 'utf8')
        : 'none',
      tree: [].concat(ctx.factory.router.tree || ctx.factory.paths?.features || [])
        .map((d) => tree(resolve(ctx.FE, d), 3))
        .join('\n'),
      registry: registry.raw,
      standards_index: standardsIndex(),
      recent: recentLanes(),
      confidence_floor: floor,
    }
  );
  const r = await ctx.runSession({
    cwd: ctx.FE,
    promptText,
    model: ctx.factory.router.model || 'fast',
    effort: ctx.factory.router.effort || 'low',
    label: `router:${taskId}`,
    sessionId: randomUUID(),
    budgetUsd: 0.25,
    timeoutMin: 5,
    task: taskId,
    lane: 'router',
  });
  const out = firstJsonObject(r.result);
  if (!out)
    return novel(
      r.usageLimited ? 'router usage-limited' : 'router returned no JSON'
    );
  const lane = forced || out.lane;
  if (!LANES.includes(lane)) return novel(`unknown lane ${out.lane}`);
  const confidence = Number(out.confidence) || 0;
  let entry = null;
  if (lane === 'pattern') {
    entry = ctx.registryEntry(registry, out.exemplar);
    if (!entry) return novel(`exemplar ${out.exemplar ?? 'none'} not in registry`);
  }
  if (lane !== 'novel' && !forced && confidence < floor)
    return novel(`confidence ${confidence} < ${floor}`);
  const standards = Array.isArray(out.standards) ? out.standards : [];
  const source = forced ? 'cli' : 'router';
  const units = lane === 'pattern' ? ctx.unitsFromEntry(out.exemplar, entry) : [];
  ctx.emit('router.classified', {
    task: taskId,
    lane,
    confidence,
    exemplar: out.exemplar ?? null,
    delta: out.delta ?? null,
    standards,
    rationale: out.rationale ?? '',
    source,
    planIssue,
  });
  ctx.journal(
    `[router] ${taskId} -> ${lane}${out.exemplar ? ` exemplar=${out.exemplar}` : ''} confidence=${confidence}${forced ? ' (cli override)' : ''}`
  );
  return {
    lane,
    source,
    confidence,
    exemplar: out.exemplar,
    entry,
    units,
    delta: out.delta || {},
    standards,
    verify: out.verify,
    rationale: out.rationale,
  };
}

// ---- Lane gate and lane-router (LANES.md "Lane gate and lane-router") ------------
// ---- pt-BR: Lane gate e lane-router (LANES.md, "Lane gate and lane-router") ------
// [decisions] lane-router input from the plan; laneFromPlan comes in as a closure
// so the module validates keys without inventing an exemplar.
export function laneInput(plan, r, registry) {
  const t = ctx.state.tasks[plan.task] || {};
  const shape = { kind: taskKind(r), repos: repoSet(ctx.taskRepos(plan, r)) };
  const st = loadStats(ctx.statsPath);
  const same = (x) => x.kind === shape.kind && x.repos === shape.repos;
  const fb = st.fallbacks.filter((f) => f.from === 'pattern' && same(f)).length;
  const ok = st.samples.filter((s) => s.lane === 'pattern' && same(s)).length;
  return {
    task: plan.task,
    todo: todoItem(plan.task),
    plan,
    proposed: r,
    planText: existsSync(planFile(plan.task))
      ? readFileSync(planFile(plan.task), 'utf8')
      : '',
    registry: registry?.entries || {},
    maxFiles: {
      pattern: ctx.factory.lanes?.pattern?.max_files ?? 15,
      mechanical: ctx.factory.lanes?.mechanical?.max_files ?? 30,
    },
    filesEstimate: Number.isInteger(plan.files_estimate)
      ? plan.files_estimate
      : null,
    midFlight: !!plan.lane_checks?.mid_flight,
    docOnly: plan.lane_checks?.doc_only ?? null,
    attempts: t.attempts || 0,
    history: {
      fallbackRate: fb + ok ? fb / (fb + ok) : 0,
      basis: `${shape.kind}:${shape.repos} ${ok} sample(s)/${fb} fallback(s)`,
    },
    canPattern: (units) => {
      const x = ctx.laneFromPlan({ ...plan, lane: 'pattern', units }, registry);
      return x.routed?.lane === 'pattern' && Object.keys(x.routed.delta).length
        ? x.routed
        : null;
    },
  };
}

// Queries the lane-router about the Sr. PE's lane. Open gate: every novel proposal
// waits for the owner (module in shadow mode). Closed gate: the module confirms or overrides;
// novel with escalate waits for the owner, unless decisions.laneRouter.allowUnattendedNovel.
// Any failure keeps the Sr. PE's lane (previous behaviour).
export async function consultLaneRouter(plan, r, registry) {
  try {
    const input = laneInput(plan, r, registry);
    const mode = ctx.LANE_GATE.open ? 'calibration' : 'autonomous';
    const shadow = laneRouter.shadowStatus(ctx.LR);
    // Open gate still in calibration: the module's reading is not shown to the owner.
    const conceal = ctx.LANE_GATE.open && r.lane === 'novel' && !shadow.show;
    const d = await laneRouter.decideLane(input, {
      emit: ctx.emit,
      journal: ctx.journal,
      mode,
      config: ctx.LR,
      conceal,
    });
    if (r.lane === 'novel') {
      // Module off: without a TypeSafe reading, every novel proposal waits for the owner.
      if (ctx.LR.enabled === false)
        return { gate: await ctx.withOwnerCopy(ctx.openLaneGate(plan, r, input, d, 'module-off', shadow), plan.task) };
      if (ctx.LANE_GATE.open)
        return { gate: await ctx.withOwnerCopy(ctx.openLaneGate(plan, r, input, d, 'flag-open', shadow), plan.task) };
      if (d.ok && d.escalate && ctx.LR.allowUnattendedNovel !== true)
        return {
          gate: await ctx.withOwnerCopy(ctx.openLaneGate(plan, r, input, d, 'closed-unsure', shadow), plan.task),
        };
    }
    const brief = d.ok && !conceal ? laneRouter.brief(d) : null;
    if (!d.ok || d.outcome !== 'override') return { routed: r, brief };
    const why = `lane-router override of srpe ${r.lane} (score ${d.patternScore.toFixed(2)}${d.vetoes.length ? `; ${d.vetoes.join('; ')}` : ''})`;
    if (d.lane === 'pattern')
      return {
        routed: { ...d.routed, source: 'lane-router', rationale: why },
        brief,
      };
    return {
      routed: {
        ...r,
        lane: 'novel',
        exemplar: null,
        source: 'lane-router',
        rationale: why,
      },
      brief,
    };
  } catch (e) {
    ctx.emit('decision.unavailable', {
      module: 'lane-router',
      task: plan.task,
      reason: 'invalid-request',
    });
    ctx.journal(
      `[lane-router] ${plan.task}: driver-side failure (${e.message}); srpe lane ${r.lane} stands`
    );
    return { routed: r, brief: null };
  }
}
