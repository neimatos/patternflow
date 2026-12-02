// CI tiers: how much a pull request is tested, decided by the Sr. PE when it plans the task
// and raised, never lowered, by what the diff actually touches.
//
//   0  the feature is not complete yet: the loop's own checks are enough, CI runs nothing
//   1  a completed feature, shallow change: tests related to the changed files only
//   2  a completed feature, business logic or critical code: the full suite of the
//      workspaces touched and of those that use them
//   3  promotion (develop to staging): every workspace, full
//
// The plan's `ci` block becomes pull request labels (`ci:<tier>`, `ci-ws:<workspace>`);
// `patternflow ci` reads them in the project's CI, checks them against the diff and runs
// the commands of factory.config.json `ci.workspaces`. No dependencies: the driver, the
// CLI and the tests import it.

export const CI_TIERS = [0, 1, 2, 3];
export const CI_DEFAULTS = { labelPrefix: 'ci:', workspaceLabelPrefix: 'ci-ws:', defaultTier: 2, criticalTier: 2, critical: [], workspaces: {} };

/** The `ci` section of the factory config, with defaults. */
export function ciConfig(factory = {}) {
  const c = factory?.ci && typeof factory.ci === 'object' ? factory.ci : {};
  return { ...CI_DEFAULTS, ...c, workspaces: c.workspaces || {}, critical: c.critical || [] };
}

/** Problems of a `ci` section; an empty list means valid. */
export function ciConfigIssues(factory = {}) {
  if (factory?.ci === undefined) return [];
  const c = ciConfig(factory);
  const out = [];
  for (const k of ['defaultTier', 'criticalTier']) if (!CI_TIERS.includes(c[k])) out.push(`ci.${k} must be 0, 1, 2 or 3`);
  if (!Array.isArray(c.critical) || !c.critical.every((p) => typeof p === 'string' && p)) out.push('ci.critical must be a list of path patterns');
  for (const [name, w] of Object.entries(c.workspaces)) {
    if (!/^[\w.-]+$/.test(name)) out.push(`ci.workspaces: "${name}" must be letters, digits, dot, dash or underscore`);
    if (!w || !Array.isArray(w.paths) || !w.paths.length) out.push(`ci.workspaces.${name}.paths must list the path patterns it owns`);
    for (const k of ['setup', 'check', 'related', 'full']) if (w?.[k] !== undefined && typeof w[k] !== 'string') out.push(`ci.workspaces.${name}.${k} must be a command`);
    for (const u of w?.uses || []) if (!c.workspaces[u]) out.push(`ci.workspaces.${name}.uses: no workspace "${u}"`);
  }
  return out;
}

/**
 * The plan's `ci` block, checked: `{ tier, workspaces, reason }`, or the reason it is invalid.
 *
 * @param {any} ci - LOOP-PLAN `ci`
 * @param {object} [cfg] - ciConfig()
 * @returns {{ ok: true, ci: { tier: number, workspaces: string[], reason: string } } | { ok: false, error: string }}
 */
export function planCi(ci, cfg = CI_DEFAULTS) {
  if (ci === undefined || ci === null) return { ok: false, error: 'the plan has no ci block' };
  if (typeof ci !== 'object') return { ok: false, error: 'ci must be an object' };
  if (!CI_TIERS.includes(ci.tier)) return { ok: false, error: 'ci.tier must be 0, 1, 2 or 3' };
  const ws = ci.workspaces ?? [];
  if (!Array.isArray(ws) || !ws.every((w) => typeof w === 'string')) return { ok: false, error: 'ci.workspaces must be a list of workspace names' };
  const known = Object.keys(cfg.workspaces || {});
  const unknown = known.length ? ws.filter((w) => !known.includes(w)) : [];
  if (unknown.length) return { ok: false, error: `ci.workspaces: unknown ${unknown.join(', ')} (factory.config.json ci.workspaces: ${known.join(', ')})` };
  return { ok: true, ci: { tier: ci.tier, workspaces: [...new Set(ws)], reason: String(ci.reason || '').slice(0, 300) } };
}

/** Pull request labels of a CI decision. */
export function ciLabels(ci, cfg = CI_DEFAULTS) {
  return [`${cfg.labelPrefix}${ci.tier}`, ...ci.workspaces.map((w) => `${cfg.workspaceLabelPrefix}${w}`)];
}

/** The CI decision in a pull request's labels, or null when it has none. */
export function fromLabels(labels, cfg = CI_DEFAULTS) {
  const list = (Array.isArray(labels) ? labels : String(labels || '').split(',')).map((l) => l.trim()).filter(Boolean);
  const tiers = list.filter((l) => l.startsWith(cfg.labelPrefix)).map((l) => Number(l.slice(cfg.labelPrefix.length))).filter((n) => CI_TIERS.includes(n));
  if (!tiers.length) return null;
  const workspaces = list.filter((l) => l.startsWith(cfg.workspaceLabelPrefix)).map((l) => l.slice(cfg.workspaceLabelPrefix.length));
  return { tier: Math.max(...tiers), workspaces, reason: 'labels' };
}

/** A path pattern as a regular expression: `**` any folders, `*` within one folder. */
export function globRe(pattern) {
  const p = String(pattern).replace(/^\.\//, '');
  let re = '';
  for (let i = 0; i < p.length; i++) {
    const ch = p[i];
    if (ch === '*' && p[i + 1] === '*') {
      re += p[i + 2] === '/' ? '(?:.*/)?' : '.*';
      i += p[i + 2] === '/' ? 2 : 1;
    } else if (ch === '*') re += '[^/]*';
    else if (ch === '?') re += '[^/]';
    else re += ch.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  // a folder pattern ("backend/" or "backend") covers what is inside it
  return new RegExp(`^${re}${p.endsWith('/') ? '.*' : '(?:/.*)?'}$`);
}
const matchesAny = (file, patterns) => patterns.some((p) => globRe(p).test(file));

/** Workspaces whose paths hold the file. */
export function workspacesOf(file, cfg) {
  return Object.entries(cfg.workspaces).filter(([, w]) => matchesAny(file, w.paths)).map(([name]) => name);
}

/** The workspaces plus every workspace that uses one of them, transitively. */
export function withDependents(names, cfg) {
  const out = new Set(names);
  let grew = true;
  while (grew) {
    grew = false;
    for (const [name, w] of Object.entries(cfg.workspaces))
      if (!out.has(name) && (w.uses || []).some((u) => out.has(u))) {
        out.add(name);
        grew = true;
      }
  }
  return [...out];
}

/**
 * The tier and workspaces CI runs: the planned decision, raised where the diff goes further.
 * Never lowered. `raised` says why, for the record.
 *
 * @param {{ planned: { tier: number, workspaces: string[] } | null, files: string[], cfg: object, promotion?: boolean }} o
 * @returns {{ planned: object|null, tier: number, workspaces: string[], raised: string[], files: string[] }}
 */
export function decideCi({ planned, files, cfg, promotion = false }) {
  const raised = [];
  let tier = planned ? planned.tier : cfg.defaultTier;
  if (!planned) raised.push(`no ci label: the default tier ${cfg.defaultTier}`);
  const touched = [...new Set(files.flatMap((f) => workspacesOf(f, cfg)))];
  let workspaces = planned?.workspaces?.length ? [...planned.workspaces] : [...touched];
  const critical = files.filter((f) => matchesAny(f, cfg.critical));
  if (critical.length && tier < cfg.criticalTier) {
    raised.push(`critical paths changed (${critical.slice(0, 5).join(', ')}${critical.length > 5 ? ', ...' : ''}): tier ${tier} -> ${cfg.criticalTier}`);
    tier = cfg.criticalTier;
  }
  const unplanned = touched.filter((w) => !workspaces.includes(w));
  if (unplanned.length) {
    raised.push(`workspaces changed but not planned: ${unplanned.join(', ')}`);
    workspaces.push(...unplanned);
    if (tier < 1) {
      raised.push('tier 0 -> 1: the change reaches beyond the planned workspaces');
      tier = 1;
    }
  }
  if (promotion && tier < 3) {
    raised.push(`promotion: tier ${tier} -> 3`);
    tier = 3;
  }
  if (tier === 3) workspaces = Object.keys(cfg.workspaces);
  else if (tier === 2) workspaces = withDependents(workspaces, cfg);
  return { planned: planned || null, tier, workspaces, raised, files };
}

const quote = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;

/**
 * The commands of a decision, in order: per workspace, setup, check, then related tests
 * (tier 1, with the workspace's changed files) or the full suite (tiers 2 and 3).
 * `{files}` is the changed files under the workspace's `root`, relative to it.
 *
 * @returns {{ workspace: string, step: string, command: string }[]}
 */
export function ciCommands(decision, cfg) {
  if (decision.tier === 0) return [];
  const out = [];
  for (const name of decision.workspaces) {
    const w = cfg.workspaces[name];
    if (!w) continue;
    const root = String(w.root || '').replace(/\/+$/, '');
    const mine = decision.files.filter((f) => matchesAny(f, w.paths)).map((f) => (root && f.startsWith(`${root}/`) ? f.slice(root.length + 1) : f));
    const add = (step, cmd) => cmd && out.push({ workspace: name, step, command: cmd.replaceAll('{files}', mine.map(quote).join(' ')) });
    add('setup', w.setup);
    add('check', w.check);
    if (decision.tier === 1) {
      if (mine.length) add('related', w.related);
    } else add('full', w.full);
  }
  return out;
}

/** A Markdown report of a decision and its results, for the CI summary and the benchmark. */
export function ciReport(decision, results = []) {
  const lines = [
    `## PatternFlow CI: tier ${decision.tier}`,
    '',
    `- planned: ${decision.planned ? `tier ${decision.planned.tier}, ${decision.planned.workspaces.join(', ') || 'no workspace named'}` : 'none (no ci label)'}`,
    `- runs: ${decision.workspaces.join(', ') || 'nothing'}`,
    `- changed files: ${decision.files.length}`,
    ...(decision.raised.length ? ['- raised:', ...decision.raised.map((r) => `  - ${r}`)] : ['- raised: no, the diff matches the plan']),
  ];
  if (results.length) {
    lines.push('', '| Workspace | Step | Result | Seconds |', '|---|---|---|---|');
    for (const r of results) lines.push(`| ${r.workspace} | ${r.step} | ${r.ok ? 'ok' : 'FAIL'} | ${r.seconds} |`);
  }
  return lines.join('\n') + '\n';
}
