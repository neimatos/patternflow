// Model providers: the coding CLI that runs each session. The driver decides nothing
// about the model; it asks the provider how to start a session, how to read its output
// and how to tell a usage limit from a failure.
//
// Configured in loop.config.json:
//   "provider": { "id": "claude" }                       (default: Claude Code)
//   "provider": { "id": "command", "command": [...] }    (any CLI that reads the prompt on stdin)
//
// Model names in the config are tiers (strong, balanced, fast) or exact model ids. The
// provider maps a tier to its model; the Claude names opus, sonnet and haiku are kept as
// aliases of the tiers so existing configs keep working.
import { claudeProvider } from './claude.mjs';
import { commandProvider } from './command.mjs';
import { TIERS, TIER_ALIASES } from './shared.mjs';

export { TIERS, TIER_ALIASES, USAGE_LIMIT, tierOf, resolveModel, shellArg, pick } from './shared.mjs';

export const PROVIDER_IDS = ['claude', 'command'];

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const strings = (v) => Array.isArray(v) && v.length > 0 && v.every((x) => typeof x === 'string' && x !== '');

/** Problems of the provider setting; an empty list means valid. */
export function providerIssues(p) {
  if (p === undefined || p === null) return [];
  if (!isObj(p)) return ['provider must be an object'];
  const out = [];
  if (!PROVIDER_IDS.includes(p.id)) out.push(`provider.id must be one of ${PROVIDER_IDS.join(', ')}`);
  if (p.models !== undefined) {
    if (!isObj(p.models)) out.push('provider.models must map tiers to model ids');
    else
      for (const [k, v] of Object.entries(p.models)) {
        if (!TIERS.includes(k) && !TIER_ALIASES[k]) out.push(`provider.models.${k}: not a tier (${TIERS.join(', ')})`);
        if (typeof v !== 'string' || !v) out.push(`provider.models.${k}: must be a model id`);
      }
  }
  if (p.bin !== undefined && (typeof p.bin !== 'string' || !p.bin)) out.push('provider.bin must be a command name');
  if (p.id === 'command') {
    if (!strings(p.command)) out.push('provider.command must be the command and its arguments, as a list');
    if (p.resume !== undefined && !strings(p.resume)) out.push('provider.resume must be a list like provider.command');
    if (p.output !== undefined && !['text', 'json'].includes(p.output)) out.push('provider.output must be text or json');
    if (p.fields !== undefined && (!isObj(p.fields) || !Object.values(p.fields).every((v) => typeof v === 'string')))
      out.push('provider.fields must map result, sessionId, cost, tokensIn, tokensOut, error to JSON paths');
    if (p.usageLimit !== undefined) {
      try {
        new RegExp(p.usageLimit, 'i');
      } catch {
        out.push('provider.usageLimit must be a regular expression');
      }
    }
    for (const k of ['subagents'])
      if (p[k] !== undefined && typeof p[k] !== 'boolean') out.push(`provider.${k} must be true or false`);
  }
  return out;
}

/**
 * The provider of a loop config. Accepts the legacy `claudeBin` for the Claude provider.
 * @param {object} cfg - loop.config.json
 */
export function loadProvider(cfg = {}) {
  const p = isObj(cfg.provider) ? cfg.provider : { id: 'claude' };
  const issues = providerIssues(p);
  if (issues.length) throw new Error(`loop.config.json: ${issues.join('; ')}`);
  if (p.id === 'command') return commandProvider(p);
  return claudeProvider({ ...p, bin: p.bin || cfg.claudeBin || 'claude' });
}

