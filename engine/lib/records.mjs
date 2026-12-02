// Publishes a project's run records - journals, event ledgers and, when enabled, exported
// session trees - on a branch of their own, so a run made on one machine (a cloud session
// included) can be read on another after a fetch.
//
// The branch is built with git plumbing and a private index: the working tree, the
// current branch and the base branch are never touched, and no task code is ever pushed.
// Its tree only grows: each publish adds or replaces files under their usual paths.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const DEFAULT_RECORDS_BRANCH = 'patternflow-records';
const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';

/**
 * @param {{ root: string, files: { path: string, abs: string }[], branch?: string,
 *   remote?: string, push?: boolean, message?: string }} opts
 *   `path` is the path inside the repository (posix); `abs` the file to read.
 * @returns {{ status: 'unchanged'|'committed'|'pushed'|'push-failed'|'failed', commit?: string, detail?: string }}
 */
export function publishRecords({ root, files, branch = DEFAULT_RECORDS_BRANCH, remote = 'origin', push = true, message = 'records', identity = null }) {
  const tmp = mkdtempSync(join(tmpdir(), 'pf-records-'));
  const env = { ...process.env, GIT_INDEX_FILE: join(tmp, 'index') };
  if (identity?.name)
    Object.assign(env, { GIT_AUTHOR_NAME: identity.name, GIT_AUTHOR_EMAIL: identity.email, GIT_COMMITTER_NAME: identity.name, GIT_COMMITTER_EMAIL: identity.email });
  const run = (args, opts = {}) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env, ...opts }).trim();
  const tryRun = (args) => {
    try {
      return run(args);
    } catch {
      return null;
    }
  };
  // A commit needs an identity; a machine without one still publishes.
  // With signing (docs/signing.md) the records are a `kit` commit: that kind's author and key.
  const ident = identity?.name
    ? ['-c', `user.name=${identity.name}`, '-c', `user.email=${identity.email}`]
    : tryRun(['config', 'user.email'])
      ? []
      : ['-c', 'user.name=PatternFlow', '-c', 'user.email=patternflow@localhost'];
  // 'environment': git's own signing setup signs (a cloud session's); else the named key.
  const signArgs = !identity?.key ? [] : identity.key === 'environment' ? ['-S'] : [`-S${identity.key}`];

  const build = () => {
    const local = tryRun(['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`]);
    const far = tryRun(['rev-parse', '--verify', '--quiet', `refs/remotes/${remote}/${branch}`]);
    const parents = [...new Set([local, far].filter(Boolean))];
    // Start from every parent's tree (later ones overlay earlier ones), then add the files.
    run(['read-tree', '--empty']);
    for (const p of [...parents].reverse()) {
      const rows = run(['ls-tree', '-r', p], { maxBuffer: 256 * 1024 * 1024 });
      for (const row of rows.split('\n')) {
        const m = /^(\d+) blob ([0-9a-f]+)\t(.+)$/.exec(row);
        if (m) run(['update-index', '--add', '--cacheinfo', `${m[1]},${m[2]},${m[3]}`]);
      }
    }
    for (const f of files) {
      if (!existsSync(f.abs)) continue;
      const sha = run(['hash-object', '-w', '--', f.abs]);
      run(['update-index', '--add', '--cacheinfo', `100644,${sha},${f.path}`]);
    }
    const tree = run(['write-tree']);
    if (parents.length === 1 && tryRun(['rev-parse', `${parents[0]}^{tree}`]) === tree) return { commit: parents[0], changed: false, behind: local !== parents[0], onRemote: far === parents[0] };
    if (!parents.length && tree === EMPTY_TREE) return { commit: null, changed: false };
    const commit = run([...ident, 'commit-tree', ...signArgs, tree, ...parents.flatMap((p) => ['-p', p]), '-m', message]);
    return { commit, changed: true };
  };

  try {
    let built = build();
    if (!built.commit) return { status: 'unchanged' };
    if (built.changed || built.behind) run(['update-ref', `refs/heads/${branch}`, built.commit]);
    if (!push || built.onRemote) return { status: built.changed ? 'committed' : 'unchanged', commit: built.commit };
    if (!tryRun(['remote', 'get-url', remote])) return { status: built.changed ? 'committed' : 'unchanged', commit: built.commit, detail: `no remote "${remote}"` };
    const send = () => {
      try {
        run(['push', '--quiet', remote, `refs/heads/${branch}:refs/heads/${branch}`], { timeout: 120000 });
        return null;
      } catch (e) {
        return String(e.stderr || e.message || e).trim().split('\n').slice(-2).join(' ');
      }
    };
    let err = send();
    if (err) {
      // Someone else published first: take their records in and try once more.
      tryRun(['fetch', '--quiet', remote, `+refs/heads/${branch}:refs/remotes/${remote}/${branch}`]);
      built = build();
      if (built.changed || built.behind) run(['update-ref', `refs/heads/${branch}`, built.commit]);
      err = send();
    }
    return err ? { status: 'push-failed', commit: built.commit, detail: err } : { status: 'pushed', commit: built.commit };
  } catch (e) {
    return { status: 'failed', detail: String(e.stderr || e.message || e).trim().split('\n').slice(-2).join(' ') };
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}
