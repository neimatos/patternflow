// Git helpers of the driver. No driver state: the caller passes the paths it owns
// (journal, stats), which never count as a session's work.
// pt-BR: Funções de git do driver. Sem estado do driver: quem chama passa os caminhos que são
// seus (journal, stats), que nunca contam como trabalho de uma sessão.
import { execSync, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

export function git(root, args) {
  try {
    const out = execFileSync('git', ['-C', root, ...args], {
      encoding: 'utf8',
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { ok: true, out: out.trimEnd() }; // trimEnd: porcelain starts with a space
  } catch (e) {
    return {
      ok: false,
      out: String(e.stdout || '').trim(),
      err: String(e.stderr || e.message).trim().slice(-400),
    };
  }
}
export const currentBranch = (root) =>
  git(root, ['symbolic-ref', '--short', '-q', 'HEAD']).out || null;
export const branchExists = (root, b) =>
  git(root, ['rev-parse', '--verify', '--quiet', `refs/heads/${b}`]).ok;
// Lines of `git status --porcelain` without the driver's files; tracked=true ignores
// the untracked ones (they follow any checkout).
export function porcelain(root, { tracked = false, ignore = [] } = {}) {
  const r = git(root, [
    'status',
    '--porcelain',
    ...(tracked ? ['--untracked-files=no'] : []),
  ]);
  return r.out
    .split(/\r?\n/)
    .filter(Boolean)
    .filter((l) => !ignore.some((p) => l.slice(3).startsWith(p)));
}

// [driver-files] Checkout/switch that does not trip on the driver's own files. The run opens
// the day's journal and ledger on start; if the same name is tracked and differs on the
// destination branch (run id restarts at 1 in every container), git refuses the checkout. On
// failure, the content of those files is saved, they go back to HEAD (or disappear, if
// untracked), the command is redone and the content is rewritten. Only touches the ignored (driver-owned) paths.
export function gitSwitch(root, args, ignore = []) {
  const first = git(root, args);
  if (first.ok) return first;
  const owned = git(root, ['status', '--porcelain', '--untracked-files=all'])
    .out.split(/\r?\n/)
    .filter(Boolean)
    .map((l) => l.slice(3))
    .filter((f) => ignore.some((p) => f.startsWith(p)));
  if (!owned.length) return first;
  const saved = owned.filter((f) => existsSync(join(root, f))).map((f) => [f, readFileSync(join(root, f))]);
  const tracked = owned.filter((f) => git(root, ['ls-files', '--error-unmatch', '--', f]).ok);
  if (tracked.length) git(root, ['checkout', '-q', 'HEAD', '--', ...tracked]);
  for (const f of owned) if (!tracked.includes(f) && existsSync(join(root, f))) unlinkSync(join(root, f));
  const second = git(root, args);
  for (const [f, body] of saved) {
    mkdirSync(dirname(join(root, f)), { recursive: true });
    writeFileSync(join(root, f), body);
  }
  return second;
}

// No-push rule: remote-tracking refs of each repo before and after a session (local only, no network).
export function remoteRefChanges(before, after) {
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  return [...keys].filter((k) => (before[k] ?? null) !== (after[k] ?? null));
}
export function snapshotRemoteRefs(repoPairs) {
  const snap = {};
  for (const [name, root] of repoPairs) {
    try {
      const rows = execSync(
        'git for-each-ref --format="%(refname:short) %(objectname)" refs/remotes/origin',
        {
          cwd: root,
          encoding: 'utf8',
          windowsHide: true,
          stdio: ['ignore', 'pipe', 'ignore'],
        }
      );
      for (const row of rows.split(/\r?\n/).filter(Boolean)) {
        const [ref, sha] = row.trim().split(/\s+/);
        if (ref && sha) snap[`${name}:${ref}`] = sha;
      }
    } catch {
      /* no repo or no remote */
    }
  }
  return snap;
}
