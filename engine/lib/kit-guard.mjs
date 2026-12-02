// Kit guard: an L3 loop task session does not change the kit (loop code,
// agents, skills, hooks, CI, rules and protocol). The records tasks write
// stay free: TODO, DONE, plans, active files, probes and manifest, feature
// registry, sections of the pattern documents. No dependencies: the hook, bash-policy and
// the tests import it.

// Protected paths of the primary repo, relative to the repo root (posix).
// Ending in "/" they cover the whole tree; the others, only the file.
const PRIMARY_PROTECTED = [
  '.patternflow-ai-factory/loop/',
  '.patternflow-ai-factory/kit/',
  '.patternflow-ai-factory/agents/',
  '.patternflow-ai-factory/checklists/',
  '.patternflow-ai-factory/context-packs/',
  '.patternflow-ai-factory/design/',
  '.patternflow-ai-factory/packs/',
  '.patternflow-ai-factory/i18n/',
  '.patternflow-ai-factory/factory.config.json',
  '.patternflow-ai-factory/factory.config.yml',
  '.patternflow-ai-factory/factory.config.yaml',
  '.patternflow-ai-factory/README.md',
  '.patternflow-ai-factory/docs/00-product/',
  '.patternflow-ai-factory/docs/50-standards/',
  '.claude/',
  '.github/',
  '.husky/',
];
// Pattern documents that the pattern lane extends by design (records what it learned).
const PRIMARY_OPEN = ['.patternflow-ai-factory/docs/50-standards/PATTERNS.md'];
// The secondary repo has no kit; it protects only CI and commit hooks.
const SECONDARY_PROTECTED = ['.github/', '.husky/'];
// Kit paths that inline interpreter code may name relative to the repo (bash-policy).
export const INLINE_KIT_PATHS = PRIMARY_PROTECTED.filter((p) => p !== '.patternflow-ai-factory/docs/50-standards/');

const fold = (s) => (process.platform === 'win32' ? s.toLowerCase() : s);

/**
 * Tells whether a repo's relative (posix) path is a protected kit path.
 *
 * @param {string} rel - path relative to the repo root
 * @param {'primary'|'secondary'} repo
 * @returns {boolean}
 */
export function isKitProtected(rel, repo) {
  const p = fold(String(rel).replace(/\\/g, '/').replace(/^\.\//, ''));
  if (repo === 'primary' && PRIMARY_OPEN.some((o) => fold(o) === p)) return false;
  const list = repo === 'primary' ? PRIMARY_PROTECTED : repo === 'secondary' ? SECONDARY_PROTECTED : [];
  return list.some((entry) => {
    const e = fold(entry);
    return e.endsWith('/') ? p.startsWith(e) : p === e;
  });
}

/**
 * Reason for denying a write to the absolute path, or null when it is allowed.
 *
 * @param {string} absPath
 * @param {{ primary?: string, secondary?: string }} roots - already normalised roots (posix)
 * @returns {string|null}
 */
export function kitPathReason(absPath, roots) {
  const p = fold(String(absPath).replace(/\\/g, '/'));
  for (const repo of ['primary', 'secondary']) {
    const root = roots?.[repo] && fold(String(roots[repo]).replace(/\\/g, '/').replace(/\/+$/, ''));
    if (!root || !p.startsWith(`${root}/`)) continue;
    const rel = p.slice(root.length + 1);
    if (isKitProtected(rel, repo))
      return `${rel} belongs to the kit, which is read-only in a loop run (UNATTENDED-L3.md, Run rules). Do not edit it and do not work around this: if a kit rule looks wrong or blocks the task, stop, report it in one message and wait for the owner.`;
  }
  return null;
}
