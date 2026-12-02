#!/usr/bin/env node
// Unattended loop driver (autonomy L3) of PatternFlow.
// Decides nothing. Starts one fresh Claude Code session per task or subtask,
// routes escalations to the persistent Sr. Principal Engineer session, resumes
// sessions after account usage limits, journals everything.
// Protocol: .patternflow-ai-factory/docs/50-standards/UNATTENDED-L3.md
// The engine holds code only; the project's config and run data live in
// <primary repo>/.patternflow-ai-factory (see lib/project.mjs).
// pt-BR: Driver do loop não assistido (autonomia L3) do PatternFlow.
// Não decide nada. Abre uma sessão nova do Claude Code por tarefa ou subtarefa,
// encaminha as escalações para a sessão persistente do Sr. Principal Engineer, retoma
// as sessões depois dos limites de uso da conta e registra tudo no journal.
// Protocolo: .patternflow-ai-factory/docs/50-standards/UNATTENDED-L3.md
// O engine guarda só código; a config e os dados de execução do projeto ficam em
// <repo principal>/.patternflow-ai-factory (veja lib/project.mjs).
// Usage:  patternflow run [--project <dir>] [--once] [--task T-ID] [--lane mechanical|pattern|novel] [--smoke] [--reset-srpe]
//         [--lane-gate open|closed] [--lane-gate-timeout <min>] [--lane-gate-exit] [--approve <milestone>]
//         [--target-base-branch <base>-<name>] [--direct-change-adhoc <file>] [--help]
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync, appendFileSync, renameSync } from 'node:fs'; // [events] readdirSync, unlinkSync
import { delimiter, dirname, join, resolve, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { loadProject, PACKAGE_DIR } from './lib/project.mjs';
import { DEFAULT_RECORDS_BRANCH } from './lib/records.mjs';
import { loadProvider } from './providers/index.mjs';
import { extractBlock } from './run/text.mjs';
import { killTree, sweepOrphans as sweepProcesses } from './run/processes.mjs';
import { git, remoteRefChanges } from './run/git.mjs';
import { LANES, registryTools } from './run/registry.mjs';
import { promptLoader } from './run/prompts.mjs';
import { restoreKit } from './lib/session-guard.mjs';
import { redact, redactValue } from './lib/redact.mjs';
import { i18nConfig, untranslated, journalInOwnerLanguage } from './lib/i18n.mjs';
import { srpeLabels } from './lib/srpe.mjs';
import { acquireRunLock, releaseRunLock } from './lib/run-lock.mjs';
import { normalizeSubtasks } from './lib/subtasks.mjs';
import { sealRun } from './lib/seal.mjs'; // [seal]
import { DONE_DEFAULTS } from './lib/done-archive.mjs'; // [done-archive]
 // [ci]
import { identityFor, kindLines, resolveSigning, signingConfig } from './lib/signing.mjs'; // [signing]
import { relativeRefs, syncAgents } from './lib/agents.mjs'; // [paths]
import { ADHOC_FORMAT, ADHOC_OPEN, parseAdhocRequests } from './lib/adhoc.mjs'; // [adhoc]
import { boundBranch } from './lib/task-base.mjs'; // [task-base]
import { isTargetBase } from './lib/target-base.mjs'; // [target-base] [base-sync]
 // [lanes]
import * as laneRouter from './decisions/lane-router.mjs'; // [decisions]
import { decisionsAvailable } from './decisions/client.mjs'; // [decisions]
import { bindRun as bind_control, checkReference, drainControl, persistMeter } from './run/control.mjs';
import { bindRun as bind_sessions, ensureSrpe, publishRunRecords, runSession, runWithUsageRecovery, srpe, writeSessionSettings } from './run/sessions.mjs';
import { bindRun as bind_branches, archiveDone, branchNames, captureLaneAttempt, gitSwitch, markRunning, prepareBranches, prepareTargetBase, repoRoot, returnToBase, settleBranches, snapshotRemoteRefs, syncStaleDevelop, taskRepos } from './run/branches.mjs';
import { bindRun as bind_task, runTask } from './run/task.mjs';
import { bindRun as bind_planning, entryText, ignoredNote, loadRegistry, planFile, route, taskRunsHere, todoItem, unitsBrief } from './run/planning.mjs';
import { bindRun as bind_lane_gate, laneFeedbackBlock, openLaneGate, passLaneGate, runGatedTask, withOwnerCopy } from './run/lane-gate.mjs';
import { bindRun as bind_lanes, inFlightTask, referenceSeed, routedForState, routedFromState, runMechanicalTask, runPatternTask, savedRouting } from './run/lanes.mjs';
import { bindRun as bind_execute, ciEvent, executeTask } from './run/execute.mjs';
import { bindRun as bind_publish, awaitSubtaskMerges, publishSubtask, publishTask, recordLaneOutcome } from './run/publish.mjs';
import { bindRun as bind_adhoc, ownerCopy, runAdhocRequests } from './run/adhoc.mjs';

// The parts of the driver in engine/run/ read and change the run through this object:
// getters (and setters for the `let` state), so each sees the current value.
const RUN = {
  get ABORT_GATE_WAIT() { return ABORT_GATE_WAIT; },
  set ABORT_GATE_WAIT(v) { ABORT_GATE_WAIT = v; },
  get ADHOC_REQUESTS() { return ADHOC_REQUESTS; },
  set ADHOC_REQUESTS(v) { ADHOC_REQUESTS = v; },
  get ARCHIVE_REL() { return ARCHIVE_REL; },
  get BASE() { return BASE; },
  get BE() { return BE; },
  get BRANCH_PREFIX() { return BRANCH_PREFIX; },
  get DATA() { return DATA; },
  get DONE_CFG() { return DONE_CFG; },
  get DONE_REL() { return DONE_REL; },
  get DRIVER_OWNED() { return DRIVER_OWNED; },
  get FE() { return FE; },
  get FORCED_TASK() { return FORCED_TASK; },
  set FORCED_TASK(v) { FORCED_TASK = v; },
  get GATE_WAIT() { return GATE_WAIT; },
  set GATE_WAIT(v) { GATE_WAIT = v; },
  get HAS_AREAS() { return HAS_AREAS; },
  get I18N() { return I18N; },
  get KIT_ID() { return KIT_ID; },
  get LANE_GATE() { return LANE_GATE; },
  get LANE_GATE_EXIT() { return LANE_GATE_EXIT; },
  get LANE_GATE_TIMEOUT_MIN() { return LANE_GATE_TIMEOUT_MIN; },
  get LINT_NEW() { return LINT_NEW; },
  get LR() { return LR; },
  get MAIN() { return MAIN; },
  get METER() { return METER; },
  set METER(v) { METER = v; },
  get NEVER_ON() { return NEVER_ON; },
  get P() { return P; },
  get PAUSED() { return PAUSED; },
  set PAUSED(v) { PAUSED = v; },
  get PROJECT() { return PROJECT; },
  set PROJECT(v) { PROJECT = v; },
  get PROVIDER() { return PROVIDER; },
  set PROVIDER(v) { PROVIDER = v; },
  get PUBLISH_ENV() { return PUBLISH_ENV; },
  get RECORDS() { return RECORDS; },
  get RECORDS_LAST() { return RECORDS_LAST; },
  set RECORDS_LAST(v) { RECORDS_LAST = v; },
  get REPO_PAIRS() { return REPO_PAIRS; },
  get RESUMABLE() { return RESUMABLE; },
  get RUN_SESSIONS() { return RUN_SESSIONS; },
  get S() { return S; },
  get SIDE_IDS() { return SIDE_IDS; },
  get SIGN() { return SIGN; },
  get SKIP_TASK() { return SKIP_TASK; },
  set SKIP_TASK(v) { SKIP_TASK = v; },
  get SRPE() { return SRPE; },
  get STOP_RUN() { return STOP_RUN; },
  set STOP_RUN(v) { STOP_RUN = v; },
  get TARGET_BASE() { return TARGET_BASE; },
  get TASK_ID() { return TASK_ID; },
  get TASK_LINES() { return TASK_LINES; },
  get activeDir() { return activeDir; },
  get awaitSubtaskMerges() { return awaitSubtaskMerges; },
  get branchNames() { return branchNames; },
  get captureLaneAttempt() { return captureLaneAttempt; },
  get cfg() { return cfg; },
  get checkReference() { return checkReference; },
  get ciEvent() { return ciEvent; },
  get controlDir() { return controlDir; },
  get current() { return current; },
  set current(v) { current = v; },
  get drainControl() { return drainControl; },
  get emit() { return emit; },
  get eventsCurrent() { return eventsCurrent; },
  get eventsLedger() { return eventsLedger; },
  get eventsLedgerDir() { return eventsLedgerDir; },
  get executeTask() { return executeTask; },
  get factory() { return factory; },
  get feRel() { return feRel; },
  get fragment() { return fragment; },
  get gatesDir() { return gatesDir; },
  get gitSwitch() { return gitSwitch; },
  get guardKit() { return guardKit; },
  get here() { return here; },
  get interpolate() { return interpolate; },
  get isBackendRel() { return isBackendRel; },
  get journal() { return journal; },
  get journalDir() { return journalDir; },
  get journalPath() { return journalPath; },
  get kitRepos() { return kitRepos; },
  get laneFromPlan() { return laneFromPlan; },
  get loadRegistry() { return loadRegistry; },
  get markMilestoneApproved() { return markMilestoneApproved; },
  get markRunning() { return markRunning; },
  get now() { return now; },
  get openLaneGate() { return openLaneGate; },
  get opt() { return opt; },
  get ownerCopy() { return ownerCopy; },
  get park() { return park; },
  get perRepo() { return perRepo; },
  get persistMeter() { return persistMeter; },
  get planFile() { return planFile; },
  get posixPath() { return posixPath; },
  get prepareBranches() { return prepareBranches; },
  get prompt() { return prompt; },
  get promptFile() { return promptFile; },
  get publishRunRecords() { return publishRunRecords; },
  get publishSubtask() { return publishSubtask; },
  get publishTask() { return publishTask; },
  get recordLaneOutcome() { return recordLaneOutcome; },
  get referenceSeed() { return referenceSeed; },
  get registryEntries() { return registryEntries; },
  get registryEntry() { return registryEntry; },
  get repoRel() { return repoRel; },
  get repoRoot() { return repoRoot; },
  get reportPushes() { return reportPushes; },
  get returnToBase() { return returnToBase; },
  get routedForState() { return routedForState; },
  get routedFromState() { return routedFromState; },
  get runId() { return runId; },
  get runMechanicalTask() { return runMechanicalTask; },
  get runPatternTask() { return runPatternTask; },
  get runSession() { return runSession; },
  get runSpent() { return runSpent; },
  set runSpent(v) { runSpent = v; },
  get runTask() { return runTask; },
  get runTasksDone() { return runTasksDone; },
  set runTasksDone(v) { runTasksDone = v; },
  get runWithUsageRecovery() { return runWithUsageRecovery; },
  get saveState() { return saveState; },
  get settleBranches() { return settleBranches; },
  get sideRepo() { return sideRepo; },
  get sideRoot() { return sideRoot; },
  get sleep() { return sleep; },
  get snapshotRemoteRefs() { return snapshotRemoteRefs; },
  get srpe() { return srpe; },
  get state() { return state; },
  get stateDir() { return stateDir; },
  get statsPath() { return statsPath; },
  get sweepOrphans() { return sweepOrphans; },
  get taskRepos() { return taskRepos; },
  get taskRunsHere() { return taskRunsHere; },
  get todoItem() { return todoItem; },
  get unitsBrief() { return unitsBrief; },
  get unitsFromEntry() { return unitsFromEntry; },
  get withOwnerCopy() { return withOwnerCopy; },
  get writeSessionSettings() { return writeSessionSettings; },
};
bind_control(RUN);
bind_sessions(RUN);
bind_branches(RUN);
bind_task(RUN);
bind_planning(RUN);
bind_lane_gate(RUN);
bind_lanes(RUN);
bind_execute(RUN);
bind_publish(RUN);
bind_adhoc(RUN); // [decisions]

const here = dirname(fileURLToPath(import.meta.url)); // engine code: hooks, lib, prompts
const args = process.argv.slice(2);
const flag = (n) => args.includes(n);
const opt = (n) => {
  const i = args.indexOf(n);
  return i >= 0 ? args[i + 1] : undefined;
};
const HELP = flag('--help') || flag('-h');

// Project: config, registry and run data under <primary repo>/.patternflow-ai-factory. --help needs none.
let PROJECT = null;
try {
  PROJECT = loadProject();
} catch (e) {
  if (!HELP) {
    console.error(String(e.message || e));
    process.exit(2);
  }
}
const cfg = PROJECT?.cfg || {};
// Model names are tiers (strong, balanced, fast) or exact ids; the provider maps them.
cfg.models = { srpe: 'strong', srpeEffort: 'medium', task: 'balanced', taskEffort: 'medium', ...(cfg.models || {}) };
cfg.caps ||= {};
cfg.alwaysAllow ||= [];
// The Sr. PE's name in messages: "Grace (Sr. PE)" when the project named it, else "Sr. PE".
const SRPE = srpeLabels(cfg);
// The coding CLI that runs the sessions (loop.config.json `provider`; Claude Code by default).
let PROVIDER = null;
try {
  PROVIDER = loadProvider(cfg);
} catch (e) {
  if (!HELP) {
    console.error(String(e.message || e));
    process.exit(2);
  }
}
cfg.maxTasksPerRun ??= 50;
cfg.maxAttemptsPerTask ??= 2;
// Human config: lanes, router, exemplars, budgets, events.emit_*, verify.
const factory = PROJECT?.factory || {};
// Repositories. The primary repo holds .patternflow-ai-factory; the secondary one is optional.
// P and S are the repo ids used in the registry, in plans and in branch maps.
const FE = PROJECT?.root || process.cwd();
const BE = PROJECT?.repos.secondary?.root || null;
const P = PROJECT?.repos.primary.name || 'app';
const S = PROJECT?.repos.secondary?.name || null;
const REPO_PAIRS = BE ? [[P, FE], [S, BE]] : [[P, FE]];
// [areas] Sides of the registry: the repos, or the areas of the primary repo (frontend/,
// backend/). Units, entries and verify go by side; branches and commits by repo.
const SIDES = PROJECT?.sides || REPO_PAIRS.map(([id, root]) => ({ id, repo: id, root })).reverse();
const SIDE_IDS = SIDES.map((s) => s.id);
const sideOf = (id) => SIDES.find((s) => s.id === id) || null;
const sideRepo = (id) => sideOf(id)?.repo || id;
const sideRoot = (id) => sideOf(id)?.root || (BE && id === S ? BE : FE);
const HAS_AREAS = SIDES.some((s) => s.repo === P && s.root !== FE);
const posixPath = (p) => String(p).replace(/\\/g, '/');
// Project base branch (tasks start from it and merge into it). Exported so the libs and
// the hooks of every session resolve the same value.
const MAIN = PROJECT?.baseBranch || 'main';
process.env.FACTORY_BASE_BRANCH = MAIN;
const DATA = PROJECT?.dataDir || join(FE, '.patternflow-ai-factory', 'loop'); // run data of the project
process.env.FACTORY_LOOP_DATA = DATA;
const CLI = `node "${posixPath(join(PACKAGE_DIR, 'bin', 'patternflow.mjs'))}"`;
// [paths] `patternflow` on the PATH of the driver and of every session, whatever the install
// (npm, plugin, vendored copy): verify commands, prompts and agents name the CLI that way.
if (!HELP) {
  try {
    const shimDir = join(DATA, 'state', 'bin');
    mkdirSync(shimDir, { recursive: true });
    const target = join(PACKAGE_DIR, 'bin', 'patternflow.mjs');
    writeFileSync(join(shimDir, 'patternflow'), `#!/bin/sh\nexec "${process.execPath}" "${target}" "$@"\n`, { mode: 0o755 });
    writeFileSync(join(shimDir, 'patternflow.cmd'), `@"${process.execPath}" "${target}" %*\r\n`);
    process.env.PATH = `${shimDir}${delimiter}${process.env.PATH || ''}`;
  } catch {
    /* a read-only checkout: sessions use the full command the prompts carry */
  }
}

// [events] Paths for the NDJSON stream and the control channel. The durable ledger is
// one file per run next to the journal (events.perRunLedgerDir); path set after runId.
const eventsCurrent = resolve(
  FE,
  cfg.events?.current || '.patternflow-ai-factory/state/events/current.ndjson'
);
const eventsLedgerDir = resolve(
  FE,
  cfg.events?.perRunLedgerDir || '.patternflow-ai-factory/loop/journal'
);
const controlDir = resolve(FE, cfg.control?.dir || '.patternflow-ai-factory/state/control');

const stateDir = join(DATA, 'state');
const journalDir = join(DATA, 'journal');
// Prompts: engine/prompts, or a file of the same name in <data>/prompts (project override).
const PROMPTS = promptLoader({ dirs: [join(DATA, 'prompts'), join(here, 'prompts')] });
const promptFile = PROMPTS.file;
const statePath = join(stateDir, 'state.json');
// [lanes] Cost/time samples per lane: tracked, outside the ignored state/ folder.
const statsPath = join(DATA, 'lane-stats.json');
const LINT_NEW = `${CLI} lint-new`;

// --help exits before any side effect (event stream, state, journal).
const USAGE = `Usage: patternflow run [options]

  --project <dir>             primary repo root (default: nearest folder with .patternflow-ai-factory)
  --once                      run one task, then stop
  --task <T-ID>               plan and run this task (a pending lane gate is resolved first)
  --lane <mechanical|pattern|novel>   force the lane of every task in this run
  --lane-gate <open|closed>   lane gate for this run (overrides FACTORY_LANE_GATE and
                              loop.config.json decisions.laneRouter.humanGate): open holds
                              every novel task for the owner; closed lets them through, only
                              with the decision module on and enough labelled cases
  --lane-gate-timeout <min>   stop the run when a lane gate gets no valid answer within
                              <min> minutes (default: wait without a timeout)
  --lane-gate-exit            stop the run at a lane gate with no valid answer yet, so the
                              owner answers in chat (cloud; also FACTORY_LANE_GATE_EXIT=1)
  --approve <milestone>       approve a milestone and continue
  --pr-per-subtask            with --task: publish each finished subtask as its own PR and
                              stop the run; the next run starts the next subtask only after
                              the published commits are on the remote base branch (kept in state)
  --target-base-branch <base>-<name>
                              exception for a milestone that is not closed: the code of every
                              task of this run starts from, merges into and is published to
                              this branch (<base branch>-<name>);
                              TODO, DONE, plans and journals still go to the base branch. Pass the
                              same value on every rerun of the milestone's tasks. A task whose
                              TODO entry is bound to a <base>-* branch runs only with that
                              flag; any other run ignores it
  --direct-change-adhoc <file>
                              small change that is not worth a TODO entry. <file> (or the text
                              itself) holds one or more blocks
                                exec --adhoc-task
                                <text of the change>
                                end exec;
                              each goes to the task-orchestrator agent, which assigns the agent
                              that makes it; the task is added straight to DONE. Runs alone
                              (not with --task or --approve) and honours --target-base-branch
  --smoke                     hooks/result-contract smoke test plus a lane-router ping
  --reset-srpe                forget the Sr. PE session (fresh bootstrap)
  --help                      print this text and exit`;
if (HELP) {
  console.log(USAGE);
  process.exit(0);
}

// [target-base] Per-milestone exception: without the flag the base is the base branch and nothing changes. An
// invalid value exits before any side effect (event stream, state, journal).
const TARGET_BASE = opt('--target-base-branch') ?? null;
if (flag('--target-base-branch') && !isTargetBase(TARGET_BASE)) {
  console.error(
    `--target-base-branch ${TARGET_BASE ?? ''}: expected ${MAIN}-<name>\n\n${USAGE}`
  );
  process.exit(2);
}
const BASE = TARGET_BASE || MAIN;
// Text the prompts receive at the end of the branch rules: empty without the flag.
const TARGET_NOTE = TARGET_BASE
  ? ` Target base branch of this run: \`${TARGET_BASE}\`. Wherever these rules say \`${MAIN}\` for the branch tasks start from, merge into, publish to and lint against, read \`${TARGET_BASE}\`; commits on \`${MAIN}\` stay forbidden.`
  : '';

// [adhoc] Direct change (--direct-change-adhoc <file|text>): `exec --adhoc-task` ... `end exec;`
// blocks. An invalid format or a combined flag exits before any side effect.
let ADHOC_REQUESTS = null;
if (flag('--direct-change-adhoc')) {
  const src = opt('--direct-change-adhoc');
  let text = null;
  if (src && !src.startsWith('--')) {
    if (src.trimStart().startsWith(ADHOC_OPEN)) text = src;
    else if (existsSync(resolve(src))) text = readFileSync(resolve(src), 'utf8');
  }
  const parsed =
    text === null
      ? {
          ok: false,
          error: src && !src.startsWith('--') ? `"${src}" is neither a file nor a block` : 'needs a file (or the text itself) with the request',
        }
      : parseAdhocRequests(text);
  const alone = ['--task', '--approve', '--pr-per-subtask', '--smoke', '--reset-srpe'].find((f) => flag(f));
  if (!parsed.ok || alone) {
    console.error(
      `--direct-change-adhoc: ${alone ? `runs alone, not with ${alone}` : parsed.error}\n\nExpected, in a file or inline:\n${ADHOC_FORMAT}\n\n${USAGE}`
    );
    process.exit(2);
  }
  ADHOC_REQUESTS = parsed.requests;
}

for (const d of [dirname(eventsCurrent), eventsLedgerDir, controlDir, stateDir, journalDir, join(FE, '.patternflow-ai-factory/docs/20-tasks/plans')])
  mkdirSync(d, { recursive: true });

// Program milestones, in order. Each stops the loop until the owner runs --approve <milestone>
// or marks MILESTONE-<m>.md with "Status: approved".
// Configured in loop.config.json `milestones`; an empty list disables milestone gates.
const MILESTONES = PROJECT?.milestones || [];

// Run state. Written atomically (saveState); a file that does not parse stops the run
// with what to do, instead of starting over and redoing finished work.
const readState = () => {
  try {
    return JSON.parse(readFileSync(statePath, 'utf8'));
  } catch (e) {
    console.error(
      `${posixPath(statePath)} is not valid JSON (${e.message}).\n` +
        `The run state is ignored by git; TODO, DONE, plans and journals hold the record.\n` +
        `Move the file aside (or delete it) and start again; with --reset-srpe the Sr. PE session starts fresh too.`
    );
    process.exit(2);
  }
};
const state = existsSync(statePath)
  ? readState()
  : {
      srpeSessionId: null,
      runs: 0,
      tasks: {},
      spentUsd: 0,
      milestones: {},
      milestoneReached: null,
    };
state.milestones ||= {};
// The owner's approval is recorded in MILESTONE-<m>.md itself (line "Status: approved"),
// versioned: state.json is ignored by git and disappears on every new machine.
const MILESTONE_APPROVED_RE = /^Status:\s*approved\b/im;
const milestoneFile = (m) => join(journalDir, `MILESTONE-${m}.md`);
function milestoneApprovedInFile(m) {
  const f = milestoneFile(m);
  return existsSync(f) && MILESTONE_APPROVED_RE.test(readFileSync(f, 'utf8'));
}
function markMilestoneApproved(m, at) {
  const f = milestoneFile(m);
  if (!existsSync(f) || milestoneApprovedInFile(m)) return;
  const lines = readFileSync(f, 'utf8').split('\n');
  lines.splice(1, 0, '', `Status: approved (${at})`);
  writeFileSync(f, lines.join('\n'));
}
for (const m of MILESTONES)
  if (!state.milestones[m] && milestoneApprovedInFile(m))
    state.milestones[m] = 'MILESTONE file';
// Last total_cost_usd seen per session: the CLI returns the session's running total on each
// --resume, so only the difference goes into runSpent/spentUsd.
state.sessionTotals ||= {};
if (flag('--reset-srpe')) state.srpeSessionId = null;
state.runs += 1;
const runId = `${new Date().toISOString().slice(0, 10)}-run-${state.runs}`;
const journalPath = join(journalDir, `${runId}.md`);
const eventsLedger = join(eventsLedgerDir, `${runId}.ndjson`); // [events] tracked, append-only
// [decisions] Human gate of the novel lane: CLI > env > loop.config.json. Open = module in calibration.
const gatesDir = join(DATA, 'gates');
const LR = { ...(cfg.decisions?.laneRouter || {}) };
LR.calibrationDir ||= join(DATA, 'decisions', 'calibration');
// The gate closes (novel runs unattended) only once the owner has labelled
// decisions.laneRouter.minCasesToClose gate cases (default 100): until then the Sr. PE and
// the module have not been calibrated against the owner, whatever the flag says.
const MIN_CASES_TO_CLOSE = Number.isInteger(LR.minCasesToClose) && LR.minCasesToClose >= 0 ? LR.minCasesToClose : 100;
const LANE_GATE = (() => {
  const v = (x) => (x === 'open' ? true : x === 'closed' ? false : null);
  const cli = v(opt('--lane-gate')),
    env = v(process.env.FACTORY_LANE_GATE);
  const asked =
    cli !== null ? { open: cli, source: 'cli' } : env !== null ? { open: env, source: 'env' } : { open: LR.humanGate !== false, source: 'config' };
  if (asked.open || MIN_CASES_TO_CLOSE === 0) return asked;
  let labelled = 0;
  try {
    labelled = laneRouter.labelledCases(LR).length;
  } catch {
    /* no store yet: no labelled case */
  }
  if (labelled >= MIN_CASES_TO_CLOSE) return asked;
  return { open: true, source: `${asked.source} asked closed, kept open until ${MIN_CASES_TO_CLOSE} labelled cases, now ${labelled}` };
})();
// Cloud: the driver runs in the background; the gate leaves the run and the owner answers in the chat.
const LANE_GATE_EXIT =
  flag('--lane-gate-exit') || process.env.FACTORY_LANE_GATE_EXIT === '1';
const LANE_GATE_TIMEOUT_MIN = flag('--lane-gate-timeout')
  ? Number(opt('--lane-gate-timeout'))
  : null;
// Invalid gate flags exit before truncating the stream or opening the journal.
if (flag('--lane-gate') && !['open', 'closed'].includes(opt('--lane-gate'))) {
  console.error(
    `--lane-gate ${opt('--lane-gate')}: expected open or closed\n\n${USAGE}`
  );
  process.exit(2);
}
if (
  LANE_GATE_TIMEOUT_MIN !== null &&
  !(Number.isFinite(LANE_GATE_TIMEOUT_MIN) && LANE_GATE_TIMEOUT_MIN > 0)
) {
  console.error(
    `--lane-gate-timeout ${opt('--lane-gate-timeout')}: expected a positive number of minutes\n\n${USAGE}`
  );
  process.exit(2);
}
let GATE_WAIT = null; // [decisions] task whose gate is being awaited
let ABORT_GATE_WAIT = false; // [decisions] kill received during the wait
let runSpent = 0;
let runTasksDone = 0; // [events]
let PAUSED = false; // [control]
let SKIP_TASK = null; // [control]

// [events] Truncate the live stream for this run so the IDE shows only current activity.
try {
  writeFileSync(eventsCurrent, '');
} catch {
  /* best effort */
}

// [events] Append one event line to the live stream and the ledger.
function emit(kind, payload = {}, opts = {}) {
  const line =
    JSON.stringify({
      ts: new Date().toISOString(),
      runId: opts.runId ?? runId,
      parentId: opts.parentId ?? runId,
      sessionId: opts.sessionId,
      kind,
      payload: redactValue(payload),
    }) + '\n';
  try {
    appendFileSync(eventsCurrent, line);
  } catch {
    /* never break the driver */
  }
  try {
    appendFileSync(eventsLedger, line);
  } catch {
    /* never break the driver */
  }
}

// Atomic: a crash while writing leaves the previous state, never half a file.
const saveState = () => {
  writeFileSync(`${statePath}.tmp`, JSON.stringify(state, null, 2));
  renameSync(`${statePath}.tmp`, statePath);
};
const now = () => new Date().toISOString().replace('T', ' ').slice(0, 19);
function journal(line) {
  const l = `- ${now()} ${redact(line)}`;
  console.log(l);
  appendFileSync(journalPath, l + '\n');
}
function park(task, reason, recommendation) {
  emit('task.parked', {
    task,
    reason,
    recommendation: recommendation || 'see active file',
    parked_for_owner: true,
  }); // [events]
  appendFileSync(
    journalPath,
    `\n### PARKED for the owner: ${task}\n- reason: ${reason}\n- recommendation: ${recommendation || 'see active file'}\n\n`
  );
  console.log(`PARKED ${task}: ${reason}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Milestone reached: journal, console, a Windows message box (best effort), then the loop stops.
function notifyMilestone(m) {
  emit('gate.hit', { gate: 'milestone', milestone: m }); // [events]
  const text = `${PROJECT.name} loop: milestone "${m}" reached. Review ${posixPath(join(journalDir, `MILESTONE-${m}.md`))} and run: patternflow run --approve ${m}`;
  journal(
    `MILESTONE ${m} reached; waiting for owner approval (--approve ${m})`
  );
  console.log('\n' + text + '\n');
  if (process.platform === 'win32') {
    try {
      spawn('msg', ['*', '/TIME:0', text], {
        windowsHide: true,
        stdio: 'ignore',
      }).on('error', () => {});
    } catch {
      /* best effort */
    }
  }
}
// Every prompt gets the run's base branch, target note, roots, repos and CLI.
// [signing] docs/signing.md. With signing.enabled, each kind of commit follows the project's
// policy (loop.config.json signing.kinds): task sessions commit as the `task` kind (author,
// key, message lines), the driver's own commits as the `kit` kind; the run does not start
// while a key or an identity the policy needs is missing.
const SIGN = PROJECT && signingConfig(cfg).enabled ? resolveSigning({ cfg, root: FE }) : null;
const TASK_LINES = SIGN ? kindLines(signingConfig(cfg), 'task') : [];
const TASK_ID = SIGN ? identityFor(SIGN, 'task') : null;
const KIT_ID = SIGN ? identityFor(SIGN, 'kit') : null;
const SIGNING_NOTE = SIGN
  ? `\n\nCommits: git is already configured with the author${TASK_ID.key ? ' and the signing key' : ''} of your commits.${TASK_LINES.length ? ` End every commit message with a blank line and then ${TASK_LINES.map((l) => `\`${l}\``).join(', then ')}, each on its own line.` : ''} Never pass --no-gpg-sign, never set commit.gpgsign, user.name, user.email or user.signingkey, and never amend or rebase a commit you did not make in this task.`
  : '';

const promptVars = () => ({
  base: BASE,
  target_note: TARGET_NOTE,
  root: posixPath(FE),
  secondary: BE ? posixPath(BE) : '',
  kit: posixPath(join(FE, '.patternflow-ai-factory')),
  cli: CLI,
  project: PROJECT.name,
  repos: REPO_PAIRS.map(([n, r]) => `${n} ${posixPath(r)}`).join(', '),
  // [areas] The sides a unit, an entry or a plan names when the repo is in parts.
  areas_note: HAS_AREAS
    ? ` Areas of the primary repo, the \`repo\` that registry entries, units and plans name: ${SIDES.filter((s) => s.repo === P).map((s) => `${s.id} (${posixPath(s.root)})`).join(', ')}${S ? `, and the secondary repo ${S}` : ''}. Registry paths are relative to their area's folder; the lint gate runs once per area changed (\`${CLI} lint-new <area folder>\`).`
    : '',
  srpe_intro: SRPE.name ? ` Your name in this project is ${SRPE.name}; the owner and the journal call you that.` : '',
  signing_note: SIGNING_NOTE,
});
const interpolate = (text, vars = {}) => PROMPTS.fill(text, { ...promptVars(), ...vars });
const prompt = (name, vars = {}) => PROMPTS.prompt(name, { ...promptVars(), ...vars });
// A prompt template appended to another prompt: no conventions header.
const fragment = (name, vars = {}) => PROMPTS.fragment(name, { ...promptVars(), ...vars });
// Process hygiene (UNATTENDED-L3.md section 3): orphaned servers and watchers are killed
// after each session (engine/run/processes.mjs) and each one is a protocol violation.
const sweepOrphans = (startedAt, label) =>
  sweepProcesses(startedAt, (pid, cmd) => {
    emit('violation', { kind: 'orphan_process', pid, cmd, label }); // [events]
    journal(`[${label}] protocol violation: killed orphaned process ${pid}: ${cmd}`);
  });

// [session-guard] Providers without hooks: the kit is read-only all the same. After the
// session, a kit file it changed is put back and each one is a protocol violation.
const kitRepos = () => [{ root: FE, kind: 'primary' }, ...(BE ? [{ root: BE, kind: 'secondary' }] : [])];
function guardKit(before, label) {
  try {
    for (const v of restoreKit(before)) {
      emit('violation', { kind: 'kit_write', repo: v.repo, file: v.file, action: v.action, label }); // [events]
      journal(
        `[${label}] protocol violation: the session ${v.action === 'committed' ? 'committed a change to' : 'changed'} the kit file ${v.file} (${v.repo})${v.action === 'committed' ? '; left in history for review' : `; ${v.action}`}`
      );
    }
  } catch {
    /* never break the driver */
  }
}

// No-push rule (UNATTENDED-L3.md section 3): a session never runs git push. The driver
// snapshots every remote-tracking ref of both repos before a session and again after it
// (git for-each-ref, local only, no network) and journals each ref that appeared or moved
// as a protocol violation. Journal-only: nothing is blocked or reverted.
function reportPushes(before, label) {
  try {
    const after = snapshotRemoteRefs();
    for (const key of remoteRefChanges(before, after)) {
      emit('violation', {
        kind: 'push',
        detail: key,
        before: before[key] ?? null,
        after: after[key] ?? null,
        label,
      }); // [events]
      journal(
        `[${label}] protocol violation: session pushed ${key} (${before[key] ?? 'absent'} -> ${after[key] ?? 'deleted'})`
      );
    }
  } catch {
    /* never break the driver */
  }
}

// [lanes] Meter of the task in progress (cost, session minutes, reference);
// runSession adds to it and the state keeps a copy for resume.
let METER = null;

let current = null;
let FORCED_TASK = null;
// [pr-per-subtask] Stop reason: subtask published or awaiting the merge.
let STOP_RUN = null;
for (const sig of ['SIGINT', 'SIGTERM'])
  process.on(sig, () => {
    if (current) killTree(current.pid);
    process.exit(130);
  });





// ---- Run records ------------------------------------------------------------------
// ---- pt-BR: Registros da execução -------------------------------------------------
// [records] loop.config.json `records`: after each task and when the run ends, the
// journals and event ledgers go to a branch of their own (lib/records.mjs), so another
// machine reads the run after a fetch. `publish`: off | commit | push. `transcripts`:
// off | calls | full adds an exported tree of each session of the run (calls only, or
// with command output); credentials are masked either way. Never the base branch, never
// task code.
const RECORDS = { publish: 'off', branch: DEFAULT_RECORDS_BRANCH, remote: 'origin', transcripts: 'off', ...(cfg.records || {}) };
const RUN_SESSIONS = new Set();
let RECORDS_LAST = null;



// ---- Task branches (UNATTENDED-L3.md section 3) -------------------------------------
// ---- pt-BR: Branches de tarefa (UNATTENDED-L3.md, seção 3) --------------------------
// [branches] Every task execution session runs on the task branch in each
// repo the task touches; the driver does the checkout before each spawn and
// bash-guard denies commits on the base branch/master and on any develop-* (the target base).
// [target-base] BASE is the base branch, or the develop-<name> of --target-base-branch.
const BRANCH_PREFIX = {
  fix: 'fix',
  feature: 'feature',
  feat: 'feature',
  chore: 'chore',
  refactor: 'refactor',
  docs: 'docs',
};
// Files the driver itself writes in the primary repo: never count as dirty work.
const DRIVER_OWNED = [
  '.patternflow-ai-factory/loop/journal/',
  '.patternflow-ai-factory/loop/lane-stats.json',
  '.patternflow-ai-factory/loop/decisions/calibration/', // [decisions]
  '.patternflow-ai-factory/loop/gates/', // [decisions]
  '.patternflow-ai-factory/i18n/', // [i18n] owner-language copies
];





// Text of the "never commit to ..." rules in the prompts.
const NEVER_ON = TARGET_BASE
  ? `${TARGET_BASE}, ${MAIN} or master`
  : `${MAIN} or master`;
// Publisher environment (the publisher script): empty = base branch.
const PUBLISH_ENV = { ...process.env, FACTORY_TARGET_BASE: TARGET_BASE || '' };






// [done-archive] DONE.md stays small enough for an agent to look an entry up: before each
// plan, on the base, older entries move to docs/20-tasks/archive/DONE-<label>.md when
// DONE.md is over done.maxLines (the newest done.keep stay), and all of them right after a
// milestone is approved (label: the milestone). One commit of the two files, never over
// uncommitted edits to them; on any failure the files go back as they were.
const DONE_CFG = { ...DONE_DEFAULTS, ...(cfg.done || {}) };
const DONE_REL = '.patternflow-ai-factory/docs/20-tasks/DONE.md';
const ARCHIVE_REL = '.patternflow-ai-factory/docs/20-tasks/archive';




// ---- Task sessions ---------------------------------------------------------------
// ---- pt-BR: Sessões de tarefa ----------------------------------------------------
// Session statuses the driver may pick up again after a restart (in-flight, not ended).
const RESUMABLE = new Set(['RUNNING', 'FAILED', 'NO-RESULT']);




const { registryEntries, registryEntry, isBackendRel, perRepo, repoRel, unitsFromEntry, laneFromPlan } = registryTools({ FE, BE, P, S, SIDES });
const activeDir = join(FE, '.patternflow-ai-factory/docs/20-tasks/active');










const feRel = (p) => relative(FE, p).replace(/\\/g, '/');


























// ---- Ad hoc direct change (--direct-change-adhoc) ---------------------------------
// ---- pt-BR: Mudança direta ad hoc (--direct-change-adhoc) -------------------------
// Owner request without a TODO entry: no Sr. PE, lane or gate. A session passes the
// request to the task-orchestrator, which designates the agent that makes the change; the task goes straight
// into DONE. The driver checks the DONE entry, settles the branches and publishes like any
// task. Prompt: prompts/adhoc-task.md.





// ---- Translation (docs/languages.md) ----------------------------------------------
// ---- pt-BR: Tradução (docs/languages.md) ------------------------------------------
// [i18n] One model call through the provider (fast tier, empty folder); its cost counts.
const I18N = i18nConfig(factory);

// ---- Main loop --------------------------------------------------------------------
// ---- pt-BR: Loop principal --------------------------------------------------------
async function main() {
  // [run-lock] One driver per checkout: a second driver stops before planning.
  const lockFile = join(stateDir, 'run.lock');
  const lock = acquireRunLock(lockFile);
  if (!lock.ok) {
    console.error(`another loop driver (pid ${lock.pid}) is running on this checkout; stop it or wait for it to finish`);
    process.exit(2);
  }
  process.on('exit', () => releaseRunLock(lockFile));
  if (SIGN?.issues.length) {
    console.error(`signing is on but cannot sign:\n- ${SIGN.issues.join('\n- ')}\n(docs/signing.md; patternflow doctor)`);
    process.exit(2);
  }
  // [paths] The agents Claude Code loads are written for this machine, every kit path absolute.
  if (git(FE, ['ls-files', '.claude/agents']).out) {
    console.error('.claude/agents is tracked by git, but it is written per machine with absolute paths: git rm -r --cached .claude/agents, add .claude/agents/ to .gitignore, commit, then rerun');
    process.exit(2);
  }
  const agentSync = syncAgents(FE);
  if (agentSync.copied.length) journal(`[paths] agents written with absolute paths for ${posixPath(FE)}: ${agentSync.copied.join(', ')}`);
  for (const bad of agentSync.invalid) journal(`[paths] agent not loaded: ${bad}`);
  // [i18n] The agents read English only: text the owner wrote in another language must be
  // translated first (patternflow translate), unless the owner chose to only be warned.
  if (I18N && !flag('--smoke')) {
    const left = untranslated(FE, I18N);
    if (left.length) {
      const what = left.map((u) => u.key).join(', ');
      if (I18N.onUntranslated === 'stop') {
        console.error(`not in English yet: ${what}. Run \`patternflow translate\`, review and commit, then start again (docs/languages.md).`);
        process.exit(2);
      }
      console.error(`warning: not in English yet: ${what} (i18n.onUntranslated is warn)`);
    }
  }
  // [base-sync] Before reading the TODO and opening the run's journal: the working tree the run
  // sees is that of origin/<base>, not that of an old base branch the environment kept.
  const baseSync = flag('--smoke') ? { lines: [], stop: null } : syncStaleDevelop();
  if (baseSync.stop) {
    console.error(`stopping before the run: ${baseSync.stop}`);
    process.exit(2);
  }
  // [task-base] --task of a task bound to another develop-*: refuse, do not ignore silently.
  const asked = opt('--task');
  if (asked && !taskRunsHere(asked)) {
    const bound = boundBranch(entryText(asked));
    console.error(
      `--task ${asked}: its entry is bound to ${bound}; run it with --target-base-branch ${bound}${TARGET_BASE ? ` (this run has ${TARGET_BASE})` : ''}`
    );
    process.exit(2);
  }
  const forcedLane = opt('--lane');
  if (forcedLane && !LANES.includes(forcedLane))
    throw new Error(
      `--lane ${forcedLane}: expected one of ${LANES.join(', ')}`
    );
  appendFileSync(journalPath, `# Loop ${runId}\n\n`);
  if (!flag('--smoke'))
    process.on('exit', () => {
      // [seal] The run's journal and ledger, hashed and chained to the previous run's seal.
      try {
        sealRun({ root: FE, journalDir, runId, files: [journalPath, eventsLedger] });
      } catch {
        /* never break the exit */
      }
      publishRunRecords(true); // [records]
    });
  for (const line of baseSync.lines) journal(line); // [base-sync]
  emit('run.started', {
    project: PROJECT.name,
    caps: cfg.caps,
    lanes: LANES,
    router: !!factory.router?.enabled,
    forcedLane: forcedLane || null,
    laneGate: LANE_GATE.open ? 'open' : 'closed',
    laneGateSource: LANE_GATE.source,
    ledger: eventsLedger,
  }); // [events]
  const avail =
    LR.enabled === false
      ? { ok: false, reason: 'disabled' }
      : await decisionsAvailable(); // [decisions] key + SDK, no API call
  emit('decision.mode', {
    module: 'lane-router',
    mode: LANE_GATE.open ? 'calibration' : 'autonomous',
    gate: LANE_GATE.open ? 'open' : 'closed',
    source: LANE_GATE.source,
    available: avail.ok,
    ...(avail.ok ? {} : { reason: avail.reason }),
  }); // [events]
  journal(
    `[lane-router] lane gate ${LANE_GATE.open ? 'open' : 'closed'} (${LANE_GATE.source}); module ${avail.ok ? 'available' : `unavailable (${avail.reason})`}`
  );
  if (flag('--smoke')) {
    const settingsFile = writeSessionSettings('SMOKE', ['.patternflow-ai-factory/docs/20-tasks/TODO.md']);
    const r = await runSession({
      cwd: FE,
      promptText: prompt('smoke'),
      model: 'fast',
      label: 'smoke',
      sessionId: randomUUID(),
      settingsFile,
      timeoutMin: 10,
    });
    console.log(
      '\n--- smoke result ---\n' +
        r.result +
        '\n--- stderr ---\n' +
        r.stderr.slice(-1500)
    );
    // [decisions] One noul question on a fixed state: model and ms, or the reason for unavailability.
    console.log(
      '--- lane-router ---\n' +
        JSON.stringify(await laneRouter.ping({ emit, config: LR }))
    );
    emit('run.completed', { status: 'smoke', totalUsd: r.cost, tasksDone: 0 });
    return;
  }
  const approve = opt('--approve');
  if (approve) {
    if (!MILESTONES.includes(approve))
      throw new Error(
        `unknown milestone ${approve}; expected one of ${MILESTONES.join(', ')}`
      );
    state.milestones[approve] = now();
    markMilestoneApproved(approve, state.milestones[approve]);
    state.doneArchivePending = approve; // [done-archive]
    saveState();
    journal(`owner approved milestone ${approve}`);
  }
  // [pr-per-subtask] The mode stays in the task state and applies to the following runs.
  if (flag('--pr-per-subtask')) {
    const id = opt('--task');
    if (!id) throw new Error('--pr-per-subtask needs --task <T-ID>');
    (state.tasks[id] ||= { attempts: 0, sessions: {} }).prPerSubtask = true;
    saveState();
    journal(`[pr-per-subtask] ${id}: one PR per subtask`);
  }
  // [target-base] The target base exists and brings the base branch records before the first plan;
  // if it cannot, the run stops before spending the Sr. PE's session.
  const baseStop = TARGET_BASE ? prepareTargetBase() : null;
  if (baseStop) {
    emit('run.stopped', { reason: baseStop, by: 'driver' }); // [events]
    journal(`stopping before the first plan: ${baseStop}`);
  } else if (!ADHOC_REQUESTS) await ensureSrpe();
  const ignoredPicks = {}; // [task-base] plan discarded per task, in this run
  for (let i = 0; !baseStop && !ADHOC_REQUESTS && i < cfg.maxTasksPerRun; i++) {
    if (STOP_RUN) {
      journal(`[pr-per-subtask] stopping the run: ${STOP_RUN}`);
      break;
    }
    drainControl(); // [control]
    if (PAUSED) {
      emit('run.paused', { reason: 'user' }); // [events]
      journal('paused by control command; polling every 5s');
      while (PAUSED) {
        await sleep(5000);
        drainControl();
      }
      emit('run.resumed', {}); // [events]
      journal('resumed');
    }
    if (cfg.caps.runBudgetUsd && runSpent >= cfg.caps.runBudgetUsd) {
      journal(`run budget reached ($${runSpent.toFixed(2)}); stopping`);
      break;
    }
    // No milestones configured: one open surface, closed only by the Sr. PE (`done`).
    const surface = MILESTONES.length ? MILESTONES.find((m) => !state.milestones[m]) : 'backlog';
    if (!surface) {
      journal('every milestone approved; the program is complete');
      break;
    }
    if (state.milestoneReached === surface) {
      notifyMilestone(surface);
      break;
    }
    const forced = opt('--task') ?? FORCED_TASK;
    FORCED_TASK = null;
    // [decisions] Lane gate pending (from a previous run): the run waits for the answer
    // in place; the base branch carries this task's plan and registry, so nothing is planned before.
    const gated = Object.keys(state.tasks).find(
      (id) =>
        state.tasks[id].gate?.status === 'pending' &&
        state.tasks[id].plan &&
        taskRunsHere(id) // [task-base]
    );
    if (gated) {
      const res = await passLaneGate(gated);
      if (res.stop) break;
      if (res.routed) {
        await runGatedTask(gated, res.routed);
        if (flag('--once') || forced === gated) break;
      }
      if (forced && forced !== gated) FORCED_TASK = forced; // the requested task runs next
      continue;
    }
    // Resume an in-flight task with its saved plan and lane: no Sr. PE, no router.
    const inFlight = inFlightTask(forced);
    if (inFlight) {
      const t = state.tasks[inFlight.task];
      if (SKIP_TASK === inFlight.task) {
        SKIP_TASK = null;
        delete t.plan;
        delete t.routed;
        saveState();
        journal(`skipped in-flight ${inFlight.task} by control command`);
        continue;
      }
      journal(
        `plan reused for ${inFlight.task} (${SRPE.label} and router skipped)${inFlight.session ? ` session=${inFlight.session}` : ''}`
      );
      const saved = savedRouting(t);
      emit('task.resumed', {
        task: inFlight.task,
        session: inFlight.session,
        lane: saved.lane ?? 'novel',
      }); // [events]
      t.plan.subtasks = normalizeSubtasks(t.plan.task, t.plan.subtasks);
      await executeTask(t.plan, routedFromState(saved), { resumed: true });
      if (flag('--once') || forced) break;
      continue;
    }
    // [branches] The Sr. PE plans on the base (the base branch, or the target base branch); a
    // repo stuck on a dirty task branch stops the run instead of burning plan sessions
    // on tasks that cannot check out.
    const notOnBase = returnToBase();
    if (notOnBase) {
      emit('run.stopped', { reason: notOnBase, by: 'driver' }); // [events]
      journal(`stopping before the next plan: ${notOnBase}`);
      break;
    }
    archiveDone(); // [done-archive]
    const p = await srpe(
      prompt('srpe-plan', {
        forced: forced
          ? `The owner asked for task ${forced} specifically; plan that one.`
          : '',
        surface,
        approved: Object.keys(state.milestones).join(', ') || 'none',
        lane_feedback: laneFeedbackBlock(), // [decisions]
        ignored: ignoredNote(), // [task-base]
      }),
      'plan'
    );
    const plan = extractBlock(p.result, 'LOOP-PLAN');
    if (plan?.task) plan.subtasks = normalizeSubtasks(plan.task, plan.subtasks);
    if (!plan) {
      journal(
        `${SRPE.label} returned no LOOP-PLAN; stopping. Tail: ${p.result.slice(-500)}`
      );
      break;
    }
    // No milestones configured: an empty backlog ends the run; there is nothing to approve.
    if (plan.milestone && !MILESTONES.includes(plan.milestone)) {
      journal(`${SRPE.label} found no eligible task (no milestone configured): ${plan.notes || 'backlog empty'}`);
      break;
    }
    if (plan.milestone) {
      state.milestoneReached = plan.milestone;
      saveState();
      notifyMilestone(plan.milestone);
      break;
    }
    if (plan.done) {
      journal(
        `${SRPE.label} reports the program is complete or has no eligible task: ${plan.notes || ''}`
      );
      break;
    }
    // [task-base] The prompt already lists the tasks bound to another develop-*; if the Sr. PE chose
    // one anyway, the plan is discarded and the Sr. PE plans again. The same one twice
    // stops the run.
    if (!taskRunsHere(plan.task)) {
      const bound = boundBranch(entryText(plan.task));
      ignoredPicks[plan.task] = (ignoredPicks[plan.task] || 0) + 1;
      journal(
        `[base] ${plan.task} ignored: its entry is bound to ${bound}, this run has base ${BASE}`
      );
      if (ignoredPicks[plan.task] > 1) {
        emit('run.stopped', { reason: `${SRPE.label} keeps choosing ${plan.task}, bound to ${bound}`, by: 'driver' }); // [events]
        journal(`stopping: ${SRPE.the} keeps choosing ${plan.task}, bound to ${bound}`);
        break;
      }
      continue;
    }
    // [control] Honor skip before we start work.
    if (SKIP_TASK === plan.task) {
      SKIP_TASK = null;
      journal(`skipped ${plan.task} by control command`);
      continue;
    }
    journal(
      `plan -> ${plan.task} via ${plan.pipeline} subtasks=${plan.subtasks?.length || 0} allow=${plan.allow?.length || 0} lane=${plan.lane || 'none'}${plan.pattern_updates?.length ? ` pattern_updates=${plan.pattern_updates.join(',')}` : ''}`
    );
    // [paths] Paths in the plan file are for other sessions: they must be absolute.
    if (existsSync(planFile(plan.task))) {
      const rel = relativeRefs(readFileSync(planFile(plan.task), 'utf8'), [FE, BE]);
      if (rel.length) {
        journal(`[paths] ${plan.task} plan: ${rel.length} relative path(s), agents need absolute ones: ${rel.slice(0, 6).join(', ')}${rel.length > 6 ? ', ...' : ''}`);
        emit('violation', { kind: 'relative_path', task: plan.task, file: 'plan', paths: rel.slice(0, 20) }); // [events]
      }
    }
    // The plan lives in state until the task ends, so a driver restart resumes it.
    const planned = (state.tasks[plan.task] ||= { attempts: 0, sessions: {} });
    planned.plan = plan;
    saveState();
    // [lanes] Lane from the Sr. PE's plan (router only as a fallback); pattern/mechanical
    // fall into the novel path when the lane session fails.
    const routed = await route(plan);
    if (routed.lane === 'gate') {
      // [decisions] Novel proposal at the gate: pauses in place until the owner answers.
      const res = await passLaneGate(plan.task);
      if (res.stop) break;
      if (res.routed) {
        await runGatedTask(plan.task, res.routed);
        if (flag('--once') || forced) break;
      }
      continue;
    }
    planned.routed = routedForState(routed);
    saveState();
    await executeTask(plan, routed);
    if (flag('--once') || forced) break;
  }
  if (ADHOC_REQUESTS && !baseStop) await runAdhocRequests(); // [adhoc]
  emit('run.completed', {
    status: 'ok',
    totalUsd: runSpent,
    tasksDone: runTasksDone,
  }); // [events]
  journal(`run finished; spent $${runSpent.toFixed(2)}`);
  await ownerCopy('journal', (run) => journalInOwnerLanguage(FE, I18N, runId, run)); // [i18n]
}

main().catch((e) => {
  journal(`driver error: ${e.message}`);
  process.exit(1);
});
