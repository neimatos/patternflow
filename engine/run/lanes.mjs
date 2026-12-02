// The pattern and mechanical lane sessions, and the routing saved in the run state
// for a task in flight.
// Moved out of run.mjs: what it needs of the run (state, config, other parts) comes through
// `ctx`, bound once by the driver (bindRun), so every read sees the current value.
// pt-BR: As sessões das lanes pattern e mechanical, e o roteamento salvo no estado da execução
// para uma tarefa em andamento.
// Saiu do run.mjs: o que ele precisa da execução (estado, config, outras partes) chega por
// `ctx`, ligado uma vez pelo driver (bindRun), então toda leitura vê o valor atual.
import { randomUUID } from 'node:crypto';
import { extractBlock } from './text.mjs';
import { existsSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

/** @type {any} */
let ctx = null;
/** @param {any} c the driver's context: getters (and setters) over its run state */
export const bindRun = (c) => {
  ctx = c;
};

// ---- Lane sessions (pattern, mechanical) -------------------------------------------
// ---- pt-BR: Sessões de lane (pattern, mechanical) ----------------------------------
// [lanes] Seed of the lane reference (lanes.<lane>.reference_seed): only applies
// while lane-stats.json has no sample for the lane. Never a limit.
export function referenceSeed(lane) {
  const s = ctx.factory.lanes?.[lane]?.reference_seed || {};
  return { usd: s.usd ?? null, minutes: s.minutes ?? null };
}

export const scopedVerify = () =>
  ctx.factory.verify?.scoped?.template || `${ctx.LINT_NEW} .`;

// Fills <name>, <ctx> and any other <slot> the delta names as a string.
export function expandSlots(p, delta) {
  const name = delta.entity || delta.name || '<name>';
  // Tenant routes are /t/<name>; super routes have no prefix (/companies, /users).
  const route = String(delta.route || '');
  const ctx =
    delta.ctx || (route && !route.startsWith('/t/') ? 'super' : 'tenant');
  return String(p)
    .replace(/<name>/g, name)
    .replace(/<ctx>/g, ctx)
    .replace(/<(\w+)>/g, (m, k) =>
      typeof delta[k] === 'string' ? delta[k] : m
    );
}

// One lane session, one FAILED retry on the same session. Returns 'done' or
// 'fallback'; the caller runs the novel path on fallback. NEEDS_DECISION, BLOCKED and
// a cap hit fall back at once (LANES.md: a failed pattern task is re-classified novel).
// [lanes] No lane cap: the session runs under the same global caps as the novel path
// (loop.config.json caps); the lane reference only informs (checkReference).
export async function runLaneSession({
  plan,
  lane,
  model,
  effort,
  promptText,
  allow,
  repos,
  resumed = false,
}) {
  const taskId = plan.task;
  const t = (ctx.state.tasks[taskId] ||= { attempts: 0, sessions: {} });
  t.lane = lane;
  if (!resumed) t.laneAttempts = (t.laneAttempts || 0) + 1;
  ctx.saveState();
  ctx.emit('task.started', {
    task: taskId,
    attempt: t.laneAttempts,
    lane,
    pipeline: `lane:${lane}`,
    resumed,
    ...ctx.ciEvent(t),
  });
  const settingsFile = ctx.writeSessionSettings(taskId, allow);
  const key = `${taskId}@${lane}`;
  let text = promptText;
  let resume;
  const prev = t.sessions[key];
  if (resumed && prev?.sessionId && ctx.RESUMABLE.has(prev.status)) {
    // Driver restarted mid-session: continue the same session, no fresh start.
    resume = prev.sessionId;
    text =
      prev.status === 'RUNNING'
        ? ctx.prompt('task-resume-limit')
        : ctx.prompt('task-resume-failed', { task: taskId, summary: prev.summary });
  }
  for (let hop = 0; hop < 2; hop++) {
    const br = ctx.prepareBranches(t, plan, null, repos);
    if (!br.ok) {
      ctx.park(
        taskId,
        `branch checkout failed: ${br.reason}`,
        'fix the repo state by hand, then rerun'
      );
      return 'parked';
    }
    const sid = resume || randomUUID();
    ctx.markRunning(t, key, sid, { lane });
    const r = await ctx.runWithUsageRecovery({
      cwd: ctx.FE,
      promptText: text,
      model,
      effort,
      label: key,
      resume,
      sessionId: resume ? undefined : sid,
      settingsFile,
      budgetUsd: ctx.cfg.caps.taskBudgetUsd,
      timeoutMin: ctx.cfg.caps.taskTimeoutMinutes,
      task: taskId,
      lane,
      branch: br.names[ctx.P] || Object.values(br.names)[0],
    });
    const res = extractBlock(r.result, 'LOOP-RESULT');
    // stop and resultTail feed the "previous lane attempt" block of the fallback.
    t.sessions[key] = {
      ...t.sessions[key],
      sessionId: r.sessionId,
      status: res?.status || 'FAILED',
      summary: res?.summary || (r.timedOut ? 'timeout' : r.stderr.slice(-400)),
      stop: r.capHit
        ? 'cap'
        : r.timedOut
          ? 'timeout'
          : !res
            ? 'no-result'
            : String(res.status).toLowerCase().replace('_', '-'),
      resultTail: String(r.result || r.stderr || '').slice(-1500),
      lane,
      endedAt: ctx.now(),
    };
    ctx.saveState();
    ctx.journal(
      `[${key}] ${res?.status || 'NO-RESULT'} ${res?.phase || ''} ${res?.summary || ''} ${res?.commits?.length ? 'commits=' + res.commits.join(' | ') : ''}`
    );
    if (res?.status === 'DONE') return 'done';
    if (r.usageExceeded) {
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
        lane,
        action: 'fallback-novel',
      });
      return 'fallback';
    }
    if (res?.status === 'NEEDS_DECISION' || res?.status === 'BLOCKED') {
      if (res.escalation)
        ctx.emit('gate.hit', {
          task: taskId,
          gate: 'decision',
          escalation: res.escalation,
          lane,
        });
      return 'fallback';
    }
    if (hop === 1) return 'fallback';
    resume = r.sessionId;
    text = ctx.prompt('task-resume-failed', {
      task: taskId,
      summary: t.sessions[key].summary,
    });
  }
  return 'fallback';
}

// Pattern lane session. Builds the context block per unit (repo, registry key,
// exemplar, analogue, files with expanded slots, docs), secondary repo before
// the primary one, with each repo's verify. The allow-list adds exemplars,
// analogues, files, the plan's allow and the registry (the forming -> certified promotion
// happens when the session itself closes).
export async function runPatternTask(plan, routed, opts = {}) {
  const taskId = plan.task;
  const cfgLane = ctx.factory.lanes?.pattern || {};
  const delta = routed.delta || {};
  const units = (
    routed.units?.length
      ? routed.units
      : ctx.unitsFromEntry(routed.exemplar, routed.entry)
  ).filter((u) => u.entry);
  const repos = ctx.SIDE_IDS.filter((r) => units.some((u) => u.repo === r));
  const abs = (p) => resolve(ctx.FE, p).replace(/\\/g, '/');
  const registryRel = relative(
    ctx.FE,
    ctx.loadRegistry()?.path || resolve(ctx.FE, '.patternflow-ai-factory/templates/features.json')
  ).replace(/\\/g, '/');
  const built = units.map((u) => {
    const e = u.entry;
    const exemplars = ctx.perRepo(e, 'exemplar', u.repo).map((p) =>
      ctx.repoRel(u.repo, p)
    );
    const files = ctx.perRepo(e, 'files', u.repo).map((f) =>
      ctx.repoRel(u.repo, expandSlots(f, delta))
    );
    const shared =
      ctx.sideRepo(u.repo) === ctx.P && typeof e.reference_shared === 'string'
        ? e.reference_shared
        : null;
    const analogue = u.path ? ctx.repoRel(u.repo, u.path) : null;
    return { ...u, exemplars, files, shared, analogue };
  });
  const firstVerify = (repo) =>
    built
      .flatMap((u) => (u.repo === repo ? ctx.perRepo(u.entry, 'verify', repo) : []))
      .find(Boolean);
  // Verify per repo: the registry entry's own command, else the scoped template of the
  // factory config (`verify.scoped.template` for the primary repo, `secondary_repo.verify`
  // for the secondary one), always followed by the lint gate.
  const secVerify = ctx.factory.secondary_repo?.verify || {};
  const secDefault = [secVerify.build, secVerify.test_scoped, `${ctx.LINT_NEW} .`].filter(Boolean).join(' && ');
  const verifyOf = {};
  for (const r of repos)
    verifyOf[r] =
      ctx.sideRepo(r) === ctx.P
        ? routed.verify || firstVerify(r) || scopedVerify()
        : expandSlots(firstVerify(r) || secDefault, delta);
  const allow = [
    ...new Set(
      [
        ...built.flatMap((u) => [
          ...u.exemplars,
          u.shared,
          u.analogue,
          ...u.files,
        ]),
        ...(plan.allow || []),
        ...(ctx.factory.lanes?.pattern?.always_allow || []),
        registryRel,
        '.patternflow-ai-factory/docs/40-ux',
        '.patternflow-ai-factory/docs/50-standards',
        relative(ctx.FE, ctx.planFile(taskId)).replace(/\\/g, '/'),
        relative(ctx.FE, ctx.activeDir).replace(/\\/g, '/'),
      ].filter(Boolean)
    ),
  ];
  // [branches] Branches the driver checks out before the session (runLaneSession).
  const branchRepos = opts.repos || ctx.taskRepos(plan, routed);
  const names = ctx.branchNames(
    (ctx.state.tasks[taskId] ||= { attempts: 0, sessions: {} }),
    plan,
    null,
    branchRepos
  );
  const posix = (p) => p.replace(/\\/g, '/');
  const oneLine = (v) => String(v || '').replace(/\s+/g, ' ').trim();
  const unitBlock = (u) =>
    [
      `  - repo: ${u.repo}`,
      `    unit: ${oneLine(u.unit) || 'n/a'}`,
      `    match: ${u.match || 'lookup'}`,
      `    key: ${u.key}`,
      `    kind: ${u.entry.kind || 'n/a'}`,
      `    status: ${u.entry.status || 'n/a'}${u.entry.forming_task ? ` (forming_task ${u.entry.forming_task})` : ''}`,
      `    description: ${oneLine(u.entry.description)}`,
      '    exemplar:',
      ...(u.exemplars.length ? u.exemplars : ['none']).map(
        (p) => `      - ${p === 'none' ? p : abs(p)}`
      ),
      u.shared ? `    reference_shared: ${abs(u.shared)}` : null,
      u.analogue ? `    analogue: ${abs(u.analogue)}` : null,
      '    files:',
      ...(u.files.length ? u.files.map((f) => `      - ${abs(f)}`) : ['      - none listed; the plan names the targets']),
      Array.isArray(u.entry.slots) || (u.entry.slots && typeof u.entry.slots === 'object')
        ? `    slots: ${Array.isArray(u.entry.slots) ? u.entry.slots.join(', ') : Object.keys(u.entry.slots).join(', ')}`
        : null,
      Array.isArray(u.entry.docs) && u.entry.docs.length
        ? `    docs: ${u.entry.docs.join(' ; ')}`
        : null,
      u.entry.notes
        ? `    notes: ${[].concat(u.entry.notes).map(oneLine).join(' | ')}`
        : null,
    ].filter((l) => l !== null);
  const context = [
    '',
    '## Context (built by the driver)',
    '',
    `task: ${taskId}`,
    `plan: ${existsSync(ctx.planFile(taskId)) ? abs(ctx.planFile(taskId)) : 'none'}`,
    `active_dir: ${abs(ctx.activeDir)}`,
    `lane: pattern (max_files ${cfgLane.max_files ?? 15}; decided by ${routed.source || 'router'})`,
    `rationale: ${oneLine(routed.rationale) || 'n/a'}`,
    `primary_key: ${routed.exemplar}`,
    `registry: ${abs(registryRel)}`,
    `${ctx.HAS_AREAS ? 'areas' : 'repos'} (in order): ${repos.join(', ')}`,
    `branches (checked out by the driver; commit only here, never on ${ctx.NEVER_ON}):`,
    ...Object.entries(names).map(
      ([r, b]) => `  ${r} (${posix(ctx.repoRoot(r))}): ${b}`
    ),
    '',
    'units:',
    ...built.flatMap(unitBlock),
    '',
    'delta:',
    JSON.stringify(delta, null, 2),
    '',
    `standards: ${(routed.standards || []).join(' ; ') || 'none'}`,
    '',
    'verify:',
    ...repos.map((r) => (verifyOf[r] ? `  ${r} (cwd ${posix(ctx.sideRoot(r))}): ${verifyOf[r]}` : null)),
    '',
    `lint gate (before each commit, once per ${ctx.HAS_AREAS ? 'area' : 'repo'} you changed, unless its verify above already runs lint-new; judges only the lines this task changed):`,
    ...(ctx.HAS_AREAS
      ? [...new Set([...repos, ...branchRepos.filter((r) => r !== ctx.P)])]
      : branchRepos
    ).map((r) => `  ${r}: ${ctx.LINT_NEW} ${posix(ctx.sideRoot(r))}`),
    '',
    'conventions:',
    ...repos.map((r) => {
      const docs = [].concat(ctx.factory.conventions?.docs?.[r] || ctx.factory.conventions?.docs?.default || []);
      return `  ${r}: ${docs.length ? docs.join(', ') : '.patternflow-ai-factory/docs/50-standards/CODING-STANDARD.md, PATTERNS.md'}`;
    }),
    '',
    'allow_list (Read/Glob/Grep are confined to these paths plus the kit docs):',
    ...allow.map((a) => `  - ${abs(a)}`),
    '',
    'Your last message must end with the ```LOOP-RESULT fenced JSON block from UNATTENDED-L3.md section 4.',
  ]
    .filter((l) => l !== null)
    .join('\n');
  const promptText =
    ctx.fragment('_conventions') + // [target-base] the target base note, empty without the flag
    '\n' +
    readFileSync(cfgLane.prompt ? resolve(ctx.FE, cfgLane.prompt) : ctx.promptFile('pattern-task'), 'utf8') +
    '\n' +
    context;
  return runLaneSession({
    plan,
    lane: 'pattern',
    model: cfgLane.model || 'balanced',
    effort: cfgLane.effort || 'high',
    promptText,
    allow,
    repos: opts.repos || ctx.taskRepos(plan, routed),
    resumed: !!opts.resumed,
  });
}

export async function runMechanicalTask(plan, routed, opts = {}) {
  const taskId = plan.task;
  const cfgLane = ctx.factory.lanes?.mechanical || {};
  const allow = plan.allow || [];
  const promptText = ctx.prompt('mechanical-task', {
    task: taskId,
    todo_item: ctx.todoItem(taskId) || 'not found in TODO.md',
    plan: existsSync(ctx.planFile(taskId))
      ? ctx.planFile(taskId).replace(/\\/g, '/')
      : 'none',
    verify: routed.verify || scopedVerify(),
    branches: Object.entries(
      ctx.branchNames(
        (ctx.state.tasks[taskId] ||= { attempts: 0, sessions: {} }),
        plan,
        null,
        opts.repos || ctx.taskRepos(plan, routed)
      )
    )
      .map(([r, b]) => `${r} \`${b}\``)
      .join(', '),
    allow: [...ctx.cfg.alwaysAllow, ...allow]
      .map((a) => `- ${resolve(ctx.FE, a).replace(/\\/g, '/')}`)
      .join('\n'),
  });
  return runLaneSession({
    plan,
    lane: 'mechanical',
    model: cfgLane.model || 'fast',
    effort: cfgLane.effort || 'low',
    promptText,
    allow,
    repos: opts.repos || ctx.taskRepos(plan, routed),
    resumed: !!opts.resumed,
  });
}

// ---- Resume after a driver restart -------------------------------------------------
// ---- pt-BR: Retomada depois de um restart do driver --------------------------------
// A task is in flight when the state keeps its LOOP-PLAN and either one of its sessions
// is still RUNNING/FAILED/NO-RESULT or its active file exists. --task T-ID with a saved
// plan is also honoured. Returns { task, session } or null.
export function inFlightTask(forced) {
  const ids = forced ? [forced] : Object.keys(ctx.state.tasks);
  for (const id of ids) {
    const t = ctx.state.tasks[id];
    if (!t?.plan || t.gate?.status === 'pending') continue; // [decisions] a pending gate is not an in-flight task
    if (!ctx.taskRunsHere(id)) continue; // [task-base] bound to another base: this run does not resume it
    const session = Object.values(t.sessions || {}).find((s) =>
      ctx.RESUMABLE.has(s?.status)
    );
    const active = existsSync(join(ctx.activeDir, `${id}.md`));
    if (forced || session || active)
      return { task: id, session: session?.sessionId ?? null };
  }
  return null;
}

// Serialisable part of the routing result, saved in the state for resume.
// Registry entries stay out: routedFromState rereads them from the live registry.
export function routedForState(routed) {
  return {
    lane: routed.lane,
    source: routed.source ?? null,
    exemplar: routed.exemplar ?? null,
    units: ctx.unitsBrief(routed.units),
    delta: routed.delta ?? null,
    standards: routed.standards ?? [],
    verify: routed.verify ?? null,
    confidence: routed.confidence ?? null,
    rationale: routed.rationale ?? null,
  };
}

// Rebuilds the routing from the state; a pattern whose exemplar or unit key
// left the registry falls into novel. State saved before units existed
// gets one unit per repo of the exemplar's entry.
export function routedFromState(saved) {
  const routed = { ...(saved || { lane: 'novel' }) };
  if (routed.lane === 'pattern') {
    const registry = ctx.loadRegistry();
    routed.entry = ctx.registryEntry(registry, routed.exemplar);
    routed.units = routed.units?.length
      ? routed.units.map((u) => ({ ...u, entry: ctx.registryEntry(registry, u.key) }))
      : ctx.unitsFromEntry(routed.exemplar, routed.entry);
    if (!routed.entry || routed.units.some((u) => !u.entry))
      routed.lane = 'novel';
  }
  return routed;
}

// Lane of an in-flight task: the saved routing, else the lane of the plan itself
// (the driver stopped between saving the plan and routing), else novel. Never runs the router.
export function savedRouting(t) {
  if (t.routed) return t.routed;
  const fromPlan = ctx.laneFromPlan(t.plan, ctx.loadRegistry());
  return routedForState(fromPlan.routed || { lane: 'novel' });
}
