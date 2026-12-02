// Commit signing (docs/signing.md). Three kinds of commit; for each, the project's
// policy says who is the author, who signs and which lines the message gets:
//
//   task  the work the owner asked for (feature, improvement, chore, fix, downgrade)
//   spec  a spec written from a scenario the owner asked the session to analyse, before it
//         enters the TODO
//   kit   docs, bookkeeping, loop state (records, DONE rotation)
//
// `author`: owner | provider. `sign`: owner | provider | owner+provider-tag (the owner
// signs the commit, the provider a tag cosign/<sha> on it) | none. `lines`: message lines
// added at the end, `{provider}` replaced by "Name <email>". The default policy is one
// choice among many; a project sets its own in loop.config.json `signing.kinds`.
//
// The owner's identity: OWNER_GIT_NAME / OWNER_GIT_EMAIL, else git config user.name /
// user.email. The owner's key: GIT_SIGNING_KEY (armored or base64, imported), else git
// config user.signingkey. The provider's signing, in order: the environment's own git
// signing when git's identity is the provider's (a Claude Code cloud session signs as
// Claude through it, and GitHub shows those commits as Verified), then PROVIDER_SIGNING_KEY
// (imported), then the secret key in the keyring whose user id has the provider's email.
// No dependencies.
import { execFileSync } from 'node:child_process';

export const KINDS = ['task', 'spec', 'kit'];
// The provider's key when the environment's git signs for it (key id stays in git's config).
export const ENVIRONMENT_KEY = 'environment';
export const AUTHORS = ['owner', 'provider'];
export const SIGNERS = ['owner', 'provider', 'owner+provider-tag', 'none'];
export const DEFAULT_KINDS = {
  task: { author: 'owner', sign: 'owner', lines: ['Generated with Claude Code'] },
  spec: { author: 'owner', sign: 'owner+provider-tag', lines: ['Co-authored-by: {provider}'] },
  kit: { author: 'provider', sign: 'provider', lines: [] },
};
export const SIGNING_DEFAULTS = {
  enabled: false,
  provider: { name: 'Claude', email: 'noreply@anthropic.com' },
  kinds: DEFAULT_KINDS,
};

/** The `signing` section of loop.config.json, with defaults; each kind falls back to the default kind. */
export function signingConfig(cfg = {}) {
  const s = cfg?.signing && typeof cfg.signing === 'object' ? cfg.signing : {};
  const kinds = Object.fromEntries(KINDS.map((k) => [k, { ...DEFAULT_KINDS[k], ...(s.kinds?.[k] || {}) }]));
  return { ...SIGNING_DEFAULTS, ...s, provider: { ...SIGNING_DEFAULTS.provider, ...(s.provider || {}) }, kinds };
}

/** Problems of a `signing` section; an empty list means valid. */
export function signingIssues(cfg = {}) {
  if (!cfg?.signing) return [];
  const out = [];
  for (const k of Object.keys(cfg.signing.kinds || {})) if (!KINDS.includes(k)) out.push(`signing.kinds.${k}: not a kind (${KINDS.join(', ')})`);
  const sc = signingConfig(cfg);
  for (const k of KINDS) {
    const p = sc.kinds[k];
    if (!AUTHORS.includes(p.author)) out.push(`signing.kinds.${k}.author must be ${AUTHORS.join(' or ')}`);
    if (!SIGNERS.includes(p.sign)) out.push(`signing.kinds.${k}.sign must be one of ${SIGNERS.join(', ')}`);
    if (!Array.isArray(p.lines) || !p.lines.every((l) => typeof l === 'string' && l.trim())) out.push(`signing.kinds.${k}.lines must be a list of message lines`);
  }
  return out;
}

/** The message lines a kind adds, with `{provider}` filled in. */
export function kindLines(sc, kind) {
  const who = `${sc.provider.name} <${sc.provider.email}>`;
  return sc.kinds[kind].lines.map((l) => l.replaceAll('{provider}', who));
}

/** Which keys and identities a policy needs: only those some kind uses. */
export function policyNeeds(sc) {
  const kinds = Object.values(sc.kinds);
  return {
    ownerIdentity: kinds.some((p) => p.author === 'owner'),
    ownerKey: kinds.some((p) => p.sign === 'owner' || p.sign === 'owner+provider-tag'),
    providerKey: kinds.some((p) => p.sign === 'provider' || p.sign === 'owner+provider-tag'),
  };
}

/**
 * The git identity a commit of a kind is made with: the author's name and email, and the
 * signer's key (null when the kind is not signed).
 */
export function identityFor(sign, kind) {
  const p = sign.kinds[kind];
  const author = p.author === 'provider' ? sign.provider : sign.owner;
  const key = p.sign === 'none' ? null : p.sign === 'provider' ? sign.provider.key : sign.owner.key;
  return { name: author.name, email: author.email, key };
}

const run = (cmd, args, { input, env, cwd } = {}) => {
  try {
    return { ok: true, out: execFileSync(cmd, args, { input, env: env || process.env, cwd, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }).trim() };
  } catch (e) {
    return { ok: false, out: String(e.stdout || '').trim(), err: String(e.stderr || e.message).trim().slice(-300) };
  }
};
const gpg = (args, o = {}) => run('gpg', ['--batch', '--no-tty', ...args], o);
const gitConfig = (root, key) => (root ? run('git', ['-C', root, 'config', '--get', key]).out : '') || '';

/** Armored key text from an environment value: the armored block itself, or base64 of it. */
export function armoredKey(value) {
  const v = String(value || '').trim();
  if (!v) return '';
  if (v.includes('-----BEGIN PGP')) return v.replace(/\\n/g, '\n');
  try {
    const decoded = Buffer.from(v, 'base64').toString('utf8');
    return decoded.includes('-----BEGIN PGP') ? decoded : '';
  } catch {
    return '';
  }
}

/** The fingerprint and user-id emails of the keys in the armored text, without importing it. */
export function keyInfo(armored, env) {
  const r = gpg(['--with-colons', '--import-options', 'show-only', '--import'], { input: armored, env });
  if (!r.ok) return null;
  const lines = r.out.split('\n');
  const fpr = lines.find((l) => l.startsWith('fpr:'))?.split(':')[9] || null;
  const emails = lines.filter((l) => l.startsWith('uid:')).map((l) => (/<([^>]+)>/.exec(l.split(':')[9]) || [])[1]).filter(Boolean);
  return fpr ? { fingerprint: fpr, emails } : null;
}

/** Imports an armored or base64 secret key; returns its fingerprint and emails, or null. */
export function importKey(value, env) {
  const armored = armoredKey(value);
  if (!armored) return null;
  const info = keyInfo(armored, env);
  if (!info) return null;
  const r = gpg(['--import'], { input: armored, env });
  return r.ok || /already in secret keyring|not changed/.test(r.err || '') ? info : null;
}

/** Fingerprint and emails of a secret key in the keyring, found by id, fingerprint or email. */
export function secretKey(id, env) {
  if (!id) return null;
  const r = gpg(['--with-colons', '--list-secret-keys', id], { env });
  if (!r.ok) return null;
  const lines = r.out.split('\n');
  const fpr = lines.find((l) => l.startsWith('fpr:'))?.split(':')[9] || null;
  const emails = lines.filter((l) => l.startsWith('uid:')).map((l) => (/<([^>]+)>/.exec(l.split(':')[9]) || [])[1]).filter(Boolean);
  return fpr ? { fingerprint: fpr, emails } : null;
}

/**
 * The environment's own signing for an email: git's configured identity is that email and
 * git signs commits (commit.gpgsign with a signing key or program). Returns how, or null.
 */
export function environmentSigning(email, { root = null, env = process.env } = {}) {
  const get = (k) => run('git', [...(root ? ['-C', root] : []), 'config', '--get', k], { env }).out || '';
  if (!email || get('user.email').toLowerCase() !== String(email).toLowerCase()) return null;
  if (get('commit.gpgsign') !== 'true' || !(get('user.signingkey') || get('gpg.ssh.program') || get('gpg.program'))) return null;
  return { format: get('gpg.format') || 'openpgp', signingkey: get('user.signingkey'), program: get(get('gpg.format') === 'ssh' ? 'gpg.ssh.program' : 'gpg.program') };
}

/**
 * The identities and keys this machine signs with, and what is missing.
 *
 * @param {{ cfg?: object, root?: string, env?: object, importKeys?: boolean }} o
 * @returns {{ enabled: boolean, owner: { name: string, email: string, key: string|null }, provider: { name: string, email: string, key: string|null }, kinds: object, issues: string[] }}
 */
export function resolveSigning({ cfg = {}, root = null, env = process.env, importKeys = true } = {}) {
  const sc = signingConfig(cfg);
  const need = policyNeeds(sc);
  const issues = [...signingIssues(cfg)];
  const owner = {
    name: env.OWNER_GIT_NAME?.trim() || gitConfig(root, 'user.name'),
    email: env.OWNER_GIT_EMAIL?.trim() || gitConfig(root, 'user.email'),
    key: null,
  };
  let ownerInfo = null;
  if (env.GIT_SIGNING_KEY?.trim()) {
    ownerInfo = importKeys ? importKey(env.GIT_SIGNING_KEY, env) : keyInfo(armoredKey(env.GIT_SIGNING_KEY), env);
    if (!ownerInfo) issues.push('GIT_SIGNING_KEY is set but is not a PGP secret key (armored, or base64 of it)');
  } else if (gitConfig(root, 'user.signingkey')) {
    ownerInfo = secretKey(gitConfig(root, 'user.signingkey'), env);
    if (!ownerInfo) issues.push(`git config user.signingkey (${gitConfig(root, 'user.signingkey')}) has no secret key in this keyring`);
  } else if (need.ownerKey) issues.push('no owner key: set GIT_SIGNING_KEY, or git config user.signingkey on this machine');
  if (need.ownerIdentity && (!owner.name || !owner.email)) issues.push('no owner identity: set OWNER_GIT_NAME and OWNER_GIT_EMAIL, or git config user.name and user.email');
  if (ownerInfo) {
    owner.key = ownerInfo.fingerprint;
    if (owner.email && !ownerInfo.emails.some((e) => e.toLowerCase() === owner.email.toLowerCase()))
      issues.push(`the owner key has no user id with ${owner.email} (it has ${ownerInfo.emails.join(', ') || 'none'}): GitHub would show the commits as Unverified`);
  }
  const provider = { ...sc.provider, key: null };
  let provInfo = null;
  const fromEnvironment = environmentSigning(provider.email, { root, env });
  if (fromEnvironment) {
    provider.key = ENVIRONMENT_KEY;
    provider.via = `this machine's git (${fromEnvironment.format} signing${fromEnvironment.program ? ` by ${fromEnvironment.program}` : ''})`;
  } else if (env.PROVIDER_SIGNING_KEY?.trim()) {
    provInfo = importKeys ? importKey(env.PROVIDER_SIGNING_KEY, env) : keyInfo(armoredKey(env.PROVIDER_SIGNING_KEY), env);
    if (!provInfo) issues.push('PROVIDER_SIGNING_KEY is set but is not a PGP secret key (armored, or base64 of it)');
  } else provInfo = secretKey(provider.email, env);
  if (need.providerKey && !provider.key && !provInfo && !env.PROVIDER_SIGNING_KEY?.trim())
    issues.push(`no provider signing for ${provider.email}: this machine's git does not sign as it, and PROVIDER_SIGNING_KEY is not set (patternflow signing provider-key creates one)`);
  if (provInfo) {
    provider.key = provInfo.fingerprint;
    provider.via = env.PROVIDER_SIGNING_KEY?.trim() ? 'PROVIDER_SIGNING_KEY' : 'the gpg keyring';
  }
  if (owner.key && provider.key && owner.key === provider.key) issues.push('the owner and the provider sign with the same key');
  return { enabled: !!sc.enabled, owner, provider, kinds: sc.kinds, issues };
}

/**
 * Environment that makes every `git commit`, merge and tag of a process author and sign as
 * the identity: identity variables plus git configuration through GIT_CONFIG_COUNT.
 */
export function gitEnv(identity) {
  if (!identity?.name || !identity?.email) return {};
  const conf = identity.key === ENVIRONMENT_KEY
    ? [
        // the environment's signing setup (key, format, program) is left as it is
        ['user.name', identity.name],
        ['user.email', identity.email],
        ['commit.gpgsign', 'true'],
        ['tag.gpgsign', 'true'],
      ]
    : identity.key
    ? [
        ['user.name', identity.name],
        ['user.email', identity.email],
        ['user.signingkey', identity.key],
        ['gpg.format', 'openpgp'],
        ['commit.gpgsign', 'true'],
        ['tag.gpgsign', 'true'],
      ]
    : [
        ['user.name', identity.name],
        ['user.email', identity.email],
        ['commit.gpgsign', 'false'],
      ];
  const env = {
    GIT_AUTHOR_NAME: identity.name,
    GIT_AUTHOR_EMAIL: identity.email,
    GIT_COMMITTER_NAME: identity.name,
    GIT_COMMITTER_EMAIL: identity.email,
    GIT_CONFIG_COUNT: String(conf.length),
  };
  conf.forEach(([k, v], i) => {
    env[`GIT_CONFIG_KEY_${i}`] = k;
    env[`GIT_CONFIG_VALUE_${i}`] = v;
  });
  return env;
}

/** Signature of a commit: git's status letter, the signing key's fingerprint, the message. */
export function commitSignature(root, sha, env) {
  const r = run('git', ['-C', root, 'log', '-1', '--format=%G?%x00%GF%x00%GP%x00%B', sha], { env });
  if (!r.ok) return null;
  const [status, fpr, primary, ...body] = r.out.split('\0');
  return { sha, status, fingerprint: fpr || primary || '', message: body.join('\0') };
}

/**
 * Commits in `range` that are not signed by `key` (good signature, `G`, or good with an
 * unknown trust, `U`; skipped with `signed: false`), or that lack one of the `lines`.
 *
 * @returns {{ sha: string, problem: string }[]}
 */
export function checkCommits(root, range, { key = null, signed = true, lines = [], env } = {}) {
  const list = run('git', ['-C', root, 'rev-list', '--no-merges', range], { env });
  if (!list.ok) return [{ sha: range, problem: `cannot list ${range}: ${list.err}` }];
  const out = [];
  for (const sha of list.out.split('\n').filter(Boolean)) {
    const s = commitSignature(root, sha, env);
    if (!s) {
      out.push({ sha, problem: 'unreadable commit' });
      continue;
    }
    // the environment's signature (often SSH) is checked by GitHub, not here: it must be present
    const envSigned = key === ENVIRONMENT_KEY && /^gpgsig /m.test(run('git', ['-C', root, 'cat-file', 'commit', sha], { env }).out);
    if (signed && !envSigned && !['G', 'U'].includes(s.status)) out.push({ sha, problem: `not signed (signature status ${s.status || '?'})` });
    else if (signed && key && key !== ENVIRONMENT_KEY && !sameKey(key, s.fingerprint)) out.push({ sha, problem: `signed by ${s.fingerprint}, not by the expected key` });
    else {
      const have = s.message.split('\n').map((l) => l.trim());
      const missing = lines.find((l) => !have.includes(l.trim()));
      if (missing) out.push({ sha, problem: `the message lacks "${missing}"` });
    }
  }
  return out;
}

// Fingerprints, or a fingerprint and a long key id (its last 16 hex digits).
const sameKey = (a, b) => {
  const x = String(a || '').toUpperCase();
  const y = String(b || '').toUpperCase();
  return !!x && !!y && (x === y || x.endsWith(y) || y.endsWith(x));
};

/** A tag on the commit signed by the provider: its co-signature of an owner-signed spec. */
export function cosign(root, sha, provider, env = process.env) {
  const tag = `cosign/${sha.slice(0, 12)}`;
  const keyArgs = provider.key === ENVIRONMENT_KEY ? [] : ['-u', provider.key];
  const r = run('git', ['-C', root, 'tag', '-s', ...keyArgs, '-m', `Co-signed by ${provider.name} <${provider.email}>`, tag, sha], {
    env: { ...env, ...gitEnv(provider) },
  });
  return r.ok ? { ok: true, tag } : { ok: false, error: r.err };
}

/** Creates a provider key (ed25519, no passphrase, no expiry) in a keyring; returns its armor. */
export function generateProviderKey({ name, email }, env = process.env) {
  const made = gpg(['--passphrase', '', '--pinentry-mode', 'loopback', '--quick-gen-key', `${name} <${email}>`, 'ed25519', 'sign', 'never'], { env });
  if (!made.ok) return { ok: false, error: made.err };
  const info = secretKey(email, env);
  const secret = gpg(['--armor', '--pinentry-mode', 'loopback', '--passphrase', '', '--export-secret-keys', info.fingerprint], { env });
  const pub = gpg(['--armor', '--export', info.fingerprint], { env });
  return { ok: secret.ok, fingerprint: info.fingerprint, secret: secret.out, public: pub.out };
}
