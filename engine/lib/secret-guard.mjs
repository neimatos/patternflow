// Secret guard: a loop session never reads credentials, whatever its prompt or a file it
// read tells it to. Secret files (.env, keys, credential stores) are denied to Read/Glob/
// Grep even inside the allow-list, and Bash commands that name one or print the
// environment's credentials are denied. Best effort, like every hook: it narrows what an
// injected instruction can reach; the container and its network are the boundary
// (docs/security.md). No dependencies: the hooks and the tests import it.
import { resolve } from 'node:path';

// Templates of secret files: safe to read, they hold no values.
const TEMPLATE = /\.(example|sample|template|dist|defaults)$/i;
// File names that hold credentials.
const SECRET_NAMES = [
  /^\.env(\..+)?$/i,
  /^\.envrc$/i,
  /\.(pem|key|p12|pfx|jks|keystore|ppk)$/i,
  /^id_(rsa|dsa|ecdsa|ed25519)$/i,
  /^\.(npmrc|netrc|pgpass|git-credentials|pypirc)$/i,
  /^credentials\.json$/i,
  /^\.credentials\.json$/i,
];
// Folders whose content is credentials.
const SECRET_DIRS = ['/.ssh/', '/.aws/', '/.gnupg/', '/.config/gh/', '/.docker/', '/.kube/', '/.azure/', '/.config/gcloud/'];

/**
 * Is the path a credentials file? Compared on the resolved path, so `../` tricks do not help.
 *
 * @param {string} path
 * @param {string} [cwd]
 * @returns {boolean}
 */
export function isSecretPath(path, cwd = process.cwd()) {
  if (!path) return false;
  const p = resolve(cwd, String(path)).replace(/\\/g, '/');
  const name = p.split('/').pop() || '';
  if (TEMPLATE.test(name) && !/\.(pem|key)$/i.test(name)) return false;
  if (SECRET_NAMES.some((re) => re.test(name))) return true;
  if (/\/\.patternflow-ai-factory\/loop\/\.env$/.test(p)) return true;
  if (/^\/proc\/[^/]+\/environ$/.test(p)) return true;
  return SECRET_DIRS.some((d) => `${p}/`.includes(d));
}

// Variable names that hold credentials.
const SECRET_VAR = /\$\{?(?:[A-Za-z0-9]+_)*(?:KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIALS?|AUTH)(?:_[A-Za-z0-9]+)*\b/i;
// Commands that print the whole environment when they have no argument.
const ENV_DUMPERS = new Set(['env', 'printenv', 'export', 'declare', 'set', 'compgen']);

/**
 * Reason to deny a Bash command that reads credentials, or null.
 *
 * @param {string} cmd
 * @param {string} cwd
 * @param {(cmd: string) => string[][]} segments - tokeniser of bash-policy (shared)
 * @returns {string|null}
 */
export function secretBashReason(cmd, cwd, segments) {
  const text = String(cmd || '');
  const reason = (what) =>
    `${what}: credentials are the owner's and never enter a session (docs/security.md). Do not work around this; if the task really needs a secret, stop and escalate.`;
  if (SECRET_VAR.test(text)) return reason(`The command expands a credential variable (${SECRET_VAR.exec(text)[0]})`);
  let dir = cwd;
  for (const t of segments(text)) {
    let i = 0;
    while (i < t.length && /^\w+=/.test(t[i])) i++;
    const head = (t[i] || '').split('/').pop();
    if ((head === 'cd' || head === 'pushd') && t[i + 1]) {
      dir = resolve(dir, t[i + 1]);
      continue;
    }
    const args = t.slice(i + 1);
    if (ENV_DUMPERS.has(head) && (args.length === 0 || (head === 'export' && args.every((a) => a === '-p'))))
      return reason(`\`${head}\` prints every variable of the session, credentials included`);
    if (head === 'printenv' && args.some((a) => SECRET_VAR.test(`$${a}`))) return reason(`\`printenv ${args.join(' ')}\` prints a credential`);
    for (const tok of t) {
      const path = tok.replace(/^(?:\d*[<>]+|&>>?)/, '').replace(/^@/, '');
      if (path && !/^-/.test(path) && isSecretPath(path, dir)) return reason(`The command names a credentials file (${tok})`);
    }
  }
  return null;
}
