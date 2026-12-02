// Helpers shared by the providers (no imports, so no cycles).
export const TIERS = ['strong', 'balanced', 'fast'];
export const TIER_ALIASES = { opus: 'strong', sonnet: 'balanced', haiku: 'fast' };

// Texts a CLI prints when the account hit its usage limit (shared default).
export const USAGE_LIMIT =
  /(usage|rate|session)[ -]?limit|(hit|reached) your( \S+)* limit|limit reached|429|overloaded|resets? (at|in|\d)|out of extra usage|out of usage credits|org is out of usage/i;

/** The tier a model name stands for, or null for an exact model id. */
export const tierOf = (name) => (TIERS.includes(name) ? name : TIER_ALIASES[name] || null);

/** Resolves a model name with a tier map; exact ids pass through. */
export function resolveModel(name, map) {
  const tier = tierOf(name);
  return (tier && (map[tier] || map[Object.keys(TIER_ALIASES).find((a) => TIER_ALIASES[a] === tier)])) || name;
}

/** Quotes one argument for a shell command line when it needs it. */
export function shellArg(s) {
  const t = String(s);
  return /^[\w@%+=:,./-]+$/.test(t) ? t : `"${t.replace(/(["\\$`])/g, '\\$1')}"`;
}

/** Reads a dotted path ("usage.input_tokens") from an object. */
export function pick(obj, path) {
  if (!path) return undefined;
  let v = obj;
  for (const k of String(path).split('.')) {
    if (v === null || typeof v !== 'object') return undefined;
    v = v[k];
  }
  return v;
}
