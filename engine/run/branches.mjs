// Task branches: which repos a task touches, branch names, creating, settling and
// leaving them, the base and target-base branches, the DONE rotation and lane attempts.
// Moved out of run.mjs: what it needs of the run (state, config, other parts) comes through
// `ctx`, bound once by the driver (bindRun), so every read sees the current value.
// pt-BR: Branches de tarefa: quais repos uma tarefa toca, os nomes das branches, como criar,
// fechar e sair delas, as branches base e target-base, a rotação do DONE e as
// tentativas por lane.
// Saiu do run.mjs: o que ele precisa da execução (estado, config, outras partes) chega por
// `ctx`, ligado uma vez pelo driver (bindRun), então toda leitura vê o valor atual.
import { branchExists, currentBranch, git, gitSwitch as gitSwitchKeeping, porcelain as gitPorcelain, snapshotRemoteRefs as snapshotRefs } from './git.mjs';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join, relative } from 'node:path';
import { ensureLocalBase, fastForwardBase, isProtectedBranch, syncBaseFromDevelop } from '../lib/target-base.mjs';
import { execFileSync } from 'node:child_process';
import { gitEnv } from '../lib/signing.mjs';
import { rotateDone } from '../lib/done-archive.mjs';

/** @type {any} */
let ctx = null;
/** @param {any} c the driver's context: getters (and setters) over its run state */
export const bindRun = (c) => {
  ctx = c;
};

export const repoRoot = (repo) => (ctx.BE && repo === ctx.S ? ctx.BE : ctx.FE);

// Git with the driver's own files left out (engine/run/git.mjs).
export const porcelain = (root, o = {}) => gitPorcelain(root, { ...o, ignore: ctx.DRIVER_OWNED });

export const gitSwitch = (root, args) => gitSwitchKeeping(root, args, ctx.DRIVER_OWNED);

export const snapshotRemoteRefs = () => snapshotRefs(ctx.REPO_PAIRS);

// Repos the task touches: the primary repo always (plan, active file, DONE, TODO);
// the secondary repo when a unit belongs to it or, with no units that name a repo, when
// the plan's allow has ../backend/. A task for the primary repo only gets no empty branch.
export function taskRepos(plan, routed) {
  const units = [
    ...(routed?.units || []),
    ...(Array.isArray(plan?.units) ? plan.units : []),
  ];
  const unitRepos = units
    .map((u) => ctx.sideRepo(u?.repo))
    .filter((r) => r === ctx.P || (ctx.S && r === ctx.S));
  const secondary = !ctx.BE
    ? false
    : unitRepos.length
      ? unitRepos.includes(ctx.S)
      : (plan?.allow || []).some(ctx.isBackendRel);
  return secondary ? [ctx.S, ctx.P] : [ctx.P];
}

// `type` of the entry in the TODO (or in the active file, when the TODO has become a pointer).
export function taskType(taskId) {
  const active = join(ctx.activeDir, `${taskId}.md`);
  const src =
    ctx.todoItem(taskId) + '\n' + (existsSync(active) ? readFileSync(active, 'utf8') : '');
  return /(?:^|\n)\s*-\s*type:\s*([A-Za-z]+)/.exec(src)?.[1]?.toLowerCase() || null;
}

export const slug = (s) =>
  String(s || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .split('-')
    .slice(0, 5)
    .join('-')
    .slice(0, 40)
    .replace(/-+$/, '');

// Branch name per repo: the plan's (plan.branch or subtask.branch, string
// or { frontend, backend }), else <prefix by type>/<TASK-ID>; each subtask
// T-X.Y has its own <prefix>/T-X.Y-<scope slug>, created from the base branch. An
// existing */<TASK-ID> branch (another prefix) is reused. It is saved in the state.
export function branchNames(t, plan, st, repos) {
  const key = st?.id || plan.task;
  t.branchNames ||= {};
  if (t.branchNames[key]) return t.branchNames[key];
  const given = (b, repo) =>
    typeof b === 'string' ? b : b && typeof b === 'object' ? b[repo] : null;
  const prefix = ctx.BRANCH_PREFIX[taskType(plan.task)] || 'feature';
  const names = {};
  for (const repo of repos) {
    const named = given(st?.branch, repo) || (!st?.id ? given(plan.branch, repo) : null);
    if (named) {
      names[repo] = named;
      continue;
    }
    const id = st?.id || plan.task;
    const s = st?.id ? slug(st.scope) : '';
    const fresh = `${prefix}/${id}${s ? `-${s}` : ''}`;
    const root = repoRoot(repo);
    const existing = branchExists(root, fresh)
      ? null
      : git(root, ['for-each-ref', '--format=%(refname:short)', 'refs/heads/'])
          .out.split(/\r?\n/)
          .filter((b) => b.split('/').pop() === id);
    names[repo] = existing?.length === 1 ? existing[0] : fresh;
  }
  t.branchNames[key] = names;
  ctx.saveState();
  return names;
}

// [target-base] the base branch and master; with --target-base-branch also any develop-*
// (the target base): where tracked dirty work belongs to planning and follows the checkout.
export const isProtected = (b) =>
  ctx.TARGET_BASE ? isProtectedBranch(b) : b === ctx.MAIN || b === 'main' || b === 'master';

// Checkout of the task branch in each repo: selects it if it exists, else creates it
// from the base (the base branch, or the target base). Uncommitted changes follow the checkout;
// tracked dirty work on a branch that is neither protected nor the task's belongs to another
// task: stops.
export function ensureTaskBranches(t, taskId, names) {
  t.branches ||= {};
  t.branchBase ||= {};
  for (const [repo, target] of Object.entries(names)) {
    const root = repoRoot(repo);
    const cur = currentBranch(root);
    if (cur === target) {
      t.branches[repo] = target;
      continue;
    }
    const dirty = porcelain(root, { tracked: true });
    if (dirty.length && cur && !isProtected(cur))
      return {
        ok: false,
        reason: `${repo} repo is on ${cur} with uncommitted changes (not ${ctx.BASE} and not the task branch ${target}); cannot switch to ${target}`,
      };
    const exists = branchExists(root, target);
    const args = exists ? ['checkout', target] : ['checkout', '-b', target, ctx.BASE];
    const r = gitSwitch(root, args);
    if (!r.ok)
      return {
        ok: false,
        reason: `${repo}: git ${args.join(' ')} failed: ${r.err}`,
      };
    if (!exists)
      t.branchBase[repo] = {
        branch: target,
        sha: git(root, ['rev-parse', 'HEAD']).out,
      };
    t.branches[repo] = target;
    ctx.emit('git.branch', {
      task: taskId,
      repo,
      branch: target,
      from: cur,
      created: !exists,
      carried: dirty.length,
    }); // [events]
    ctx.journal(
      `[branch] ${taskId} ${repo}: ${exists ? 'switched to' : 'created'} ${target}${exists ? '' : ` from ${ctx.BASE}`} (was ${cur || 'detached'})${dirty.length ? `, carrying ${dirty.length} uncommitted change(s)` : ''}`
    );
  }
  ctx.saveState();
  return { ok: true };
}

// Before each execution session: names (saved) and checkout. Returns
// { ok, reason, branch } with branch = 'backend:<b>, frontend:<b>'.
export function prepareBranches(t, plan, st, repos) {
  // [target-base] A task stays on the base it was born on; rerunning with another base
  // would mix branches of different origins (the base is saved in the state).
  const started =
    t.base || (Object.keys(t.branches || {}).length ? ctx.MAIN : null);
  if (started && started !== ctx.BASE)
    return {
      ok: false,
      reason: `${plan.task} started on base ${started}; rerun with ${started === ctx.MAIN ? 'no --target-base-branch' : `--target-base-branch ${started}`}`,
      names: {},
      branch: '',
    };
  t.base = ctx.BASE;
  const names = branchNames(t, plan, st, repos);
  const res = ensureTaskBranches(t, plan.task, names);
  return {
    ...res,
    names,
    branch: Object.entries(names)
      .map(([r, b]) => `${r}:${b}`)
      .join(', '),
  };
}

// End of the task: DONE with the branch merged into the base (the base branch, or the target base) leaves the
// repo on it (and deletes the empty branch the driver itself created); PARKED/BLOCKED,
// or DONE without a merge, leaves it on the task branch. The journal says where each one stayed.
export function settleBranches(taskId, t, repos, outcome) {
  const leftOn = {};
  for (const repo of repos) {
    const root = repoRoot(repo);
    const branch = t.branches?.[repo];
    const cur = currentBranch(root) || 'detached';
    if (!branch) {
      leftOn[repo] = cur;
      ctx.journal(`[branch] ${taskId} ${repo}: no task branch recorded; left on ${cur}`);
      continue;
    }
    const merged =
      outcome === 'done' &&
      git(root, ['merge-base', '--is-ancestor', branch, ctx.BASE]).ok;
    const target = merged ? ctx.BASE : branch;
    let where = cur;
    if (cur !== target) {
      const r = gitSwitch(root, ['checkout', target]);
      if (r.ok) where = target;
      else
        ctx.journal(
          `[branch] ${taskId} ${repo}: could not switch ${cur} -> ${target}: ${r.err}`
        );
    }
    const base = t.branchBase?.[repo];
    let note = '';
    if (
      merged &&
      where === ctx.BASE &&
      base?.branch === branch &&
      git(root, ['rev-parse', branch]).out === base.sha &&
      git(root, ['branch', '-d', branch]).ok
    )
      note = `; deleted ${branch} (driver-created, no commits)`;
    else if (outcome === 'done' && !merged)
      note = `; DONE but ${branch} is not merged into ${ctx.BASE}`;
    leftOn[repo] = where;
    ctx.journal(`[branch] ${taskId} ${repo}: ${outcome}; left on ${where}${note}`);
  }
  return leftOn;
}

// [base-sync] Start of the run, before any kit read: each repo's local base branch
// advances to origin/<base> when strictly behind. A snapshot-restored environment
// brings the base branch of the day the snapshot was made, and
// returnToBase and prepareBranches start from it: without this advance the run plans and executes the
// old kit. Returns the journal lines and, when the advance is refused, the stop reason.
export function syncStaleDevelop() {
  const lines = [];
  // the base branch and, with --target-base-branch, the target base: both can be behind origin
  // (the target base receives commits from other sessions and from merges done on GitHub).
  const bases = ctx.TARGET_BASE ? [ctx.MAIN, ctx.TARGET_BASE] : [ctx.MAIN];
  for (const [repo, root] of ctx.REPO_PAIRS)
    for (const base of bases) {
      const r = fastForwardBase(git, root, base);
      const why = String(r.detail).replace(/\s+/g, ' ');
      if (r.status === 'advanced')
        lines.push(`[base] ${repo}: ${base} was ${r.behind} commit(s) behind origin/${base}; fast-forwarded`);
      else if (r.status === 'diverged')
        lines.push(`[base] ${repo}: ${base} has local commits and origin/${base} has newer ones; left as is`);
      else if (r.status === 'offline')
        lines.push(`[base] ${repo}: origin/${base} not fetched (${why}); using the local ${base}`);
      else if (r.status === 'blocked')
        return {
          lines,
          stop: `${repo}: ${base} is ${r.behind} commit(s) behind origin/${base} and cannot be fast-forwarded (${why}); stash the local changes, run git merge --ff-only origin/${base}, pop them, then rerun`,
        };
    }
  return { lines, stop: null };
}

// Before planning a new task: a repo parked on a task branch (parked task) goes
// back to the base (the base branch, or the target base) when what is tracked
// is clean. With dirty work on that branch the loop stops: the Sr. PE would plan over a
// TODO from another branch. With a target base, the base branch also goes: the plan is born on the base.
export function returnToBase() {
  for (const [repo, root] of ctx.REPO_PAIRS) {
    const cur = currentBranch(root);
    if (!cur || cur === ctx.BASE || (!ctx.TARGET_BASE && isProtected(cur))) continue;
    const dirty = porcelain(root, { tracked: true });
    if (dirty.length)
      return `${repo} repo is on ${cur} with ${dirty.length} uncommitted tracked change(s); commit or stash them, or switch it to ${ctx.BASE}, then rerun`;
    const r = gitSwitch(root, ['checkout', ctx.BASE]);
    if (!r.ok) return `${repo}: git checkout ${ctx.BASE} failed: ${r.err}`;
    ctx.journal(`[branch] ${repo}: returned from ${cur} to ${ctx.BASE} before planning`);
  }
  return null;
}

// [signing] git as an identity (author, committer, signing key); plain git without one.
export function gitAs(identity, root, args) {
  if (!identity?.name) return git(root, args);
  try {
    const out = execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ...gitEnv(identity) } });
    return { ok: true, out: out.trimEnd() };
  } catch (e) {
    return { ok: false, out: String(e.stdout || '').trim(), err: String(e.stderr || e.message).trim().slice(-400) };
  }
}

export function archiveDone() {
  const milestone = ctx.DONE_CFG.archiveAtMilestone ? ctx.state.doneArchivePending || null : null;
  if (ctx.state.doneArchivePending) {
    delete ctx.state.doneArchivePending;
    ctx.saveState();
  }
  if (currentBranch(ctx.FE) !== ctx.BASE) return;
  if (git(ctx.FE, ['status', '--porcelain', '--', ctx.DONE_REL, ctx.ARCHIVE_REL]).out) {
    ctx.journal(`[done-archive] skipped: ${ctx.DONE_REL} or the archive has uncommitted changes`);
    return;
  }
  const date = new Date().toISOString().slice(0, 10);
  let r = null;
  try {
    r = rotateDone({
      tasksDir: join(ctx.FE, '.patternflow-ai-factory/docs/20-tasks'),
      label: milestone || date,
      date,
      maxLines: ctx.DONE_CFG.maxLines,
      keep: milestone ? 0 : ctx.DONE_CFG.keep,
      force: !!milestone,
    });
  } catch (e) {
    ctx.journal(`[done-archive] skipped: ${e.message}`);
    return;
  }
  if (!r) return;
  const archiveRel = ctx.posixPath(relative(ctx.FE, r.archiveFile));
  const paths = [ctx.DONE_REL, archiveRel];
  const why = milestone ? `milestone ${milestone} approved` : `DONE.md over ${ctx.DONE_CFG.maxLines} lines`;
  const message = [
    `chore: archive ${r.moved.length} DONE ${r.moved.length === 1 ? 'entry' : 'entries'} (${why})`,
    '',
    `- moved to ${archiveRel}: ${r.moved.join(', ')}`,
    `- files: ${ctx.DONE_REL}, ${archiveRel}`,
  ].join('\n');
  const skip = process.env.FACTORY_SKIP_PRECOMMIT_TESTS;
  process.env.FACTORY_SKIP_PRECOMMIT_TESTS = '1';
  const add = git(ctx.FE, ['add', '--', ...paths]);
  const done = add.ok ? gitAs(ctx.KIT_ID, ctx.FE, ['commit', '-q', '-m', message, '--', ...paths]) : add; // [signing] kit commit
  if (skip === undefined) delete process.env.FACTORY_SKIP_PRECOMMIT_TESTS;
  else process.env.FACTORY_SKIP_PRECOMMIT_TESTS = skip;
  if (!done.ok) {
    git(ctx.FE, ['reset', '-q', '--', ...paths]);
    git(ctx.FE, ['checkout', '--', ctx.DONE_REL]);
    if (r.archiveIsNew) rmSync(r.archiveFile, { force: true });
    else git(ctx.FE, ['checkout', '--', archiveRel]);
    ctx.journal(`[done-archive] not archived, files restored: ${done.err || 'commit failed'}`);
    return;
  }
  ctx.journal(`[done-archive] ${r.moved.length} entr${r.moved.length === 1 ? 'y' : 'ies'} moved to ${archiveRel} (${why})`);
}

// [target-base] Before the first plan of a run with --target-base-branch: the base exists
// in both repos, the repo is on it (leaving the base branch when clean) and brings
// the records from origin/<base>. A repo on a task branch (task in progress)
// stays as is. Returns the stop reason, or null.
export function prepareTargetBase() {
  for (const [repo, root] of ctx.REPO_PAIRS) {
    const made = ensureLocalBase(git, root, ctx.TARGET_BASE);
    if (!made.ok) return `${repo}: ${made.reason}`;
    if (made.created)
      ctx.journal(`[branch] ${repo}: created ${ctx.TARGET_BASE} from origin/${ctx.TARGET_BASE}`);
    const cur = currentBranch(root);
    if (cur !== ctx.TARGET_BASE) {
      if (cur && !isProtected(cur)) {
        ctx.journal(
          `[branch] ${repo}: on ${cur} (task in flight); origin/${ctx.MAIN} not merged into ${ctx.TARGET_BASE} now`
        );
        continue;
      }
      const dirty = porcelain(root, { tracked: true });
      if (dirty.length)
        return `${repo} repo is on ${cur || 'a detached HEAD'} with ${dirty.length} uncommitted tracked change(s); commit or stash them, or switch it to ${ctx.TARGET_BASE}, then rerun`;
      const r = gitSwitch(root, ['checkout', ctx.TARGET_BASE]);
      if (!r.ok) return `${repo}: git checkout ${ctx.TARGET_BASE} failed: ${r.err}`;
      ctx.journal(`[branch] ${repo}: switched from ${cur || 'a detached HEAD'} to ${ctx.TARGET_BASE}`);
    }
    // [driver-files] the merge also trips on the day's journals (untracked here, tracked on the base branch)
    const sync = syncBaseFromDevelop(
      (r, args) => (args[0] === 'merge' && args[1] !== '--abort' ? gitSwitch(r, args) : git(r, args)),
      root,
      ctx.TARGET_BASE,
      ctx.DRIVER_OWNED
    );
    if (sync.status === 'conflict')
      return `${repo}: merging origin/${ctx.MAIN} into ${ctx.TARGET_BASE} conflicts in ${sync.detail}; merge it by hand, then rerun`;
    if (sync.status === 'merged')
      ctx.journal(`[branch] ${repo}: merged origin/${ctx.MAIN} into ${ctx.TARGET_BASE} (records and kit come from ${ctx.MAIN})`);
    else if (sync.status !== 'current')
      ctx.journal(
        `[branch] ${repo}: origin/${ctx.MAIN} not merged into ${ctx.TARGET_BASE} (${sync.status}: ${sync.detail || 'n/a'}); merge it before relying on TODO/DONE here`
      );
  }
  return null;
}

// Snapshot of what the lane session left, for the novel session that takes over.
export function captureLaneAttempt(taskId, lane, repos, t) {
  const s = t.sessions[`${taskId}@${lane}`] || {};
  const brief = {};
  const fence = (x) => ['~~~', x || '(empty)', '~~~'].join('\n');
  const blocks = repos.map((repo) => {
    const root = repoRoot(repo);
    const branch = currentBranch(root) || 'detached HEAD';
    const status = porcelain(root);
    const stat = git(root, ['diff', 'HEAD', '--stat']).out;
    const tb = t.branches?.[repo];
    const commits =
      tb && !isProtected(tb)
        ? git(root, ['log', '--oneline', '--no-decorate', `${ctx.BASE}..${tb}`]).out
        : '';
    brief[repo] = {
      branch,
      changed: status.length,
      commits: commits ? commits.split(/\r?\n/).length : 0,
    };
    return [
      `### ${repo} (${root.replace(/\\/g, '/')})`,
      `- current branch: ${branch}`,
      `- commits on ${tb || 'the task branch'} not on ${ctx.BASE}: ${commits ? '' : 'none'}`,
      commits ? fence(commits) : null,
      '- git status --porcelain:',
      fence(status.join('\n')),
      '- git diff HEAD --stat (staged + unstaged):',
      fence(stat),
    ]
      .filter((l) => l !== null)
      .join('\n');
  });
  const stop = s.stop || 'unknown';
  return {
    stop,
    brief,
    text: ctx.fragment('task-lane-fallback', {
      task: taskId,
      lane,
      stop,
      summary: s.summary || 'none',
      result_tail: s.resultTail || '(no output)',
      repos_state: blocks.join('\n\n'),
    }),
  };
}

// Records a session as in flight before it runs, so a driver restart can resume it.
export function markRunning(t, key, sessionId, extra = {}) {
  t.sessions[key] = {
    ...(t.sessions[key] || {}),
    ...extra,
    sessionId,
    status: 'RUNNING',
    startedAt: ctx.now(),
  };
  ctx.saveState();
}
