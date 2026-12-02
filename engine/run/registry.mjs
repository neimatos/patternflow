// The pattern registry as the driver reads it: entries, the repos of an entry, per-repo
// fields, and the lane the Sr. PE's plan carries (LANES.md, "Who decides the lane").
// Pure: the caller passes the repos; nothing is emitted or recorded.
// pt-BR: O registry de patterns como o driver o lê: as entradas, os repos de uma entrada, os
// campos por repo e a lane que o plano do Sr. PE traz (LANES.md, "Who decides the lane").
// Puro: quem chama passa os repos; nada é emitido nem registrado.
import { isAbsolute, relative, resolve } from 'node:path';
import { firstSeedKey } from '../lib/routing.mjs';

export const LANES = ['mechanical', 'pattern', 'novel'];
const posixPath = (p) => String(p).replace(/\\/g, '/');

/**
 * @param {{ FE: string, BE: string|null, P: string, S: string|null }} repos - primary root,
 *   secondary root, and their ids
 */
export function registryTools({ FE, BE, P, S, SIDES = null }) {
  // Sides of the registry: the repos, or the areas of the primary repo (pipeline order).
  const REPO_IDS = SIDES ? SIDES.map((s) => s.id) : BE ? [S, P] : [P];
  const AREA_ROOT = Object.fromEntries((SIDES || []).filter((s) => s.repo === P && s.root !== FE).map((s) => [s.id, s.root]));
  // Registry entries: top-level keys whose value is an object. Tolerates entries
  // nested under `entries:` or `patterns:` and ignores scalar keys (version, notes).
  function registryEntries(parsed) {
    if (!parsed || typeof parsed !== 'object') return {};
    const isMap = (m) =>
      m &&
      typeof m === 'object' &&
      !Array.isArray(m) &&
      Object.values(m).every((v) => v && typeof v === 'object');
    const root = isMap(parsed.entries)
      ? parsed.entries
      : isMap(parsed.patterns)
        ? parsed.patterns
        : parsed;
    return Object.fromEntries(
      Object.entries(root).filter(
        ([, v]) => v && typeof v === 'object' && !Array.isArray(v)
      )
    );
  }
  const registryEntry = (registry, key) =>
    (key && registry?.entries?.[key]) || null;

  // Repos of an entry, secondary repo first (pipeline order). Without `repo`,
  // infers from the per-repo keys of exemplar/files/verify; else primary repo (old format).
  function entryRepos(entry) {
    if (entry?.repo === 'both') return [...REPO_IDS];
    if (REPO_IDS.includes(entry?.repo)) return [entry.repo];
    const keys = ['exemplar', 'files', 'verify'].flatMap((f) =>
      entry?.[f] && typeof entry[f] === 'object' && !Array.isArray(entry[f])
        ? Object.keys(entry[f])
        : []
    );
    const found = REPO_IDS.filter((r) => keys.includes(r));
    return found.length ? found : [P];
  }
  // A path that points into the secondary repo, written relative to the primary root
  // (the real relative path, or the conventional ../<secondary id>/).
  const SEC_PREFIXES = BE ? [...new Set([`${posixPath(relative(FE, BE))}/`, `../${S}/`])] : [];
  const isBackendRel = (p) => SEC_PREFIXES.some((x) => posixPath(p).startsWith(x));

  // Value of an entry field for a repo: accepts a string, list or
  // { frontend, backend }. A flat value belongs to the entry's only repo;
  // under `both`, the ../backend/ prefix separates what belongs to the secondary repo.
  function perRepo(entry, field, repo) {
    const v = entry?.[field];
    if (v == null) return [];
    const list = (x) =>
      (Array.isArray(x) ? x : [x]).filter((s) => typeof s === 'string');
    if (typeof v === 'object' && !Array.isArray(v))
      return v[repo] == null ? [] : list(v[repo]);
    const repos = entryRepos(entry);
    return list(v).filter((p) =>
      repos.length === 1
        ? repos[0] === repo
        : (isBackendRel(p) ? S : P) === repo
    );
  }

  // Registry path as relative to the primary repo (the allow-list resolves against FE):
  // secondary repo paths relative to its root become ../backend/<p>.
  function repoRel(repo, p) {
    // An area's paths are relative to its folder: made relative to the primary root.
    if (AREA_ROOT[repo] && typeof p === 'string' && !isAbsolute(p)) {
      const s = posixPath(p);
      const dir = posixPath(relative(FE, AREA_ROOT[repo]));
      return s === dir || s.startsWith(`${dir}/`) ? s : posixPath(relative(FE, resolve(AREA_ROOT[repo], s)));
    }
    const s = String(p);
    if (!BE || repo !== S || isBackendRel(s) || isAbsolute(s)) return s;
    return relative(FE, resolve(BE, s)).replace(/\\/g, '/');
  }

  // Units of a result without an explicit list (router, --lane, old state): one
  // per repo of the entry.
  function unitsFromEntry(key, entry) {
    if (!key || !entry) return [];
    return entryRepos(entry).map((repo) => ({
      repo,
      unit: `whole entry ${key}`,
      match: 'lookup',
      key,
      path: null,
      entry,
    }));
  }

  // Lane decided by the Sr. PE in the LOOP-PLAN (LANES.md, "Who decides the lane"). Pure:
  // emits and records nothing. Returns { routed } when the plan carries a valid lane and
  // { issue } when it does not (the fallback router runs). With --lane pattern, the forced
  // lane uses the plan's keys when all resolve.
  function laneFromPlan(plan, registry, forcedLane) {
    const lane = forcedLane || plan?.lane;
    if (!lane) return { issue: 'plan has no lane' };
    if (!LANES.includes(lane)) return { issue: `plan lane ${lane} unknown` };
    const units = (Array.isArray(plan.units) ? plan.units : [])
      .filter((u) => u && typeof u === 'object')
      .map((u) => ({
        repo: REPO_IDS.includes(u.repo) ? u.repo : null,
        unit: u.unit ?? null,
        match: u.match ?? null,
        key: u.key ?? null,
        path: u.path ?? null,
      }));
    const base = {
      lane,
      source: 'srpe',
      confidence: null,
      exemplar: plan.exemplar ?? null,
      delta: plan.delta && typeof plan.delta === 'object' ? plan.delta : {},
      standards: Array.isArray(plan.standards) ? plan.standards : [],
      verify: null,
      rationale: plan.lane_rationale || '',
      units,
    };
    if (lane !== 'pattern') return { routed: base };
    // Rule d: any unit without an analogue makes the task novel (the Sr. PE's own data).
    const gap = units.find((u) => u.match === 'none');
    if (gap) {
      if (forcedLane) return { issue: `unit without analogue: ${gap.unit}` };
      return {
        routed: {
          ...base,
          lane: 'novel',
          exemplar: null,
          rationale: `unit without analogue: ${gap.unit}`,
        },
      };
    }
    const keyless = units.find((u) => !u.key);
    if (keyless) return { issue: `unit "${keyless.unit}" names no registry key` };
    const keys = [...new Set([base.exemplar, ...units.map((u) => u.key)])].filter(
      Boolean
    );
    if (!keys.length) return { issue: 'pattern plan names no registry key' };
    if (!registry) return { issue: 'registry missing' };
    const missing = keys.find((k) => !registryEntry(registry, k));
    if (missing) return { issue: `plan exemplar ${missing} not in registry` };
    // A seed block has no code yet: nothing to copy, so the task is novel until it is built.
    const seed = firstSeedKey(keys, (k) => registryEntry(registry, k));
    if (seed) {
      if (forcedLane) return { issue: `${seed} is a seed block: not built yet` };
      return { routed: { ...base, lane: 'novel', exemplar: null, rationale: `${seed} is a seed block: not built yet` } };
    }
    const exemplar = base.exemplar || keys[0];
    const entry = registryEntry(registry, exemplar);
    // A unit without a repo (or `both`) inherits the entry's repos.
    const resolved = units.length
      ? units.flatMap((u) => {
          const e = registryEntry(registry, u.key);
          return (u.repo ? [u.repo] : entryRepos(e)).map((repo) => ({
            ...u,
            repo,
            entry: e,
          }));
        })
      : unitsFromEntry(exemplar, entry);
    return { routed: { ...base, exemplar, entry, units: resolved } };
  }
  return { registryEntries, registryEntry, entryRepos, isBackendRel, perRepo, repoRel, unitsFromEntry, laneFromPlan };
}
