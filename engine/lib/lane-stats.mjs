// Adaptive reference for cost and time per lane of the L3 loop (.patternflow-ai-factory/loop).
// Blocks nothing: the driver shows the reference in task.picked and warns when a
// task exceeds it. Samples live in loop/lane-stats.json (versioned).
// Task shape = kind of the exemplar's registry entry (page | extension, or
// none without an exemplar) + repos touched (frontend | backend | both).
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

export function emptyStats() {
  return { version: 1, samples: [], fallbacks: [] };
}

export function loadStats(path) {
  if (!existsSync(path)) return emptyStats();
  try {
    const s = JSON.parse(readFileSync(path, 'utf8'));
    return {
      ...emptyStats(),
      ...s,
      samples: Array.isArray(s.samples) ? s.samples : [],
      fallbacks: Array.isArray(s.fallbacks) ? s.fallbacks : [],
    };
  } catch {
    return emptyStats();
  }
}

export function saveStats(path, stats) {
  writeFileSync(path, JSON.stringify(stats, null, 2) + '\n');
}

// Repo list -> shape label.
export function repoSet(repos) {
  const r = [...new Set(repos || [])].filter(Boolean);
  if (r.length > 1) return 'both';
  return r[0] || 'primary';
}

// kind of the routing exemplar; without an exemplar, that of one unit (page beats
// extension, because a page unit dominates the cost); with nothing, none.
export function taskKind(routed) {
  if (routed?.entry?.kind) return String(routed.entry.kind);
  const kinds = (routed?.units || []).map((u) => u?.entry?.kind).filter(Boolean);
  if (kinds.includes('page')) return 'page';
  return kinds[0] ? String(kinds[0]) : 'none';
}

const round = (n, d) => Math.round(n * 10 ** d) / 10 ** d;

// Running average of the lane's samples, from the most specific group to the broadest:
// lane+kind+repos, lane+repos, lane, and finally the configured seed.
export function referenceFor(stats, lane, shape, seed = {}) {
  const pool = (stats?.samples || []).filter((s) => s.lane === lane);
  const tiers = [
    [(s) => s.kind === shape.kind && s.repos === shape.repos, `${lane}:${shape.kind}:${shape.repos}`],
    [(s) => s.repos === shape.repos, `${lane}:${shape.repos}`],
    [() => true, lane],
  ];
  for (const [match, label] of tiers) {
    const hit = pool.filter(match);
    if (!hit.length) continue;
    const avg = (k) => hit.reduce((a, s) => a + (Number(s[k]) || 0), 0) / hit.length;
    return {
      usd: round(avg('usd'), 2),
      minutes: round(avg('minutes'), 1),
      basis: `avg of ${hit.length} ${label}`,
      samples: hit.length,
    };
  }
  return {
    usd: seed.usd ?? null,
    minutes: seed.minutes ?? null,
    basis: 'seed',
    samples: 0,
  };
}

// Task completed in its own lane: feeds the average.
export function addSample(stats, s) {
  stats.samples.push({
    task: s.task,
    lane: s.lane,
    kind: s.kind,
    repos: s.repos,
    usd: round(Number(s.usd) || 0, 3),
    minutes: round(Number(s.minutes) || 0, 1),
    sessions: s.sessions ?? null,
    runId: s.runId ?? null,
    date: s.date ?? new Date().toISOString().slice(0, 10),
  });
  return stats;
}

// Lane that failed and fell back to the novel path: record only, never enters the average.
export function addFallback(stats, f) {
  stats.fallbacks.push({
    task: f.task,
    from: f.from,
    kind: f.kind,
    repos: f.repos,
    stop: f.stop ?? null,
    laneUsd: round(Number(f.laneUsd) || 0, 3),
    laneMinutes: round(Number(f.laneMinutes) || 0, 1),
    totalUsd: round(Number(f.totalUsd) || 0, 3),
    totalMinutes: round(Number(f.totalMinutes) || 0, 1),
    outcome: f.outcome,
    runId: f.runId ?? null,
    date: f.date ?? new Date().toISOString().slice(0, 10),
  });
  return stats;
}
