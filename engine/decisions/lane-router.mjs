#!/usr/bin/env node
// @ts-check
// Lane-router decision module of the L3 loop (.patternflow-ai-factory/loop/decisions). Rereads the
// evidence of the lane proposed by the Sr. PE with a fixed set of TypeSafe questions
// (Jev), converts the answers into a verdict through an explicit policy whose weights and
// thresholds come from the calibration store, and confirms or (under strict conditions) overrides
// the lane. It also builds the lane gate report, calibrates with the owner's answer and
// summarises the resolved cases for the Sr. PE's plan. Never imports run.mjs: the driver
// injects { emit, journal, mode, config, client? }.
// CLI: node .patternflow-ai-factory/loop/decisions/lane-router.mjs probe <loop-plan.json> --task <T>
//      node .patternflow-ai-factory/loop/decisions/lane-router.mjs replay
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ask, builders } from './client.mjs';
import {
  listCases,
  loadStore,
  partialIssues,
  questionIssues,
  readCase,
  saveStore,
  writeCase,
} from './store.mjs';

export const id = 'lane-router';
export const BASE_VERSION = 2;
const LANES = ['mechanical', 'pattern', 'novel'];

export const LANE_CRITERIA = {
  mechanical:
    'Rename, move, formatting, codemod, or comment/documentation update with no design decision: no new behaviour, field, endpoint, screen or rule.',
  pattern:
    'Every capability unit in `units` already has an implementation of the same kind (its registry entry or cited analogue), every part in `parts` reuses, extends or makes a variant of an existing component, and the task only fills that structure with delta values (entity, fields, permission names, route, module) while staying inside the existing UX conventions and standards.',
  novel:
    'At least one capability unit or part has no existing implementation of the same kind, or the task needs a new subsystem, a cross-package refactor, a new UX pattern, a new permission or tenant-setting namespace, or its requirements are ambiguous.',
};

export const PART_FIT_CRITERIA = {
  reuse: 'The existing component already covers the need as it is; nothing in it changes.',
  extend:
    'The existing component needs a change (an optional prop, a new mode, a branch in an existing function, an intentional fix) that leaves every place already using it behaving as before.',
  variant:
    'The change would alter the behaviour or the API of places already using the component, so a variation is created next to it while the original stays untouched.',
  new: 'No existing component covers the need, or the cited one is unrelated to it; the part is designed from scratch.',
};

export const RISKS = {
  auth: 'authenticates users: login, logout, sessions, device login, OTP verification, password reset or change',
  tokens:
    'creates, verifies, stores, refreshes or revokes tokens: JWT access or refresh tokens, OTP codes, reset or invitation tokens, API keys',
  email: 'sends email or builds an email message: templates, recipients, links inside emails',
  tenant_isolation:
    'reads or writes company-scoped data where a query must filter by the current company, or allows access across companies',
  destructive:
    'deletes data (soft delete, hard delete, bulk delete, purge) or irreversibly overwrites it through an endpoint or action',
  uploads:
    'accepts uploaded files or external references (images, documents, URLs) and validates, stores or serves them',
  authorization:
    'adds or changes a route guard, permission decorator, permission scope or role check on a backend endpoint or frontend route',
  output_shaping:
    'changes which fields an API response or UI state exposes, including field policies per profile, where passwords, tokens, hashes or internal fields could leak',
  injection:
    'builds a database query with raw SQL or string concatenation, or runs a shell command, from user input',
  secrets:
    'reads, stores or passes secrets (environment variables, credentials, API keys) or could write them to logs, commits or client bundles',
  abuse_controls:
    'adds or changes an authentication or mutation endpoint where rate limiting applies',
};

export const DEFAULT_STORE = {
  module: 'lane-router',
  schema: 1,
  version: 1,
  baseVersion: BASE_VERSION,
  model: 'jev-1.13.0',
  updatedAt: null,
  weights: { coverage: 0.3, laneChoice: 0.2, standards: 0.15, clarity: 0.15, complexity: 0.1, history: 0.1 },
  thresholds: {
    pattern: 0.75,
    novel: 0.45,
    laneConfidence: 0.5,
    overridePattern: 0.85,
    overrideConfidence: 0.7,
    unitFloor: 0.5,
    newRuleVeto: 0.5,
    riskVeto: 0.5,
    suggestKey: 0.85,
    mechanical: 0.8,
  },
  risks: {
    auth: { weight: 1 },
    tokens: { weight: 1 },
    email: { weight: 1 },
    tenant_isolation: { weight: 1 },
    destructive: { weight: 1 },
    uploads: { weight: 1 },
    authorization: { weight: 0.8 },
    output_shaping: { weight: 0.6 },
    injection: { weight: 1 },
    secrets: { weight: 1 },
    abuse_controls: { weight: 0.6 },
  },
  questions: [],
  stats: { cases: 0, agreeOwner: null, agreeSrpe: null, replayedAt: null },
};

const FIXED_IDS = ['lane', 'spec_clarity', 'design_complexity', 'new_ux_pattern', 'new_rbac_namespace', 'new_tenant_setting'];
/** Ids reserved for the base questions (fixed, risk and per unit). */
export const isBaseId = (qid) => FIXED_IDS.includes(qid) || /^risk_/.test(qid) || /^unit_\d+_/.test(qid) || /^part_\d+_/.test(qid);

const noop = () => {};
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const clone = (o) => JSON.parse(JSON.stringify(o));
const oneLine = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();
const clip = (s, n) => {
  const t = String(s ?? '');
  return t.length > n ? `${t.slice(0, n)} [...]` : t;
};
const pct = (x) => (x == null ? 'n/a' : `${Math.round(x * 100)}%`);
const f2 = (x) => (typeof x === 'number' ? x.toFixed(2) : 'n/a');
const iso = () => new Date().toISOString();

// Plan units normalised (same fields the driver uses in laneFromPlan).
const unitsOf = (plan) =>
  (Array.isArray(plan?.units) ? plan.units : [])
    .filter((u) => u && typeof u === 'object')
    .map((u) => ({
      repo: u.repo ?? null,
      unit: u.unit ?? null,
      match: u.match ?? null,
      key: u.key ?? null,
      path: u.path ?? null,
    }));

// Plan parts (need -> existing component). `fit` is the Sr. PE's conclusion:
// it stays out of the state sent to Jev and goes only into the report and the case.
const partsOf = (plan) =>
  (Array.isArray(plan?.parts) ? plan.parts : [])
    .filter((p) => p && typeof p === 'object')
    .map((p) => ({
      repo: p.repo ?? null,
      need: p.need ?? null,
      component: p.component ?? null,
      path: p.path ?? null,
      today: p.today ?? null,
      change: p.change ?? null,
      fit: PART_FITS.includes(p.fit) ? p.fit : null,
    }));
const PART_FITS = ['reuse', 'extend', 'variant', 'new'];

// New files of the plan; old plans without `files_new` fall back to the total `files_estimate`.
const filesNewOf = (input) =>
  input.filesNew !== undefined
    ? input.filesNew
    : Number.isInteger(input.plan?.files_new)
      ? input.plan.files_new
      : (input.filesEstimate ?? null);

const entryBrief = (e) => ({
  kind: e?.kind ?? null,
  repo: e?.repo ?? null,
  status: e?.status ?? null,
  description: clip(oneLine(e?.description), 300),
});

/**
 * Removes from the plan the "- lane:" line and its sub-bullets (the Sr. PE's conclusions), plus the
 * line the driver appends after a gate.
 * @param {string} text
 */
export function stripLaneBlock(text) {
  const out = [];
  let skipping = false;
  for (const l of String(text || '').split(/\r?\n/)) {
    if (/^-\s*lane( decided at gate)?:/.test(l)) {
      skipping = true;
      continue;
    }
    if (skipping && /^\s+\S/.test(l)) continue;
    skipping = false;
    out.push(l);
  }
  return out.join('\n');
}

/**
 * State sent to Jev: evidence, never the Sr. PE's conclusions (lane,
 * lane_rationale, lane_checks, lane_analysis), so the reading is independent.
 * @param {any} input
 */
export function buildState(input) {
  const registry = input.registry || {};
  return {
    task: { id: input.task, todo: clip(input.todo, 6000) },
    plan_file: clip(stripLaneBlock(input.planText), 8000),
    core_purpose: input.plan?.core_purpose ?? null,
    parts: partsOf(input.plan).map(({ fit, ...p }) => p),
    units: unitsOf(input.plan).map((u) => ({
      ...u,
      entry: u.key && registry[u.key] ? entryBrief(registry[u.key]) : null,
    })),
    delta: isObj(input.plan?.delta) ? input.plan.delta : {},
    standards: Array.isArray(input.plan?.standards) ? input.plan.standards : [],
    registry: Object.entries(registry).map(([key, e]) => ({ key, ...entryBrief(e) })),
  };
}

/**
 * Base questions (BASE_VERSION). Per-unit questions are generated in code because
 * Jev does not count; numbers and comparisons stay in evaluate().
 * @param {ReturnType<typeof buildState>} state
 * @param {{ choice: Function, noul: Function, score: Function }} b SDK builders
 */
export function baseQuestions(state, b) {
  const q = {
    lane: b.choice(
      'Which lane fits this task, judged from `task.todo`, `plan_file`, `units`, `delta` and `standards`?',
      LANE_CRITERIA
    ),
    spec_clarity: b.score(
      'How clear are the requirements in `task.todo` and `plan_file`, judged by what an implementer must still decide?',
      [
        'Acceptance is observable and specific: the exact behaviour, the affected screen or endpoint, and how success is checked are named.',
        'Mostly specific: one detail (a label, an edge case, an error message) is left open with an obvious default.',
        'Partly ambiguous: the implementer must choose between two or more reasonable behaviours that change what the user or API client sees.',
        'Ambiguous: the goal is stated but the expected behaviour, scope or acceptance is not; a product decision is needed first.',
      ]
    ),
    design_complexity: b.score(
      'How much design does this task need beyond copying the implementations cited in `units`?',
      [
        'None: the change copies an existing structure or edits text.',
        'Local decisions inside one existing structure: which component or endpoint to extend, naming.',
        'Decisions spanning several files or both repositories (a new endpoint plus its screen), still following existing structures.',
        'New structure: a data-model relation, state flow, cross-package abstraction or integration that no existing feature has.',
      ]
    ),
    new_ux_pattern: b.noul(
      'Does the task require a screen, dialog flow or interaction that none of the features in `units` or `registry` already has?',
      {
        true: 'A new kind of screen, dialog flow or interaction is needed.',
        false: 'The UI reuses an existing page, drawer, table, form or dialog shape, or the task has no UI.',
      }
    ),
    new_rbac_namespace: b.noul(
      'Does the task introduce a new permission namespace (a new top-level permission group), not only new permission names inside an existing group?',
      { true: 'A new permission group is created.', false: 'Permissions, if any, go into an existing group.' }
    ),
    new_tenant_setting: b.noul(
      'Does the task introduce a new tenant-setting namespace or key domain (a new group of company settings), not only a value inside an existing settings group?',
      { true: 'A new settings group or key domain is created.', false: 'No settings, or a value inside an existing group.' }
    ),
  };
  for (const [rid, def] of Object.entries(RISKS)) {
    q[`risk_${rid}`] = b.noul(`Does this task add or change code that ${def}?`, {
      true: 'Yes, the task touches this area.',
      false: 'No, the task does not touch this area.',
    });
    q[`risk_${rid}_covered`] = b.noul(
      {
        area: def,
        question:
          'Assume the task touches `area`. Does one of the implementations cited in `units` (registry entry or analogue path) already perform this same sensitive operation, so this part is copied rather than designed?',
      },
      {
        true: 'The cited implementation already does this sensitive operation.',
        false: 'No cited implementation does it; it would be designed new.',
      }
    );
  }
  (state.parts || []).forEach((p, i) => {
    q[`part_${i}_fit`] = b.choice(
      {
        part: p,
        question:
          'The task needs `part.need`. Judged from `part.component` at `part.path` (what it does today: `part.today`) and the change the plan names in `part.change`, how is this need met?',
      },
      PART_FIT_CRITERIA
    );
  });
  state.units.forEach((u, i) => {
    q[`unit_${i}_registry`] = b.choice(
      {
        unit: `${u.repo}: ${u.unit}`,
        question: 'Which registry entry implements the same kind of change as `unit`, in the same repository?',
      },
      {
        ...Object.fromEntries(state.registry.map((e) => [e.key, `${e.repo} ${e.kind}: ${e.description}`])),
        none: 'No entry implements this kind of change.',
      }
    );
    if (u.match === 'lookup' || u.match === 'analogue')
      q[`unit_${i}_fit`] = b.noul(
        {
          unit: `${u.repo}: ${u.unit}`,
          candidate: u.entry ?? { path: u.path },
          question:
            'Does `candidate` implement the same kind of change as `unit`, so that `unit` is built by copying it and changing only names, fields and permissions?',
        },
        {
          true: 'Same kind of change; only delta values differ.',
          false:
            'Different kind of change, or the candidate lacks the part the unit needs (for example no email step, no upload, no delete).',
        }
      );
  });
  return q;
}

/**
 * Owner questions kept in the store, built with the SDK builders.
 * @param {any[]} list
 * @param {{ choice: Function, noul: Function, score: Function }} b
 */
export function ownerQuestions(list, b) {
  const q = {};
  for (const x of list || [])
    q[x.id] =
      x.type === 'noul'
        ? b.noul(x.instructions, x.criteria ?? undefined)
        : x.type === 'score'
          ? b.score(x.instructions, x.criteria)
          : b.choice(x.instructions, x.criteria);
  return q;
}

export const allQuestions = (state, store, b) => ({
  ...baseQuestions(state, b),
  ...ownerQuestions(store.questions, b),
});

// Score normalised to [0, 1] by the number of levels in the legend.
const n01 = (a) => {
  const levels = Object.keys(a?.legend || a?.probabilities || {}).length;
  return levels > 1 ? a.score / (levels - 1) : 0;
};

/**
 * Contribution of the owner questions: +weight*value toward pattern, -weight*value toward
 * novel; veto (only toward novel) when the value reaches the threshold. A question without an answer
 * (old case without backfill) does not contribute.
 * @param {Record<string, any>} ans
 * @param {any[]} questions
 */
export function ownerEffects(ans, questions = []) {
  let delta = 0;
  const vetoes = new Set();
  const apply = (qid, e, value) => {
    if (!e || typeof value !== 'number') return;
    delta += (e.toward === 'pattern' ? 1 : -1) * e.weight * value;
    if (e.toward === 'novel' && e.veto != null && value >= e.veto) vetoes.add(`owner:${qid}`);
  };
  for (const x of questions) {
    const a = ans[x.id];
    if (!a) continue;
    if (x.type === 'noul') apply(x.id, x.effect, a.noul);
    else if (x.type === 'score') apply(x.id, x.effect, n01(a));
    else for (const [opt, e] of Object.entries(x.effect?.options || {})) apply(x.id, e, a.probabilities?.[opt] ?? 0);
  }
  return { delta, vetoes: [...vetoes] };
}

/**
 * Combines answers + code signals into a verdict; weights and thresholds come from the store.
 * Veto rules mirror srpe-plan.md step 7: uncovered unit, files above the
 * pattern lane's ceiling, new rule (UX/RBAC/tenant setting), sensitive risk without an
 * analogue, task in flight and a previous attempt send to novel.
 * @param {Record<string, any>} ans
 * @param {any} input
 * @param {typeof DEFAULT_STORE} store
 */
export function evaluate(ans, input, store) {
  const T = store.thresholds;
  const W = store.weights;
  const units = unitsOf(input.plan);
  const cov = units.map((u, i) => {
    if (u.match === 'lookup' || u.match === 'analogue') return ans[`unit_${i}_fit`]?.noul ?? 0;
    const pick = ans[`unit_${i}_registry`];
    return pick && pick.choice !== 'none' ? (pick.probabilities?.[pick.choice] ?? 0) : 0;
  });
  // Rule 7h: a `new` part or an uncovered unit leads to novel; part covers = 1 - P(new).
  const partCov = partsOf(input.plan).map((_, i) => {
    const a = ans[`part_${i}_fit`];
    return a ? 1 - (a.probabilities?.new ?? 0) : null;
  });
  const covAll = [...cov, ...partCov.filter((c) => c != null)];
  const coverage = covAll.length ? Math.min(...covAll) : 0;
  const newRule = Math.max(ans.new_ux_pattern.noul, ans.new_rbac_namespace.noul, ans.new_tenant_setting.noul);
  const risks = Object.fromEntries(
    Object.entries(store.risks)
      .filter(([rid, r]) => r.weight > 0 && rid in RISKS)
      .map(([rid, r]) => [rid, r.weight * ans[`risk_${rid}`].noul * (1 - ans[`risk_${rid}_covered`].noul)])
  );
  const [riskTop, riskUncovered] = Object.entries(risks).sort((a, b) => b[1] - a[1])[0] ?? [null, 0];
  const fallbackRate = input.history?.fallbackRate ?? 0;
  const signals = {
    coverage,
    laneChoice: ans.lane.probabilities?.pattern ?? 0,
    standards: 1 - newRule,
    clarity: 1 - n01(ans.spec_clarity),
    complexity: 1 - n01(ans.design_complexity),
    history: 1 - fallbackRate,
  };
  const wSum = Object.keys(signals).reduce((s, k) => s + (W[k] ?? 0), 0) || 1;
  const base = Object.keys(signals).reduce((s, k) => s + (W[k] ?? 0) * signals[k], 0) / wSum;
  const extra = ownerEffects(ans, store.questions);
  const patternScore = Math.min(1, Math.max(0, base + extra.delta));
  const vetoes = [...extra.vetoes];
  const maxFiles = input.maxFiles || { pattern: 15, mechanical: 30 };
  const filesNew = filesNewOf(input);
  if (filesNew != null && filesNew > maxFiles.pattern) vetoes.push(`new files ${filesNew} > ${maxFiles.pattern}`);
  if (newRule >= T.newRuleVeto) vetoes.push(`new rule ${newRule.toFixed(2)}`);
  if (riskUncovered >= T.riskVeto) vetoes.push(`uncovered risk ${riskTop} ${riskUncovered.toFixed(2)}`);
  cov.forEach((c, i) => {
    if (c < T.unitFloor) vetoes.push(`unit ${i} coverage ${c.toFixed(2)}`);
  });
  partCov.forEach((c, i) => {
    if (c != null && c < T.unitFloor) vetoes.push(`part ${i} new ${(1 - c).toFixed(2)}`);
  });
  if (input.midFlight) vetoes.push('mid-flight');
  if (input.attempts > 0) vetoes.push(`previous attempts ${input.attempts}`);
  const touched = Math.max(...Object.keys(RISKS).map((rid) => ans[`risk_${rid}`].noul));
  let verdict;
  if (
    ans.lane.choice === 'mechanical' &&
    (ans.lane.probabilities?.mechanical ?? 0) >= T.mechanical &&
    input.docOnly !== false &&
    touched < 0.5 &&
    (input.filesEstimate ?? 0) <= maxFiles.mechanical
  )
    verdict = 'mechanical';
  else if (vetoes.length || patternScore < T.novel) verdict = 'novel';
  else if (patternScore >= T.pattern && ans.lane.confidence >= T.laneConfidence) verdict = 'pattern';
  else verdict = 'uncertain';
  const suggestions = units
    .map((u, i) => ({ i, pick: ans[`unit_${i}_registry`] }))
    .filter(
      ({ i, pick }) =>
        units[i].match === 'none' &&
        pick &&
        pick.choice !== 'none' &&
        (pick.probabilities?.[pick.choice] ?? 0) >= T.suggestKey
    )
    .map(({ i, pick }) => ({ i, key: pick.choice, p: pick.probabilities[pick.choice] }));
  return { verdict, patternScore, signals, cov, partCov, risks, vetoes, suggestions, confidence: ans.lane.confidence };
}

/**
 * Compares the verdict with the Sr. PE's proposal. Overriding requires strong evidence; when
 * in doubt the Sr. PE's lane stays and the decision is marked escalate.
 * @param {string} proposed
 * @param {ReturnType<typeof evaluate>} ev
 * @param {typeof DEFAULT_STORE.thresholds} T
 * @param {any} patternRouted pattern routing validated by the driver, or null
 */
export function against(proposed, ev, T, patternRouted) {
  if (ev.verdict === 'uncertain') return { lane: proposed, outcome: 'uncertain', escalate: true };
  if (ev.verdict === proposed) return { lane: proposed, outcome: 'confirm', escalate: false };
  if (proposed === 'novel' && ev.verdict === 'pattern')
    return patternRouted && ev.patternScore >= T.overridePattern && ev.confidence >= T.overrideConfidence
      ? { lane: 'pattern', outcome: 'override', escalate: false, routed: patternRouted }
      : { lane: 'novel', outcome: 'disagree', escalate: true };
  if (ev.verdict === 'novel' && ev.vetoes.length) return { lane: 'novel', outcome: 'override', escalate: false };
  return { lane: proposed, outcome: 'disagree', escalate: true }; // mechanical<->pattern, novel without a veto
}

/** Plan units with the suggested keys in place of the `match: none` units. */
export function unitsWithSuggestions(plan, suggestions) {
  const byI = new Map((suggestions || []).map((s) => [s.i, s.key]));
  return unitsOf(plan).map((u, i) => (byI.has(i) ? { ...u, match: 'lookup', key: byI.get(i) } : u));
}

// Code inputs kept in the case for replay without the API (evaluate needs nothing else).
function caseInputs(input) {
  return {
    plan: {
      units: unitsOf(input.plan),
      parts: partsOf(input.plan),
      delta: isObj(input.plan?.delta) ? input.plan.delta : {},
      standards: Array.isArray(input.plan?.standards) ? input.plan.standards : [],
    },
    filesEstimate: input.filesEstimate ?? null,
    filesNew: filesNewOf(input),
    maxFiles: input.maxFiles ?? null,
    midFlight: !!input.midFlight,
    docOnly: input.docOnly ?? null,
    attempts: input.attempts || 0,
    history: input.history ?? { fallbackRate: 0 },
  };
}

/** Compact summary of the decision for events and journal. */
export function brief(d) {
  if (!d?.ok) return null;
  return {
    verdict: d.verdict,
    lane: d.lane,
    outcome: d.outcome,
    escalate: !!d.escalate,
    patternScore: Number(d.patternScore.toFixed(3)),
    confidence: typeof d.confidence === 'number' ? Number(d.confidence.toFixed(3)) : null,
    vetoes: d.vetoes,
    suggestions: d.suggestions,
    model: d.model,
    storeVersion: d.storeVersion,
  };
}

/**
 * Reads the Sr. PE's proposal. In `calibration` the final lane is always the proposal
 * (outcome shadow, verdict kept); in `autonomous` against() applies. conceal hides
 * the verdict from event and journal (gate still open during calibration: the owner must not
 * be anchored by the module's reading). Never throws: failure -> decision.unavailable and the
 * Sr. PE's lane stays.
 * @param {any} input
 * @param {{ emit?: Function, journal?: Function, mode?: string, config?: any, client?: any, conceal?: boolean }} deps
 */
export async function decideLane(input, deps = {}) {
  const emit = deps.emit || noop;
  const journal = deps.journal || noop;
  const mode = deps.mode || 'autonomous';
  const config = deps.config || {};
  const started = Date.now();
  const proposed = input.proposed?.lane ?? input.plan?.lane ?? 'novel';
  const base = { module: id, task: input.task, mode, proposed };
  const state = buildState(input);
  const fail = (reason, extra = {}) => {
    emit('decision.unavailable', {
      module: id,
      task: input.task,
      reason,
      ...(extra.status != null ? { status: extra.status } : {}),
    });
    journal(
      `[lane-router] ${input.task}: unavailable (${reason}${extra.status ? ` ${extra.status}` : ''}${extra.detail ? `: ${oneLine(extra.detail).slice(0, 160)}` : ''}); srpe lane ${proposed} stands`
    );
    return {
      ok: false,
      ...base,
      reason,
      status: extra.status ?? null,
      detail: extra.detail ?? null,
      lane: proposed,
      state,
      ms: Date.now() - started,
    };
  };
  try {
    if (config.enabled === false) return fail('disabled');
    const ld = loadStore(id, DEFAULT_STORE, isBaseId, config.calibrationDir);
    if (!ld.ok) return fail('invalid-store', { detail: ld.issues.slice(0, 3).join('; ') });
    const store = ld.store;
    const b = await builders(config, deps.client);
    if ('error' in b) return fail(b.error);
    let questions;
    try {
      questions = allQuestions(state, store, b);
    } catch (e) {
      return fail('invalid-request', { detail: e.message });
    }
    emit('decision.requested', { module: id, task: input.task, mode, questions: Object.keys(questions).length });
    const r = await ask({ state, questions }, { ...config, model: config.model || store.model }, deps.client);
    if (!r.ok) return fail(r.reason, r);
    let ev;
    try {
      ev = evaluate(r.answers, input, store);
    } catch (e) {
      return fail('invalid-request', { detail: `evaluate: ${e.message}` });
    }
    const patternRouted =
      proposed === 'novel' && ev.verdict === 'pattern' && typeof input.canPattern === 'function'
        ? input.canPattern(unitsWithSuggestions(input.plan, ev.suggestions))
        : null;
    const a = against(proposed, ev, store.thresholds, patternRouted);
    const calibrating = mode === 'calibration';
    const d = {
      ok: true,
      ...base,
      model: r.model,
      storeVersion: store.version,
      baseVersion: BASE_VERSION,
      verdict: ev.verdict,
      lane: calibrating ? proposed : a.lane,
      outcome: calibrating ? 'shadow' : a.outcome,
      escalate: a.escalate,
      wouldBe: { lane: a.lane, outcome: a.outcome },
      patternScore: ev.patternScore,
      confidence: ev.confidence,
      signals: ev.signals,
      cov: ev.cov,
      risks: ev.risks,
      vetoes: ev.vetoes,
      suggestions: ev.suggestions,
      ...(!calibrating && a.routed ? { routed: a.routed } : {}),
      evaluation: ev,
      answers: r.answers,
      state,
      ms: r.ms ?? Date.now() - started,
      usage: r.usage ?? null,
    };
    const hide = !!deps.conceal;
    emit('decision.resolved', {
      module: id,
      task: input.task,
      mode,
      proposed,
      verdict: hide ? null : d.verdict,
      lane: d.lane,
      outcome: d.outcome,
      escalate: hide ? null : d.escalate,
      patternScore: hide ? null : Number(d.patternScore.toFixed(3)),
      confidence: hide ? null : d.confidence,
      vetoes: hide ? [] : d.vetoes,
      model: d.model,
      storeVersion: d.storeVersion,
      ms: d.ms,
      tokensIn: d.usage?.input_tokens ?? 0,
      ...(hide ? { concealed: true } : {}),
    });
    journal(
      hide
        ? `[lane-router] ${input.task}: srpe=${proposed} module=recorded (calibration only, reading kept in the case file) outcome=${d.outcome}; lane ${d.lane}`
        : `[lane-router] ${input.task}: srpe=${proposed} module=${d.verdict} score=${d.patternScore.toFixed(2)} outcome=${d.outcome}${d.escalate ? ' escalate' : ''} vetoes=${d.vetoes.length}; lane ${d.lane}`
    );
    return d;
  } catch (e) {
    return fail('invalid-request', { detail: `unexpected: ${e?.message || e}` });
  }
}

// ---- Cases, shadow and agreement ------------------------------------------------

/**
 * Cases labelled by the owner (ownerLane set), most recent first. A case with
 * `excluded: true` stays out of feedback, shadow, agreement and replay; the file
 * remains as a record.
 */
export function labelledCases(config = {}) {
  return listCases(id, config.calibrationDir)
    .filter((c) => c && LANES.includes(c.ownerLane) && c.excluded !== true)
    .sort((a, b) => String(b.resolvedAt || '').localeCompare(String(a.resolvedAt || '')));
}

/**
 * Shadow mode: from shadowAfterCases labelled cases on, the module's reading goes into
 * the gate report; below that only the case file keeps it.
 * @param {{ shadowAfterCases?: number, calibrationDir?: string }} config
 */
export function shadowStatus(config = {}) {
  const after = Number.isInteger(config.shadowAfterCases) ? config.shadowAfterCases : 10;
  const labelled = labelledCases(config).length;
  return { labelled, after, show: labelled >= after };
}

/**
 * Accumulated agreement: the module's verdict at gate time vs the owner's lane, the
 * Sr. PE's proposal vs the owner's lane, and the replay with the current store.
 * @param {any} config
 */
export function agreementSummary(config = {}) {
  const cases = labelledCases(config);
  const withVerdict = cases.filter((c) => c.moduleVerdict);
  const agree = withVerdict.filter((c) => c.moduleVerdict === c.ownerLane).length;
  const srpe = cases.filter((c) => c.proposed === c.ownerLane).length;
  const ld = loadStore(id, DEFAULT_STORE, isBaseId, config.calibrationDir);
  return {
    cases: cases.length,
    withVerdict: withVerdict.length,
    agree,
    agreeRate: withVerdict.length ? agree / withVerdict.length : null,
    srpeAgree: srpe,
    srpeRate: cases.length ? srpe / cases.length : null,
    store: ld.ok ? { version: ld.store.version, ...ld.store.stats } : null,
  };
}

function agreementLines(s) {
  if (!s.cases) return ['- no labelled lane-gate cases yet.'];
  return [
    `- labelled lane-gate cases: ${s.cases}`,
    `- module verdict at gate time matched the owner: ${s.agree} of ${s.withVerdict} (${pct(s.agreeRate)}); a module that was unavailable at gate time is not counted`,
    `- Sr. PE proposal matched the owner: ${s.srpeAgree} of ${s.cases} (${pct(s.srpeRate)})`,
    s.store
      ? `- replay with the current store (v${s.store.version}): module matched the owner in ${pct(s.store.agreeOwner)} of the replayable cases`
      : '- replay: store invalid, not computed',
  ];
}

/**
 * Records the gate's pending case: state, answers and the module's evaluation (or the reason
 * for unavailability), code inputs for replay and the Sr. PE's proposal.
 * @param {any} input
 * @param {any} d decision from decideLane
 * @param {{ runId: string, openedAt: string, gateReason: string, shownToOwner: boolean, config?: any }} meta
 */
export function openCase(input, d, meta) {
  const plan = input.plan || {};
  const dir = meta.config?.calibrationDir;
  // Task already labelled at an earlier gate: the old case is archived, never overwritten.
  const prev = readCase(id, input.task, dir);
  if (prev && LANES.includes(prev.ownerLane))
    writeCase(id, `${input.task}.${String(prev.resolvedAt || iso()).replace(/\D/g, '').slice(0, 14)}`, prev, dir);
  const data = {
    task: input.task,
    runId: meta.runId,
    openedAt: meta.openedAt,
    resolvedAt: null,
    gateReason: meta.gateReason,
    mode: d.mode ?? null,
    model: d.ok ? d.model : null,
    baseVersion: BASE_VERSION,
    storeVersion: d.ok ? d.storeVersion : null,
    shownToOwner: !!meta.shownToOwner,
    state: d.state ?? buildState(input),
    inputs: caseInputs(input),
    answers: d.ok ? d.answers : null,
    evaluation: d.ok ? d.evaluation : null,
    unavailable: d.ok ? null : d.reason,
    proposed: input.proposed?.lane ?? plan.lane ?? 'novel',
    srpe: {
      lane: plan.lane ?? null,
      lane_rationale: plan.lane_rationale ?? null,
      files_estimate: plan.files_estimate ?? null,
      lane_checks: plan.lane_checks ?? null,
      lane_analysis: plan.lane_analysis ?? null,
    },
    moduleVerdict: d.ok ? d.verdict : null,
    wouldBe: d.ok ? d.wouldBe : null,
    ownerLane: null,
    reasoning: null,
    parameters: [],
    agreeOwner: null,
    agreeSrpe: null,
  };
  return writeCase(id, input.task, data, dir);
}

// ---- Gate report -------------------------------------------------------------

/** Answer skeleton pre-filled for the owner. */
export function answerTemplate(task, proposed = 'novel') {
  return {
    task,
    lane: proposed,
    reasoning: '',
    exemplar: null,
    units: null,
    delta: null,
    parameters: [],
    weights: null,
    risks: null,
    thresholds: null,
  };
}

function answerCell(a) {
  if (!a) return 'no answer';
  if (a.type === 'noul') return `p(true) ${f2(a.noul)}`;
  if (a.type === 'choice') return `${a.choice} (p ${f2(a.probabilities?.[a.choice])}, confidence ${f2(a.confidence)})`;
  if (a.type === 'score') {
    const levels = Object.keys(a.legend || a.probabilities || {}).length;
    return `${a.score} of ${Math.max(0, levels - 1)} (confidence ${f2(a.confidence)})`;
  }
  return JSON.stringify(a).slice(0, 80);
}

/**
 * Jev's highest readings for the report: the lane choice, the fit of each
 * part and unit, noul >= 0.5 and scores in the upper half, sorted by value; the rest
 * stays in the case file.
 * @param {Record<string, any>} answers
 * @param {number} [max]
 */
export function topReadings(answers = {}, max = 12) {
  const rows = [];
  for (const [qid, a] of Object.entries(answers)) {
    if (!a) continue;
    if (a.type === 'choice') rows.push([qid, a, 2 + (a.probabilities?.[a.choice] ?? 0)]);
    else if (a.type === 'noul' && a.noul >= 0.5) rows.push([qid, a, a.noul]);
    else if (a.type === 'score' && n01(a) >= 0.5) rows.push([qid, a, n01(a)]);
  }
  return rows.sort((x, y) => y[2] - x[2]).slice(0, max).map(([qid, a]) => [qid, a]);
}

const cell = (v) => oneLine(v).replace(/\|/g, '\\|') || '-';

/**
 * Markdown report of the lane gate. input carries the laneInput fields plus
 * runId, openedAt, gateSource, gateReason, showModule, shadow, answerPath, casePath.
 * @param {any} input
 * @param {any} d decision from decideLane
 * @param {any} [template]
 */
export function gateReport(input, d, template) {
  const plan = input.plan || {};
  const units = unitsOf(plan);
  const registry = input.registry || {};
  const checks = isObj(plan.lane_checks) ? plan.lane_checks : {};
  const show = !!input.showModule && d?.ok;
  const ans = show ? d.answers : {};
  const why =
    input.gateReason === 'module-off'
      ? 'lane-router module disabled (decisions.laneRouter.enabled false); every Sr. PE novel proposal waits for the owner'
      : input.gateReason === 'closed-unsure'
      ? `lane gate flag closed; the module is unsure about this novel proposal (outcome ${d?.wouldBe?.outcome ?? d?.outcome}) and decisions.laneRouter.allowUnattendedNovel is false`
      : `lane gate flag open (source: ${input.gateSource || 'config'}); every novel proposal waits for the owner`;
  const maxP = input.maxFiles?.pattern ?? 15;
  const fe = input.filesEstimate;
  const fn = filesNewOf(input);
  const parts = partsOf(plan);
  const moduleCol = (i, u) => {
    if (!show) return 'hidden (calibration only)';
    const fit = ans[`unit_${i}_fit`];
    const pick = ans[`unit_${i}_registry`];
    const parts = [];
    if (fit) parts.push(`fit ${f2(fit.noul)}`);
    if (pick) parts.push(`registry pick ${pick.choice} ${f2(pick.probabilities?.[pick.choice])}`);
    return parts.join('; ') || '-';
  };
  const lines = [
    `# Lane gate: ${input.task}`,
    '',
    `- run: ${input.runId || 'n/a'}`,
    `- opened at: ${input.openedAt || iso()}`,
    `- why: ${why}`,
    `- answer file: \`${input.answerPath || `.patternflow-ai-factory/loop/gates/${input.task}.lane.answer.json`}\``,
    `- the run is waiting in place; it continues as soon as a valid answer file appears`,
    '',
    '## Sr. PE proposal',
    '',
    `- lane: ${input.proposed?.lane ?? plan.lane ?? 'novel'}`,
    `- lane_rationale: ${oneLine(plan.lane_rationale) || 'none'}`,
    `- pipeline: ${plan.pipeline || 'n/a'}; subtasks: ${Array.isArray(plan.subtasks) ? plan.subtasks.length : 0}`,
    `- exemplar: ${plan.exemplar ?? 'none'}; delta: ${JSON.stringify(plan.delta ?? {})}`,
    `- standards: ${(Array.isArray(plan.standards) ? plan.standards : []).join(' ; ') || 'none'}`,
    `- pattern_updates: ${(Array.isArray(plan.pattern_updates) ? plan.pattern_updates : []).join(', ') || 'none'}`,
    '',
    '## TODO item',
    '',
    '~~~',
    clip(input.todo || 'not found in TODO.md', 4000),
    '~~~',
    '',
    '## Units',
    '',
    '| # | repo | unit | match | key | path | module fit / registry pick |',
    '|---|---|---|---|---|---|---|',
    ...(units.length
      ? units.map(
          (u, i) =>
            `| ${i} | ${cell(u.repo)} | ${cell(u.unit)} | ${cell(u.match)} | ${cell(u.key)} | ${cell(u.path)} | ${moduleCol(i, u)} |`
        )
      : ['| - | - | the plan lists no units | - | - | - | - |']),
    '',
    '## Parts',
    '',
    `- core purpose: ${oneLine(plan.core_purpose) || 'not given (older plan format)'}`,
    '',
    '| # | repo | need | component | path | change | Sr. PE fit | module fit |',
    '|---|---|---|---|---|---|---|---|',
    ...(parts.length
      ? parts.map((p, i) => {
          const a = show ? ans[`part_${i}_fit`] : null;
          const m = !show ? 'hidden' : a ? `${a.choice} ${f2(a.probabilities?.[a.choice])}` : '-';
          return `| ${i} | ${cell(p.repo)} | ${cell(p.need)} | ${cell(p.component)} | ${cell(p.path)} | ${cell(p.change)} | ${cell(p.fit)} | ${m} |`;
        })
      : ['| - | - | the plan lists no parts (older plan format) | - | - | - | - | - |']),
    '',
    '## Registry lookup',
    '',
    ...(units.length
      ? units.map((u, i) =>
          !u.key
            ? `- unit ${i}: no key (match ${u.match || 'none'})`
            : registry[u.key]
              ? `- unit ${i}: \`${u.key}\` resolves - ${registry[u.key].repo || '?'} ${registry[u.key].kind || '?'}, ${registry[u.key].status || '?'}: ${clip(oneLine(registry[u.key].description), 200)}`
              : `- unit ${i}: \`${u.key}\` is NOT in the registry`
        )
      : ['- no units']),
    '',
    '## Sr. PE lane analysis',
    '',
    Array.isArray(plan.lane_analysis)
      ? plan.lane_analysis.map((l) => `- ${oneLine(typeof l === 'string' ? l : JSON.stringify(l))}`).join('\n')
      : oneLine(typeof plan.lane_analysis === 'string' ? plan.lane_analysis : plan.lane_analysis ? JSON.stringify(plan.lane_analysis) : '') ||
        'not provided (older plan format)',
    '',
    '## Checks performed',
    '',
    `| check | Sr. PE / code | module${show ? '' : ' (hidden: calibration only)'} |`,
    '|---|---|---|',
    `| new files vs lanes.pattern.max_files | ${fn == null ? 'not given' : `${fn} ${fn > maxP ? '>' : '<='} ${maxP}`}; modified ${Number.isInteger(plan.files_modified) ? plan.files_modified : 'n/a'}; total ${fe ?? 'n/a'} | - |`,
    `| new UX pattern | ${checks.new_ux_pattern ?? 'n/a'} | ${show ? answerCell(ans.new_ux_pattern) : '-'} |`,
    `| new RBAC namespace | ${checks.new_rbac_namespace ?? 'n/a'} | ${show ? answerCell(ans.new_rbac_namespace) : '-'} |`,
    `| new tenant-setting namespace | ${checks.new_tenant_setting ?? 'n/a'} | ${show ? answerCell(ans.new_tenant_setting) : '-'} |`,
    `| sensitive areas | ${cell((checks.sensitive || []).join(', ') || 'none')} | ${show ? cell(Object.keys(RISKS).filter((r) => (ans[`risk_${r}`]?.noul ?? 0) >= 0.5).join(', ') || 'none') : '-'} |`,
    `| sensitive without analogue | ${cell((checks.sensitive_without_analogue || []).join(', ') || 'none')} | ${show ? cell(Object.entries(d.risks || {}).filter(([, v]) => v >= 0.5).map(([k, v]) => `${k} ${f2(v)}`).join(', ') || 'none') : '-'} |`,
    `| mid-flight | ${checks.mid_flight ?? 'n/a'} | - |`,
    `| doc only | ${checks.doc_only ?? 'n/a'} | - |`,
    `| previous attempts | ${input.attempts ?? 0} | - |`,
    `| shape history (pattern fallbacks) | ${input.history?.basis ?? 'n/a'}; fallback rate ${f2(input.history?.fallbackRate ?? 0)} | - |`,
    '',
    '## Module reading (lane-router)',
    '',
  ];
  if (!d?.ok) {
    lines.push(
      `- module: unavailable (${d?.reason || 'unknown'}${d?.status ? ` ${d.status}` : ''})`,
      '- the answers are backfilled on the stored state when you answer, if the module is reachable then'
    );
  } else if (!show) {
    lines.push(
      `- calibration only: the module read this task and recorded its reading in \`${input.casePath || 'the case file'}\`.`,
      `- it is shown here once ${input.shadow?.after ?? 10} lane-gate cases are labelled (now ${input.shadow?.labelled ?? 0}), so your answer is not anchored by it.`
    );
  } else {
    lines.push(
      `- verdict: **${d.verdict}**; pattern score ${f2(d.patternScore)}; lane confidence ${f2(d.confidence)}`,
      `- with the gate closed it would: ${d.wouldBe?.outcome} -> ${d.wouldBe?.lane}${d.escalate ? ' (escalate)' : ''}`,
      `- vetoes: ${d.vetoes.length ? d.vetoes.join('; ') : 'none'}`,
      `- suggested keys for match-none units: ${d.suggestions.length ? d.suggestions.map((s) => `unit ${s.i} -> ${s.key} (${f2(s.p)})`).join('; ') : 'none'}`,
      `- signals: ${Object.entries(d.signals).map(([k, v]) => `${k} ${f2(v)}`).join(', ')}`,
      `- model ${d.model}; store v${d.storeVersion}; base questions v${d.baseVersion}; ${d.ms} ms`,
      `- top readings (${input.casePath ? `all answers in \`${input.casePath}\`` : 'all answers in the case file'}):`,
      ...topReadings(d.answers).map(([qid, a]) => `  - ${qid}: ${answerCell(a)}`)
    );
  }
  lines.push(
    '',
    '## Agreement so far',
    '',
    ...agreementLines(input.agreement || { cases: 0 }),
    '',
    '## How to answer',
    '',
    `Write \`${input.answerPath || `${input.task}.lane.answer.json`}\` (UTF-8 JSON) with:`,
    '',
    '```json',
    JSON.stringify(template || answerTemplate(input.task, input.proposed?.lane ?? 'novel'), null, 2),
    '```',
    '',
    '- `lane`: `mechanical | pattern | novel` - final; the task runs on it in this run. `reasoning` is required (one or more sentences, your words).',
    '- `pattern`: `exemplar`, `units`, `delta` override the plan (null keeps the plan\'s). Every unit must name a registry `key` that resolves (give `units` with `match: lookup` keys for the plan\'s `match: none` units); otherwise the answer is rejected and the run keeps waiting.',
    '- `parameters`: new owner questions for the module (`id` `^[a-z][a-z0-9_]{2,40}$`, `type` `noul | score | choice`, `instructions`, `criteria`, `effect` `{ toward: pattern | novel, weight <= 0.5, veto: null | 0..1 (novel only) }`; a choice question takes `effect.options.<label>`).',
    '- `weights` (coverage, laneChoice, standards, clarity, complexity, history), `thresholds` and `risks.<id>.weight`: partial overrides in [0, 1]; null leaves them.',
    '- A rejected answer is journaled with the reason; edit the file and the driver re-reads it on the next poll.'
  );
  return lines.join('\n');
}

// ---- Calibration ---------------------------------------------------------------------

/**
 * Problems in the calibration fields of the owner's answer (empty = ok). An invalid store
 * does not block the answer: the owner's lane stands and calibration is skipped.
 * @param {any} answer
 * @param {any} [config]
 */
export function answerIssues(answer, config = {}) {
  const issues = [];
  const ld = loadStore(id, DEFAULT_STORE, isBaseId, config.calibrationDir);
  const existing = ld.ok ? ld.store.questions : [];
  if (answer.parameters != null && !Array.isArray(answer.parameters)) issues.push('parameters must be a list or null');
  const seen = new Set();
  for (const p of Array.isArray(answer.parameters) ? answer.parameters : []) {
    issues.push(...questionIssues(p, { reserved: isBaseId }));
    if (seen.has(p?.id)) issues.push(`parameter ${p?.id} is duplicated`);
    seen.add(p?.id);
    const prev = existing.find((x) => x.id === p?.id);
    if (prev && prev.type !== p?.type) issues.push(`parameter ${p.id} exists with type ${prev.type}`);
  }
  for (const f of ['weights', 'thresholds', 'risks']) issues.push(...partialIssues(f, answer[f], DEFAULT_STORE));
  return issues;
}

// Verdict of the case with the given store, or null when base answers are missing.
function replayVerdict(c, store) {
  if (!c?.answers || !c?.inputs) return null;
  try {
    return evaluate(c.answers, c.inputs, store).verdict;
  } catch {
    return null;
  }
}

/**
 * Replay of the labelled cases with a store, without an API call.
 * @param {any} store
 * @param {any} [config]
 */
export function replay(store, config = {}) {
  const cases = labelledCases(config);
  const rows = cases.map((c) => ({ task: c.task, ownerLane: c.ownerLane, proposed: c.proposed, verdict: replayVerdict(c, store) }));
  const replayable = rows.filter((r) => r.verdict);
  return {
    cases: cases.length,
    replayable: replayable.length,
    agreeOwner: replayable.length ? replayable.filter((r) => r.verdict === r.ownerLane).length / replayable.length : null,
    agreeSrpe: cases.length ? cases.filter((c) => c.proposed === c.ownerLane).length / cases.length : null,
    rows,
  };
}

/**
 * Consumes the owner's answer: labels the case (always), applies questions/weights/thresholds
 * to the store and bumps the version, completes answers missing from the stored state (one
 * call, non-fatal) and redoes the agreement. Failure never blocks the gate.
 * @param {{ task: string, runId: string, gate?: any, answer: any }} args
 * @param {{ emit?: Function, journal?: Function, config?: any, client?: any }} deps
 */
export async function calibrate({ task, runId, gate, answer }, deps = {}) {
  const emit = deps.emit || noop;
  const journal = deps.journal || noop;
  const config = deps.config || {};
  const dir = config.calibrationDir;
  const now = iso();
  const c = readCase(id, task, dir) || {
    task,
    runId: gate?.runId ?? runId,
    openedAt: gate?.openedAt ?? null,
    resolvedAt: null,
    baseVersion: BASE_VERSION,
    state: null,
    inputs: null,
    answers: null,
    evaluation: null,
    proposed: gate?.proposal?.lane ?? 'novel',
    moduleVerdict: null,
  };
  c.ownerLane = answer.lane;
  c.reasoning = String(answer.reasoning || '').trim();
  c.parameters = (Array.isArray(answer.parameters) ? answer.parameters : []).map((p) => p.id);
  c.ownerAnswer = {
    exemplar: answer.exemplar ?? null,
    units: answer.units ?? null,
    delta: answer.delta ?? null,
    weights: answer.weights ?? null,
    risks: answer.risks ?? null,
    thresholds: answer.thresholds ?? null,
  };
  c.resolvedAt = now;
  c.resolvedRunId = runId;
  c.agreeOwner = c.moduleVerdict ? c.moduleVerdict === c.ownerLane : null;
  c.agreeSrpe = c.proposed === c.ownerLane;

  const ld = loadStore(id, DEFAULT_STORE, isBaseId, dir);
  if (!ld.ok) {
    writeCase(id, task, c, dir);
    journal(`[lane-router] ${task}: case labelled ${c.ownerLane}; store invalid (${ld.issues.slice(0, 2).join('; ')}), calibration skipped`);
    return { ok: false, reason: 'invalid-store' };
  }
  const issues = answerIssues(answer, config);
  if (issues.length) {
    writeCase(id, task, c, dir);
    return { ok: false, reason: `invalid-answer: ${issues.slice(0, 3).join('; ')}` };
  }
  const store = clone(ld.store);
  const next = store.version + 1;
  const added = [];
  const changed = [];
  for (const p of Array.isArray(answer.parameters) ? answer.parameters : []) {
    const q = {
      id: p.id,
      type: p.type,
      instructions: p.instructions,
      criteria: p.criteria ?? null,
      effect: p.effect,
      addedBy: 'owner',
      fromTask: task,
      addedAt: now,
      sinceVersion: next,
    };
    const i = store.questions.findIndex((x) => x.id === p.id);
    if (i >= 0) {
      store.questions[i] = { ...store.questions[i], ...q, addedAt: store.questions[i].addedAt, changedAt: now };
      changed.push(`question:${p.id}`);
    } else {
      store.questions.push(q);
      added.push(p.id);
    }
  }
  for (const f of ['weights', 'thresholds'])
    for (const [k, v] of Object.entries(answer[f] || {}))
      if (store[f][k] !== v) {
        store[f][k] = v;
        changed.push(`${f}.${k}`);
      }
  for (const [k, v] of Object.entries(answer.risks || {}))
    if (store.risks[k]?.weight !== v.weight) {
      store.risks[k] = { ...store.risks[k], weight: v.weight };
      changed.push(`risks.${k}`);
    }
  if (added.length || changed.length) {
    store.version = next;
    store.updatedAt = now;
  }

  // Backfill: module down at the gate, or new owner questions.
  let backfill = null;
  if (c.state && config.enabled !== false) {
    const b = await builders(config, deps.client);
    if ('error' in b) backfill = `skipped (${b.error})`;
    else {
      try {
        const all = allQuestions(c.state, store, b);
        const missing = Object.keys(all).filter((k) => !c.answers?.[k]);
        if (missing.length) {
          const r = await ask(
            { state: c.state, questions: Object.fromEntries(missing.map((k) => [k, all[k]])) },
            { ...config, model: config.model || store.model },
            deps.client
          );
          if (r.ok) {
            c.answers = { ...(c.answers || {}), ...r.answers };
            c.model ||= r.model;
            backfill = `${missing.length} answer(s)`;
          } else backfill = `failed (${r.reason})`;
        }
      } catch (e) {
        backfill = `failed (${e.message})`;
      }
    }
  }
  c.storeVersionAfter = store.version;
  c.replayVerdict = replayVerdict(c, store);
  writeCase(id, task, c, dir);

  const rep = replay(store, config);
  store.stats = { cases: rep.cases, agreeOwner: rep.agreeOwner, agreeSrpe: rep.agreeSrpe, replayedAt: now };
  saveStore(id, store, dir);
  emit('decision.calibrated', {
    module: id,
    task,
    version: store.version,
    added: added.length,
    changed: changed.length,
    cases: rep.cases,
    agreeOwner: rep.agreeOwner,
  });
  journal(
    `[lane-router] ${task}: calibrated store v${store.version} (added ${added.length}, changed ${changed.length}${backfill ? `, backfill ${backfill}` : ''}); ${rep.cases} labelled case(s), module/owner agreement ${pct(rep.agreeOwner)}`
  );
  return { ok: true, version: store.version, added, changed, agreement: rep, backfill };
}

// ---- Return to the Sr. PE's plan -----------------------------------------------------

/**
 * {{lane_feedback}} block of srpe-plan.md: the last N resolved gates (owner's lane
 * vs the Sr. PE's proposal, the owner's reasoning, parameters they added).
 * @param {number} n
 * @param {any} [config]
 */
export function laneFeedback(n = 10, config = {}) {
  const cases = labelledCases(config).slice(0, Math.max(0, n));
  if (!cases.length) return 'none yet';
  const ld = loadStore(id, DEFAULT_STORE, isBaseId, config.calibrationDir);
  const qs = ld.ok ? ld.store.questions : [];
  return cases
    .map((c) => {
      const params = (c.parameters || []).map((pid) => {
        const q = qs.find((x) => x.id === pid);
        const e = q?.effect;
        const eff = e?.toward ? `toward ${e.toward} ${e.weight}${e.veto != null ? `, veto ${e.veto}` : ''}` : 'choice';
        return q ? `${pid} ("${clip(oneLine(typeof q.instructions === 'string' ? q.instructions : JSON.stringify(q.instructions)), 140)}", ${eff})` : pid;
      });
      const extra = c.ownerAnswer?.exemplar || c.ownerAnswer?.units ? `; exemplar ${c.ownerAnswer.exemplar ?? 'plan'}${c.ownerAnswer.units ? `, units ${c.ownerAnswer.units.map((u) => `${u.repo}:${u.key ?? 'none'}`).join(',')}` : ''}` : '';
      return [
        `- ${c.task} (${String(c.resolvedAt || '').slice(0, 10)}): you proposed ${c.proposed} ("${clip(oneLine(c.srpe?.lane_rationale), 160)}"); owner chose ${c.ownerLane}${c.ownerLane === c.proposed ? ' (agreed)' : ' (overruled)'}${extra}`,
        `  - owner reasoning: ${clip(oneLine(c.reasoning), 400)}`,
        `  - parameters: ${params.length ? params.join('; ') : 'none'}`,
      ].join('\n');
    })
    .join('\n');
}

/**
 * Connectivity test of --smoke: one noul question about a fixed state.
 * @param {{ emit?: Function, config?: any, client?: any }} deps
 */
export async function ping(deps = {}) {
  const config = deps.config || {};
  if (config.enabled === false) return { ok: false, reason: 'disabled' };
  const b = await builders(config, deps.client);
  if ('error' in b) {
    deps.emit?.('decision.unavailable', { module: id, reason: b.error });
    return { ok: false, reason: b.error };
  }
  const r = await ask(
    {
      state: { text: 'The loop driver checks that the lane-router decision module can reach its API.' },
      questions: { connectivity: b.noul('Does `text` describe a connectivity check?') },
    },
    config,
    deps.client
  );
  if (!r.ok) {
    deps.emit?.('decision.unavailable', { module: id, reason: r.reason, ...(r.status != null ? { status: r.status } : {}) });
    return { ok: false, reason: r.reason, status: r.status ?? null, detail: r.detail ?? null };
  }
  return { ok: true, model: r.model, ms: r.ms, answer: r.answers.connectivity?.noul ?? null };
}

// ---- CLI (probe | replay) -----------------------------------------------------------

async function cli(argv) {
  const { loadProject, readRegistry } = await import('../lib/project.mjs');
  const project = loadProject();
  const FE = project.root;
  const config = { ...(project.cfg.decisions?.laneRouter || {}) };
  config.calibrationDir ||= join(project.dataDir, 'decisions', 'calibration');
  const [cmd, file] = argv;
  const opt = (n) => {
    const i = argv.indexOf(n);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  if (cmd === 'replay') {
    const ld = loadStore(id, DEFAULT_STORE, isBaseId, config.calibrationDir);
    if (!ld.ok) {
      console.log(JSON.stringify({ ok: false, reason: 'invalid-store', issues: ld.issues }, null, 2));
      return 1;
    }
    const rep = replay(ld.store, config);
    console.log(JSON.stringify({ storeVersion: ld.store.version, ...rep, summary: agreementSummary(config) }, null, 2));
    return 0;
  }
  if (cmd !== 'probe' || !file) {
    console.log('usage: node engine/decisions/lane-router.mjs probe <loop-plan.json> --task <T> | replay   (from the project, or with --project <dir>)');
    return 2;
  }
  const factory = project.factory;
  const raw = readFileSync(resolve(file), 'utf8');
  const fenced = /```LOOP-PLAN\s*([\s\S]*?)```/.exec(raw);
  const plan = JSON.parse(fenced ? fenced[1] : raw);
  const task = opt('--task') || plan.task;
  const parsed = readRegistry(FE)?.data || {};
  const root = isObj(parsed?.entries) ? parsed.entries : isObj(parsed?.patterns) ? parsed.patterns : parsed || {};
  const registry = Object.fromEntries(Object.entries(root).filter(([, v]) => isObj(v)));
  let todo = '';
  try {
    const lines = readFileSync(join(FE, '.patternflow-ai-factory/docs/20-tasks/TODO.md'), 'utf8').split(/\r?\n/);
    const s = lines.findIndex((l) => /^#+\s/.test(l) && l.includes(`[${task}]`));
    if (s >= 0) {
      let e = lines.findIndex((l, i) => i > s && /^#+\s/.test(l));
      if (e < 0) e = lines.length;
      todo = lines.slice(s, e).join('\n');
    }
  } catch {
    /* no TODO */
  }
  const planPath = join(FE, '.patternflow-ai-factory/docs/20-tasks/plans', `${task}.md`);
  const input = {
    task,
    todo,
    plan: { ...plan, task },
    proposed: { lane: plan.lane || 'novel' },
    planText: existsSync(planPath) ? readFileSync(planPath, 'utf8') : '',
    registry,
    maxFiles: { pattern: factory.lanes?.pattern?.max_files ?? 15, mechanical: factory.lanes?.mechanical?.max_files ?? 30 },
    filesEstimate: Number.isInteger(plan.files_estimate) ? plan.files_estimate : null,
    midFlight: !!plan.lane_checks?.mid_flight,
    docOnly: plan.lane_checks?.doc_only ?? null,
    attempts: 0,
    history: { fallbackRate: 0, basis: 'probe' },
    canPattern: (units) =>
      units.length && units.every((u) => u.match !== 'none' && u.key && registry[u.key]) ? { lane: 'pattern', units } : null,
  };
  const d = await decideLane(input, { mode: 'autonomous', config, journal: (l) => console.log(l) });
  const { answers, state, evaluation, ...rest } = d;
  console.log(JSON.stringify(d.ok ? { ...rest, answers } : rest, null, 2));
  return d.ok ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href)
  cli(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (e) => {
      console.error(e?.stack || e);
      process.exit(1);
    }
  );
