// "PR per subtask" mode (L3 loop): each subtask becomes its own
// PR. The driver publishes the subtask that finished, stops the run and only starts the next
// when the published commits are in origin/<base>. The last subtask closes the
// task the normal way (DONE, task publication and record PR).

import { baseBranch } from './project.mjs';

/**
 * Subtasks before `st` that were published and not yet confirmed in origin/<base>.
 *
 * @param {{ id: string }[]} subtasks
 * @param {Record<string, any>} sessions
 * @param {{ id: string }} st
 * @returns {string[]}
 */
export function pendingMerges(subtasks, sessions, st) {
  const out = [];
  for (const s of subtasks) {
    if (s.id === st.id) break;
    const rec = sessions?.[s.id];
    if (rec?.published && !rec.mergedAt) out.push(s.id);
  }
  return out;
}

/**
 * Confirms the published commit is in origin/<base>: direct ancestor (merge
 * commit) or, after a squash/rebase, same content in the files the branch changed.
 * `git` is the driver's helper ({ ok, out }).
 *
 * @param {(root: string, args: string[]) => { ok: boolean, out: string }} git
 * @param {string} root
 * @param {string} sha
 * @param {string} [base]
 * @returns {boolean}
 */
export function publishedInBase(git, root, sha, base = `origin/${baseBranch()}`) {
  if (!git(root, ['cat-file', '-e', `${sha}^{commit}`]).ok) return false;
  if (git(root, ['merge-base', '--is-ancestor', sha, base]).ok) return true;
  const fork = git(root, ['merge-base', sha, base]);
  if (!fork.ok || !fork.out) return false;
  const files = git(root, ['diff', '--name-only', fork.out, sha]).out
    .split(/\r?\n/)
    .filter(Boolean);
  if (!files.length) return true;
  return git(root, ['diff', '--quiet', sha, base, '--', ...files]).ok;
}

/**
 * Reads the pending-prs record the publisher script leaves for a subtask and
 * returns, per published repo, the branch; `held` when some side was held back.
 *
 * @param {{ status?: string, repos?: { repo: string, branch: string, status: string, detail?: string }[] } | null} record
 * @returns {{ ok: boolean, reason?: string, branches: Record<string, string> }}
 */
export function publishedBranches(record) {
  if (!record) return { ok: false, reason: 'no pending-prs record written', branches: {} };
  const branches = {};
  for (const r of record.repos || []) if (r.status === 'pushed') branches[r.repo] = r.branch;
  if (record.status === 'held') {
    const why = (record.repos || []).find((r) => r.status === 'held')?.detail || 'held';
    return { ok: false, reason: why, branches };
  }
  if (!Object.keys(branches).length)
    return { ok: false, reason: `nothing beyond origin/${baseBranch()} was published`, branches };
  return { ok: true, branches };
}
