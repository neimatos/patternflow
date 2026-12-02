// Deprecated forms a project may still use: each keeps working for the period that
// docs/stability.md promises, and `patternflow doctor` names it with its replacement.
// No dependencies: doctor and the tests import it.
import { existsSync } from 'node:fs';
import { join } from 'node:path';

const TIER_NAMES = { opus: 'strong', sonnet: 'balanced', haiku: 'fast' };

/**
 * Deprecated settings and folders of a project.
 *
 * @param {object} cfg - loop.config.json
 * @param {string} [root] - repository root
 * @returns {{ what: string, use: string, since: string }[]}
 */
export function deprecations(cfg = {}, root = null) {
  const out = [];
  if (cfg.claudeBin !== undefined)
    out.push({ what: '`claudeBin`', use: '`provider: { "id": "claude", "bin": ... }`', since: '0.1.0' });
  for (const k of ['srpe', 'task']) {
    const v = cfg.models?.[k];
    if (typeof v === 'string' && TIER_NAMES[v])
      out.push({ what: `\`models.${k}: "${v}"\``, use: `the tier \`"${TIER_NAMES[v]}"\``, since: '0.1.0' });
  }
  if (root && existsSync(join(root, '.ai-factory')))
    out.push({ what: 'the `.ai-factory/` folder', use: '`.patternflow-ai-factory/` (`patternflow migrate`, then delete the old folder)', since: '0.1.0' });
  return out;
}
