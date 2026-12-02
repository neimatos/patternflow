// Masks credentials in anything the kit records or shows: events, journals, transcripts,
// tool-call arguments. Best effort: it catches common token shapes and key=value pairs,
// not every secret. The rule stays: secrets live in the environment, never in prompts,
// code or logs (docs/security.md). No dependencies; the hooks import it.
const RULES = [
  // private key blocks
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, '[private key]'],
  // provider keys: Anthropic, OpenAI, Google, AWS, GitHub, GitLab, Slack, Stripe, npm
  [/\b(sk-ant-[\w-]{6})[\w-]+/g, '$1...'],
  [/\b(sk-(?:proj-|live_|test_)?)[A-Za-z0-9_-]{16,}/g, '$1***'],
  [/\b(AIza)[\w-]{30,}/g, '$1***'],
  [/\b(AKIA|ASIA)[A-Z0-9]{12,}/g, '$1***'],
  [/\b(gh[pousr]_|github_pat_|glpat-|xox[abprs]-|npm_|rk_live_|pk_live_)[\w-]{8,}/g, '$1***'],
  // JSON Web Tokens
  [/\beyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{8,}/g, 'eyJ***'],
  // credentials in URLs: scheme://user:password@host
  [/\b([a-z][a-z0-9+.-]*:\/\/[^\s:/@]+:)[^\s@/]+@/gi, '$1***@'],
  // authorization headers and bearer tokens
  [/(authorization["']?\s*[:=]\s*["']?(?:basic|bearer|token)?\s*)[\w.~+/=-]{8,}/gi, '$1***'],
  [/(bearer\s+)[\w.~+/=-]{12,}/gi, '$1***'],
  // key = value pairs
  [/((?:api[_-]?key|access[_-]?key|secret|token|password|passwd|pwd|client[_-]?secret|private[_-]?key)["']?\s*[:=]\s*["']?)[^\s"'&,}]{4,}/gi, '$1***'],
];

/** The text with credentials masked. */
export function redact(text) {
  let s = String(text);
  for (const [re, to] of RULES) s = s.replace(re, to);
  return s;
}

/** A JSON value with every string masked (keys kept). */
export function redactValue(v) {
  if (typeof v === 'string') return redact(v);
  if (Array.isArray(v)) return v.map(redactValue);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, redactValue(x)]));
  return v;
}
