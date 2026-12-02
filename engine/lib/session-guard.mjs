// Session guard for providers without hooks. Claude Code sessions are kept off the kit
// by the kit-guard and bash-guard hooks before each tool call; another CLI has no such
// hooks, so the driver checks the session's work after it ends instead:
//   - a kit file the session changed, added or deleted is put back as it was before;
//   - a commit of the session that touched the kit is reported (history is not rewritten).
// Snapshot before the session, check after it. No dependencies besides git.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { isKitProtected } from './kit-guard.mjs';

function git(root, args) {
  try {
    return execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
  } catch {
    return null;
  }
}

/** Protected paths with changes in the working tree (posix, relative to the repo). */
function dirtyProtected(root, kind, ignore = []) {
  const out = git(root, ['status', '--porcelain', '--untracked-files=all', '-z']);
  if (out === null) return [];
  const files = [];
  const parts = out.split('\0').filter(Boolean);
  for (let i = 0; i < parts.length; i++) {
    const code = parts[i].slice(0, 2);
    files.push(parts[i].slice(3));
    if (code[0] === 'R' || code[0] === 'C') files.push(parts[++i]); // rename: the source path follows
  }
  return [...new Set(files)].filter((f) => isKitProtected(f, kind) && !ignore.some((p) => f.startsWith(p)));
}

/**
 * State of the kit before a session.
 * @param {Array<{root: string, kind: 'primary'|'secondary'}>} repos
 * @param {string[]} ignore - path prefixes the driver itself writes (journal, stats)
 */
export function snapshotKit(repos, ignore = []) {
  return repos.map(({ root, kind }) => {
    const files = new Map();
    for (const f of dirtyProtected(root, kind, ignore)) {
      const p = join(root, f);
      files.set(f, existsSync(p) ? readFileSync(p) : null);
    }
    return { root, kind, ignore, head: (git(root, ['rev-parse', 'HEAD']) || '').trim(), files };
  });
}

/**
 * Puts the kit back as the snapshot found it and lists what the session did to it.
 * @returns {Array<{repo: string, file: string, action: 'restored'|'removed'|'committed'}>}
 */
export function restoreKit(snapshot) {
  const found = [];
  for (const { root, kind, ignore, head, files } of snapshot) {
    for (const f of dirtyProtected(root, kind, ignore)) {
      const p = join(root, f);
      const now = existsSync(p) ? readFileSync(p) : null;
      if (files.has(f)) {
        const before = files.get(f);
        const same = before === null ? now === null : now !== null && before.equals(now);
        if (same) continue;
        if (before === null) unlinkSync(p);
        else {
          mkdirSync(dirname(p), { recursive: true });
          writeFileSync(p, before);
        }
        found.push({ repo: kind, file: f, action: 'restored' });
        continue;
      }
      // clean before the session: back to HEAD, or away if the session created it
      const tracked = git(root, ['ls-files', '--error-unmatch', '--', f]) !== null;
      if (tracked) {
        git(root, ['checkout', '-q', 'HEAD', '--', f]);
        git(root, ['reset', '-q', '--', f]);
        found.push({ repo: kind, file: f, action: 'restored' });
      } else if (now !== null) {
        unlinkSync(p);
        found.push({ repo: kind, file: f, action: 'removed' });
      }
    }
    // commits made during the session that touched the kit
    const after = (git(root, ['rev-parse', 'HEAD']) || '').trim();
    if (head && after && head !== after) {
      const changed = (git(root, ['diff', '--name-only', `${head}..${after}`]) || '').split('\n').filter(Boolean);
      for (const f of changed) if (isKitProtected(f, kind) && !ignore.some((p) => f.startsWith(p))) found.push({ repo: kind, file: f, action: 'committed' });
    }
  }
  return found;
}
