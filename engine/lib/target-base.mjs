// Base branch of the L3 loop (the driver). With --target-base-branch (exception),
// until a milestone closes, task code lives in a develop-<name>
// (develop-seller, develop-store, develop-service); the kit records (TODO, DONE,
// plans, journal) stay on the base branch. Without the flag the base is the base branch and only
// fastForwardBase is used, at the start of every run.
// No dependencies: the driver, bash-policy and the tests import it.

// Only develop-<name> serves as a target base: the base branch and master never, nor loose names.
import { baseBranch } from './project.mjs';

const SUFFIX_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/**
 * Tells whether the text is a valid target base name (develop-<name>).
 *
 * @param {unknown} name
 * @returns {boolean}
 */
export function isTargetBase(name) {
  const prefix = `${baseBranch()}-`;
  return typeof name === 'string' && name.startsWith(prefix) && SUFFIX_RE.test(name.slice(prefix.length));
}

/**
 * Protected branch: the base branch, master and any develop-<name>. Task sessions never
 * commit to them; code arrives by merging the task branch on close.
 *
 * @param {string|null|undefined} branch
 * @returns {boolean}
 */
export function isProtectedBranch(branch) {
  if (!branch) return false;
  const base = baseBranch();
  return branch === base || branch === 'main' || branch === 'master' || branch.startsWith(`${base}-`);
}

/**
 * Ensures the base branch in the clone: if it does not exist locally, fetches origin/<base> and creates
 * the branch from it. `git` is the driver's helper: (root, args) => { ok, out, err }.
 *
 * @param {(root: string, args: string[]) => { ok: boolean, out: string, err?: string }} git
 * @param {string} root
 * @param {string} base
 * @returns {{ ok: boolean, created?: boolean, reason?: string }}
 */
export function ensureLocalBase(git, root, base) {
  if (git(root, ['rev-parse', '--verify', '--quiet', `refs/heads/${base}`]).ok)
    return { ok: true, created: false };
  // Explicit refspec: in a single-branch clone `fetch origin <base>` does not create origin/<base>.
  const fetched = git(root, ['fetch', '-q', 'origin', `+refs/heads/${base}:refs/remotes/origin/${base}`]);
  if (!fetched.ok)
    return { ok: false, reason: `${base} is not a local branch and fetching origin/${base} failed: ${fetched.err}` };
  // --no-track: the clone is usually single-branch and `--track` requires the full refspec;
  // the kit always uses origin/<base> by name, never @{upstream}.
  const made = git(root, ['branch', '--no-track', base, `origin/${base}`]);
  if (!made.ok)
    return { ok: false, reason: `git branch ${base} origin/${base} failed: ${made.err}` };
  return { ok: true, created: true };
}

/**
 * Brings origin/<base> into the local base (merge), once at the start of the run: the kit
 * records live on the base branch and the loop plans by reading the working tree, so a base created from
 * an old snapshot would see a stale TODO/DONE. The repo must be on the base.
 *
 * States: current (nothing to bring), merged, offline (no network: continues without the merge),
 * blocked (local changes prevent the merge: nothing was touched) and conflict (merge
 * aborted: the owner resolves by hand). Never pushes.
 *
 * @param {(root: string, args: string[]) => { ok: boolean, out: string, err?: string }} git
 * @param {string} root
 * @param {string} base
 * @param {string[]} [ownedPrefixes] - driver paths whose conflict is resolved by keeping this branch
 * @returns {{ status: 'current'|'merged'|'offline'|'blocked'|'conflict', detail?: string }}
 */
export function syncBaseFromDevelop(git, root, base, ownedPrefixes = []) {
  const cur = git(root, ['symbolic-ref', '--short', '-q', 'HEAD']).out;
  if (cur !== base) return { status: 'blocked', detail: `repo is on ${cur || 'a detached HEAD'}, not ${base}` };
  const main = baseBranch();
  const fetched = git(root, ['fetch', '-q', 'origin', `+refs/heads/${main}:refs/remotes/origin/${main}`]);
  if (!fetched.ok) return { status: 'offline', detail: fetched.err };
  if (git(root, ['merge-base', '--is-ancestor', `origin/${main}`, base]).ok)
    return { status: 'current' };
  const merged = git(root, ['merge', '--no-edit', `origin/${main}`]);
  if (merged.ok) return { status: 'merged' };
  const conflicted = git(root, ['diff', '--name-only', '--diff-filter=U']).out;
  const files = conflicted ? conflicted.split(/\r?\n/) : [];
  // Only the driver's own files (journal, ledger...) in conflict: history of runs with the
  // same name on both branches. This branch's version stays and the merge finishes.
  if (files.length && files.every((f) => ownedPrefixes.some((p) => f.startsWith(p)))) {
    const kept = git(root, ['checkout', '--ours', '--', ...files]);
    const added = kept.ok && git(root, ['add', '--', ...files]);
    if (added.ok && git(root, ['commit', '-q', '--no-edit']).ok) return { status: 'merged' };
  }
  if (conflicted) {
    git(root, ['merge', '--abort']);
    return { status: 'conflict', detail: conflicted.split(/\r?\n/).join(', ') };
  }
  return { status: 'blocked', detail: merged.err };
}

/**
 * Advances the local base branch to origin/<base> when it is strictly behind. An
 * environment restored from a (cloud) snapshot brings the local base branch of the day the snapshot
 * was made, and the driver checks it out before planning: without this advance the run reads
 * and executes the old kit. Never discards a local commit, never resets and never pushes.
 *
 * States: current (equal), advanced, ahead (local commits only: nothing to bring), diverged
 * (local commits and new commits on origin: left as is, the owner's reset
 * after the merge resolves it), missing (no local branch), offline (origin/<base> did not arrive) and
 * blocked (behind, but the advance was refused: local change in the way; nothing was touched).
 *
 * @param {(root: string, args: string[]) => { ok: boolean, out: string, err?: string }} git
 * @param {string} root
 * @param {string} base
 * @returns {{ status: 'current'|'advanced'|'ahead'|'diverged'|'missing'|'offline'|'blocked', behind?: number, detail?: string }}
 */
export function fastForwardBase(git, root, base) {
  const local = git(root, ['rev-parse', '--verify', '--quiet', `refs/heads/${base}`]);
  if (!local.ok) return { status: 'missing' };
  // Explicit refspec: in a single-branch clone `fetch origin <base>` does not update origin/<base>.
  const fetched = git(root, ['fetch', '-q', 'origin', `+refs/heads/${base}:refs/remotes/origin/${base}`]);
  if (!fetched.ok) return { status: 'offline', detail: fetched.err };
  const remote = git(root, ['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${base}`]);
  if (!remote.ok) return { status: 'offline', detail: `origin/${base} not found` };
  if (local.out === remote.out) return { status: 'current' };
  if (!git(root, ['merge-base', '--is-ancestor', local.out, remote.out]).ok)
    return {
      status: git(root, ['merge-base', '--is-ancestor', remote.out, local.out]).ok ? 'ahead' : 'diverged',
    };
  const behind = Number(git(root, ['rev-list', '--count', `${local.out}..${remote.out}`]).out) || 0;
  const checkedOut = git(root, ['symbolic-ref', '--short', '-q', 'HEAD']).out === base;
  // On the branch in use the ff-only merge carries the working tree along and refuses if a local change
  // is in the way; otherwise it is enough to move the ref, with the old value as a guard.
  const moved = checkedOut
    ? git(root, ['merge', '--ff-only', '-q', remote.out])
    : git(root, ['update-ref', '-m', `loop: fast-forward ${base} to origin/${base}`, `refs/heads/${base}`, remote.out, local.out]);
  if (!moved.ok) return { status: 'blocked', behind, detail: moved.err };
  return { status: 'advanced', behind };
}

/**
 * Base the publisher uses for a task: the one the task itself recorded when creating the
 * branch (develop-<name>) outranks the run's flag, so a rerun without the flag does not
 * send to the base branch the code that is in develop-<name>. Empty = base branch.
 *
 * @param {string|null|undefined} taskBase - t.base of the task state
 * @param {string|null|undefined} runBase - the run's --target-base-branch
 * @returns {string}
 */
export function publishBaseFor(taskBase, runBase) {
  if (isTargetBase(taskBase)) return taskBase;
  return isTargetBase(runBase) ? runBase : '';
}
