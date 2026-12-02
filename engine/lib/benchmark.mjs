// Benchmark: the numbers a project can publish about its own runs, computed from the event
// ledgers alone (every run, from the working tree and the records branch). Task ids, titles,
// paths and summaries never appear in the result: only counts, costs, times and tokens.
// No dependencies: the CLI, the dashboard and the tests import it.

const LANES = ['mechanical', 'pattern', 'novel'];
const round = (n, d = 2) => (n == null || !Number.isFinite(n) ? null : Math.round(n * 10 ** d) / 10 ** d);
const sum = (xs) => xs.reduce((a, b) => a + b, 0);
const median = (xs) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const stats = (xs) => ({ n: xs.length, median: round(median(xs)), mean: round(xs.length ? sum(xs) / xs.length : null), total: round(sum(xs)) });
const ms = (e) => Date.parse(e?.ts || '') || null;

/**
 * @param {{ runId: string, events: object[] }[]} runs
 * @param {{ since?: string }} [opts] since: YYYY-MM-DD, runs that started before it are left out
 */
export function benchmark(runs, { since = null, cases = null } = {}) {
  const chosen = runs
    .map((r) => ({ ...r, start: ms(r.events.find((e) => e.kind === 'run.started')) ?? ms(r.events[0]) }))
    .filter((r) => r.events.length && (!since || (r.start && new Date(r.start).toISOString().slice(0, 10) >= since)))
    .sort((a, b) => (a.start ?? 0) - (b.start ?? 0));

  const tasks = { closed: 0, parked: 0, failed: 0, fallbacks: 0, byLane: Object.fromEntries(LANES.map((l) => [l, { usd: [], minutes: [] }])) };
  const sessions = { count: 0, usd: 0, planningUsd: 0, minutes: 0, tokensIn: 0, tokensOut: 0, usageLimited: 0, timedOut: 0, capHit: 0, failed: 0 };
  const providers = {};
  const gates = { lane: 0, decisions: 0, decided: 0, parked: 0, milestones: 0 };
  const verify = { pass: 0, fail: 0 };
  let toolCalls = 0;
  const perRun = [];

  for (const r of chosen) {
    const planning = new Set();
    let runUsd = 0;
    let closed = 0;
    let stopsForOwner = 0;
    for (const e of r.events) {
      const p = e.payload || {};
      switch (e.kind) {
        case 'session.start':
          if (String(p.role || '').startsWith('srpe')) planning.add(e.sessionId);
          {
            const k = `${p.provider || 'unknown'} ${p.model || ''}`.trim();
            providers[k] = (providers[k] || 0) + 1;
          }
          break;
        case 'session.end': {
          const usd = Number(p.costDelta ?? 0) || 0;
          sessions.count++;
          sessions.usd += usd;
          runUsd += usd;
          if (planning.has(e.sessionId)) sessions.planningUsd += usd;
          sessions.minutes += Number(p.minutes) || 0;
          sessions.tokensIn += Number(p.tokensIn) || 0;
          sessions.tokensOut += Number(p.tokensOut) || 0;
          if (p.usageLimited) sessions.usageLimited++;
          if (p.timedOut) sessions.timedOut++;
          if (p.capHit) sessions.capHit++;
          if (p.status && p.status !== 'COMPLETED') sessions.failed++;
          break;
        }
        case 'task.completed':
          if (p.status === 'done') {
            tasks.closed++;
            closed++;
            const lane = LANES.includes(p.lane) ? p.lane : 'novel';
            if (Number.isFinite(p.usd)) tasks.byLane[lane].usd.push(p.usd);
            if (Number.isFinite(p.minutes)) tasks.byLane[lane].minutes.push(p.minutes);
            if (p.fallbackFrom) tasks.fallbacks++;
          } else if (p.status === 'parked') tasks.parked++;
          else tasks.failed++;
          break;
        case 'task.parked':
          tasks.parked++;
          break;
        case 'gate.hit':
          if (p.gate === 'lane') (gates.lane++, stopsForOwner++);
          else if (p.gate === 'decision') gates.decisions++;
          else if (p.gate === 'milestone') (gates.milestones++, stopsForOwner++);
          break;
        case 'decision.resolved':
          if (p.status === 'decided') gates.decided++;
          else if (p.status === 'parked') gates.parked++;
          break;
        case 'verify.completed':
          if (p.status === 'pass') verify.pass++;
          else verify.fail++;
          break;
        case 'session.tool':
          if (p.phase === 'pre' || p.phase == null) toolCalls++;
          break;
        default:
      }
    }
    const end = ms([...r.events].reverse().find((e) => e.kind === 'run.completed' || e.kind === 'run.stopped')) ?? ms(r.events[r.events.length - 1]);
    perRun.push({ minutes: r.start && end ? (end - r.start) / 60_000 : 0, closed, usd: runUsd, unattended: stopsForOwner === 0 });
  }

  const lanes = Object.fromEntries(
    LANES.map((l) => [l, { tasks: tasks.byLane[l].usd.length || tasks.byLane[l].minutes.length, usd: stats(tasks.byLane[l].usd), minutes: stats(tasks.byLane[l].minutes) }])
  );
  const unattended = perRun.filter((x) => x.unattended);
  const longest = unattended.sort((a, b) => b.minutes - a.minutes)[0] || null;
  const mostClosed = [...perRun].sort((a, b) => b.closed - a.closed)[0] || null;
  return {
    period: chosen.length ? { from: new Date(chosen[0].start).toISOString().slice(0, 10), to: new Date(chosen[chosen.length - 1].start).toISOString().slice(0, 10) } : null,
    runs: chosen.length,
    tasks: { closed: tasks.closed, parked: tasks.parked, failed: tasks.failed, fellBackToNovel: tasks.fallbacks },
    lanes,
    sessions: {
      count: sessions.count,
      usd: round(sessions.usd),
      planningUsd: round(sessions.planningUsd),
      planningShare: sessions.usd ? round(sessions.planningUsd / sessions.usd, 3) : null,
      minutes: round(sessions.minutes, 1),
      tokensIn: sessions.tokensIn,
      tokensOut: sessions.tokensOut,
      usageLimited: sessions.usageLimited,
      timedOut: sessions.timedOut,
      capHit: sessions.capHit,
      notCompleted: sessions.failed,
    },
    usdPerClosedTask: tasks.closed ? round(sessions.usd / tasks.closed) : null,
    gates,
    verify,
    toolCalls,
    providers,
    longestUnattendedRun: longest ? { minutes: round(longest.minutes, 1), tasksClosed: longest.closed } : null,
    mostTasksInOneRun: mostClosed ? { tasksClosed: mostClosed.closed, minutes: round(mostClosed.minutes, 1) } : null,
    calibration: cases ? calibrationBands(cases) : null,
  };
}

/**
 * Calibration of the decision module: how often Jev's verdict at gate time, and the Sr. PE's
 * proposal, matched the owner's lane, per band of labelled cases in the order they were
 * answered (1-25, 26-50, ...), and cumulatively at the end of each band. Only lanes and
 * agreement are read: no task id, plan or reason.
 * @param {{ ownerLane?: string, proposed?: string, moduleVerdict?: string|null, resolvedAt?: string, excluded?: boolean }[]} cases
 * @param {{ step?: number, upTo?: number }} [opts]
 */
export function calibrationBands(cases, { step = 25, upTo = 100 } = {}) {
  const labelled = (cases || [])
    .filter((c) => c && LANES.includes(c.ownerLane) && c.excluded !== true)
    .sort((a, b) => String(a.resolvedAt || '').localeCompare(String(b.resolvedAt || '')));
  const rate = (xs, key) => {
    const with_ = key === 'jev' ? xs.filter((c) => c.moduleVerdict) : xs;
    if (!with_.length) return { n: 0, agree: 0, rate: null };
    const agree = with_.filter((c) => (key === 'jev' ? c.moduleVerdict : c.proposed) === c.ownerLane).length;
    return { n: with_.length, agree, rate: round(agree / with_.length, 3) };
  };
  const bands = [];
  for (let from = 1; from <= Math.max(upTo, labelled.length); from += step) {
    const to = from + step - 1;
    const slice = labelled.slice(from - 1, to);
    if (!slice.length) break;
    const upToHere = labelled.slice(0, to);
    bands.push({
      cases: `${from}-${Math.min(to, labelled.length)}`,
      complete: slice.length === step,
      jev: rate(slice, 'jev'),
      srpe: rate(slice, 'srpe'),
      cumulative: { cases: upToHere.length, jev: rate(upToHere, 'jev'), srpe: rate(upToHere, 'srpe') },
    });
  }
  return { labelled: labelled.length, step, bands };
}

/** The benchmark as a Markdown section a project can publish as it is. */
export function benchmarkMarkdown(b, { project = null } = {}) {
  const v = (x, unit = '') => (x == null ? 'n/a' : `${x}${unit}`);
  const usd = (x) => (x == null ? 'n/a' : `$${x.toFixed(2)}`);
  const dur = (min) => (min == null ? 'n/a' : min >= 90 ? `${round(min / 60, 1)} h` : `${round(min, 1)} min`);
  const lines = [
    `## Benchmark${project ? `: ${project}` : ''}`,
    '',
    `Computed by \`patternflow benchmark\` from the event ledgers of ${b.runs} run(s)${b.period ? `, ${b.period.from} to ${b.period.to}` : ''}. Task names are left out. Costs are what the coding CLI reported; on a subscription plan they are the equivalent API price, not a bill.`,
    '',
    '| Measure | Value |',
    '|---|---|',
    `| Runs | ${b.runs} |`,
    `| Tasks closed | ${b.tasks.closed} (${b.tasks.fellBackToNovel} fell back to \`novel\`) |`,
    `| Tasks parked for the owner, or failed | ${b.tasks.parked}, ${b.tasks.failed} |`,
    `| Sessions | ${b.sessions.count} (${dur(b.sessions.minutes)}; ${b.sessions.usageLimited} waited on a usage limit, ${b.sessions.timedOut} timed out) |`,
    `| Cost | ${usd(b.sessions.usd)} in all, ${usd(b.usdPerClosedTask)} per closed task, ${b.sessions.planningShare == null ? 'n/a' : `${Math.round(b.sessions.planningShare * 100)} %`} on planning (Sr. PE) |`,
    `| Tokens | ${b.sessions.tokensIn.toLocaleString('en-US')} in (not counting cached input), ${b.sessions.tokensOut.toLocaleString('en-US')} out |`,
    `| Lane gates, decisions escalated (decided by the Sr. PE / parked) | ${b.gates.lane}, ${b.gates.decisions} (${b.gates.decided} / ${b.gates.parked}) |`,
    `| Verify runs passed / failed | ${b.verify.pass} / ${b.verify.fail} |`,
    `| Tool calls | ${b.toolCalls.toLocaleString('en-US')} |`,
    `| Longest run with no stop for the owner | ${b.longestUnattendedRun ? `${dur(b.longestUnattendedRun.minutes)}, ${b.longestUnattendedRun.tasksClosed} task(s) closed` : 'n/a'} |`,
    `| Most tasks closed in one run | ${b.mostTasksInOneRun ? `${b.mostTasksInOneRun.tasksClosed}, in ${dur(b.mostTasksInOneRun.minutes)}` : 'n/a'} |`,
    '',
    '| Lane | Tasks closed | Cost per task, median (mean) | Minutes per task, median (mean) |',
    '|---|---:|---:|---:|',
    ...Object.entries(b.lanes).map(([lane, l]) => `| \`${lane}\` | ${l.tasks} | ${usd(l.usd.median)} (${usd(l.usd.mean)}) | ${v(l.minutes.median)} (${v(l.minutes.mean)}) |`),
    '',
    `Sessions by provider and model: ${Object.entries(b.providers).map(([k, n]) => `${k} ${n}`).join(', ') || 'none'}.`,
  ];
  const cal = b.calibration;
  if (cal) {
    const pct = (r) => (r.rate == null ? 'n/a' : `${Math.round(r.rate * 100)} % (${r.agree} of ${r.n})`);
    lines.push(
      '',
      '### Lane calibration: Jev and the Sr. PE against the owner',
      '',
      `${cal.labelled} lane gate(s) answered by the owner. Each row is a band of ${cal.step} answers in the order they were given: how often Jev's verdict at gate time, and the Sr. PE's proposal, matched the lane the owner chose. Jev is counted only where it gave a verdict.`,
      '',
      '| Answers | Jev, in the band | Sr. PE, in the band | Jev, all so far | Sr. PE, all so far |',
      '|---|---:|---:|---:|---:|',
      ...(cal.bands.length
        ? cal.bands.map((x) => `| ${x.cases}${x.complete ? '' : ' (so far)'} | ${pct(x.jev)} | ${pct(x.srpe)} | ${pct(x.cumulative.jev)} | ${pct(x.cumulative.srpe)} |`)
        : ['| none yet | n/a | n/a | n/a | n/a |'])
    );
  }
  return lines.join('\n') + '\n';
}
