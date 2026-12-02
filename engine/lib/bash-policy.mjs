// Bash command policy for L3 sessions (.patternflow-ai-factory/loop), shared by the
// hooks bash-guard.mjs (denies) and emit-event.mjs (does not emit verify for what is denied
// and labels the repo of git.commit/git.push_attempt).
// Resolves the target repo of each `git` by `-C <path>`, by a previous `cd <path>`
// in the same command, or by the hook's cwd.
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { homedir } from 'node:os';
import { isProtectedBranch } from './target-base.mjs';
import { baseBranch, loadProject } from './project.mjs';
import { kitPathReason, INLINE_KIT_PATHS } from './kit-guard.mjs';
import { secretBashReason } from './secret-guard.mjs';

const HEREDOC = /<<-?\s*(['"]?)(\w+)\1[^\n]*\n[\s\S]*?\n[ \t]*\2\b/g;
const QUOTED = /"(?:[^"\\]|\\.)*"|'[^']*'/g;
// Subcommands that create a commit on the current branch.
const COMMITTING = new Set(['commit', 'cherry-pick', 'revert']);

const RULES = [
  {
    re: /\b(npm|pnpm|yarn|bun) run lint\b/,
    reason:
      'A whole-repo lint run is not allowed in an L3 session. Run `patternflow lint-new <repoRoot>` for each repo you changed (it reports only the problems your change introduced), without --fix.',
  },
  {
    re: /\beslint\b[^|;&]*--fix/,
    reason:
      'eslint --fix is not allowed in an L3 session: fixes must be deliberate edits. Run `patternflow lint-new <repoRoot>` and apply the corrections by hand.',
  },
  {
    re: /\bgit push\b/,
    reason:
      'git push is forbidden in an L3 session (UNATTENDED-L3.md section 3). Commit locally; the owner pushes.',
  },
  {
    re: /--no-gpg-sign\b|\bcommit\.gpgsign\s*=\s*false\b|\bgit\b[^|;&]*\bconfig\b[^|;&]*\b(user\.(name|email|signingkey)|commit\.gpgsign|gpg\.format)\b/i,
    reason:
      'Commit signing and identity are set by the driver (docs/signing.md): do not skip the signature or change user.name, user.email, user.signingkey or commit.gpgsign. Commit normally; the owner signs.',
  },
  {
    re: /--no-verify\b/,
    reason:
      '--no-verify is forbidden in an L3 session: hooks must run. Fix what the hook reports and commit again without the flag.',
  },
];

// The part of the command the shell runs: without heredoc bodies and without quotes.
export function executablePart(cmd) {
  return String(cmd || '')
    .replace(HEREDOC, ' ')
    .replace(QUOTED, ' ');
}

// Tokenises the command into segments (&&, ||, ;, |, &, newline, parentheses),
// respecting quotes; each token comes without its quotes. Heredoc bodies are discarded.
export function segments(cmd) {
  const s = String(cmd || '').replace(HEREDOC, ' ');
  const out = [];
  let tokens = [];
  let cur = '';
  let has = false;
  let q = null;
  const pushTok = () => {
    if (has) tokens.push(cur);
    cur = '';
    has = false;
  };
  const pushSeg = () => {
    pushTok();
    if (tokens.length) out.push(tokens);
    tokens = [];
  };
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {
      if (c === q) q = null;
      else if (c === '\\' && q === '"' && i + 1 < s.length) cur += s[++i];
      else cur += c;
      continue;
    }
    if (c === '"' || c === "'") {
      q = c;
      has = true;
    } else if (c === '\\' && i + 1 < s.length) {
      cur += s[++i];
      has = true;
    } else if ((c === '&' || c === '|') && s[i + 1] === c) {
      pushSeg();
      i++;
    } else if (';|&\n()'.includes(c)) pushSeg();
    else if (/\s/.test(c)) pushTok();
    else {
      cur += c;
      has = true;
    }
  }
  pushSeg();
  return out;
}

// Shell path to Node path: /d/x (Git Bash) becomes D:/x on Windows.
export function shellPath(base, p) {
  let s = String(p);
  if (s === '~' || s.startsWith('~/')) s = homedir() + s.slice(1);
  const m = /^\/([a-zA-Z])(\/.*)?$/.exec(s);
  if (m && process.platform === 'win32') s = `${m[1].toUpperCase()}:${m[2] || '/'}`;
  return resolve(base, s);
}

// Each git invocation in the command: { sub, args, dir }, dir already resolved.
export function gitInvocations(cmd, cwd) {
  const out = [];
  let dir = cwd;
  for (const t of segments(cmd)) {
    let i = 0;
    while (i < t.length && /^\w+=/.test(t[i])) i++;
    const head = t[i];
    if ((head === 'cd' || head === 'pushd') && t[i + 1]) {
      dir = shellPath(dir, t[i + 1]);
      continue;
    }
    if (head !== 'git' && !/[\\/]git(\.exe)?$/.test(head || '')) continue;
    let gdir = dir;
    let j = i + 1;
    while (j < t.length && t[j].startsWith('-')) {
      if (t[j] === '-C' && t[j + 1] !== undefined) {
        gdir = shellPath(gdir, t[j + 1]);
        j += 2;
      } else if (['-c', '--git-dir', '--work-tree', '--namespace'].includes(t[j])) j += 2;
      else j += 1;
    }
    out.push({ sub: t[j] ?? null, args: t.slice(j + 1), dir: gdir });
  }
  return out;
}

function gitOut(dir, args) {
  try {
    return execFileSync('git', ['-C', dir, ...args], {
      encoding: 'utf8',
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return null;
  }
}

const norm = (p) => {
  const s = resolve(String(p)).replace(/\\/g, '/').replace(/\/+$/, '');
  return process.platform === 'win32' ? s.toLowerCase() : s;
};

let roots = null;
export function loopRoots() {
  if (roots) return roots;
  roots = {};
  try {
    // The driver exports both roots to every session; outside a driver run the project
    // config is read from the nearest .patternflow-ai-factory folder.
    let primary = process.env.FACTORY_PROJECT_ROOT;
    let secondary = process.env.FACTORY_SECONDARY_ROOT;
    if (!primary) {
      const p = loadProject();
      primary = p.repos.primary.root;
      secondary = p.repos.secondary?.root;
    }
    if (primary) roots.primary = norm(primary);
    if (secondary) roots.secondary = norm(secondary);
  } catch {
    /* no project: every repo is unknown */
  }
  return roots;
}

// { repo: 'frontend'|'backend'|'unknown', repoPath } of the target directory.
export function repoOf(dir) {
  const top = gitOut(dir, ['rev-parse', '--show-toplevel']);
  const repoPath = top ? resolve(top).replace(/\\/g, '/') : String(dir).replace(/\\/g, '/');
  const key = norm(repoPath);
  const r = loopRoots();
  const repo = key === r.primary ? 'primary' : key === r.secondary ? 'secondary' : 'unknown';
  return { repo, repoPath };
}

// Target repo of the command's first `git <sub>` invocation (or null).
export function gitTarget(cmd, cwd, subs) {
  const inv = gitInvocations(cmd, cwd).find((g) => subs.includes(g.sub));
  return inv ? { ...inv, ...repoOf(inv.dir) } : null;
}

// Commit on the base branch/master or on any develop-* (the target base): denied. Finishing a merge in progress (MERGE_HEAD) and
// --abort/--quit stay allowed; `git merge` is never touched.
function protectedCommit(cmd, cwd, env) {
  for (const g of gitInvocations(cmd, cwd)) {
    if (!COMMITTING.has(g.sub)) continue;
    if (g.args.some((a) => a === '--abort' || a === '--quit')) continue;
    const branch = gitOut(g.dir, ['symbolic-ref', '--short', '-q', 'HEAD']);
    if (!branch || !isProtectedBranch(branch)) continue;
    if (g.sub === 'commit' && gitOut(g.dir, ['rev-parse', '-q', '--verify', 'MERGE_HEAD']))
      continue;
    const { repo, repoPath } = repoOf(g.dir);
    const want = env?.FACTORY_TASK_BRANCH
      ? ` The task branch is \`${env.FACTORY_TASK_BRANCH}\`: \`git -C ${repoPath} checkout ${env.FACTORY_TASK_BRANCH}\` (add \`-b\` when it does not exist yet; uncommitted changes carry over).`
      : '';
    return `git ${g.sub} on ${branch} (${repo} repo, ${repoPath}) is not allowed in an L3 task session: work and commit only on the task branch, then merge it into ${env?.FACTORY_TARGET_BASE || baseBranch()} at close with \`git merge\`.${want}`;
  }
  return null;
}

// Commands that write to the files they receive as arguments.
const KIT_WRITERS = new Set([
  'tee', 'cp', 'mv', 'rm', 'rmdir', 'touch', 'truncate', 'install', 'ln', 'chmod', 'chown', 'patch', 'dd',
]);
// Git subcommands that rewrite working tree files.
const KIT_GIT_WRITERS = new Set(['checkout', 'restore', 'reset', 'apply', 'am', 'clean', 'rm', 'mv']);
const INTERPRETERS = new Set(['python', 'python3', 'node', 'ruby', 'perl', 'php']);
const WRITE_WORDS = /write|dump|unlink|rename|remove|rmtree|append|copy|truncate|,\s*['"][wa]/i;

// The kit is read-only in a loop session: denies writing to it through Bash. Best
// effort (redirections, write commands, sed -i, git that rewrites files,
// inline interpreter code); Write/Edit has its own hook (hooks/kit-guard.mjs).
export function kitBashReason(cmd, cwd) {
  const r = loopRoots();
  if (!r.primary && !r.secondary) return null;
  const check = (base, tok) => {
    if (!tok || /^[&|]/.test(tok)) return null;
    return kitPathReason(shellPath(base, tok).replace(/\\/g, '/'), r);
  };
  let dir = cwd;
  for (const t of segments(cmd)) {
    let i = 0;
    while (i < t.length && /^\w+=/.test(t[i])) i++;
    const head = (t[i] || '').split(/[\\/]/).pop();
    if ((head === 'cd' || head === 'pushd') && t[i + 1]) {
      dir = shellPath(dir, t[i + 1]);
      continue;
    }
    const args = t.slice(i + 1);
    // redirections: `> f`, `>> f`, `2> f`, `>f`
    for (let k = 0; k < t.length; k++) {
      const m = /^(?:\d*>>?|&>>?)(.*)$/.exec(t[k]);
      if (!m) continue;
      const why = check(dir, m[1] || t[k + 1]);
      if (why) return why;
    }
    const inPlace = head === 'sed' || head === 'perl' ? args.some((a) => /^-[A-Za-z]*i|^--in-place/.test(a)) : false;
    if (KIT_WRITERS.has(head) || inPlace)
      for (const a of args.filter((x) => !x.startsWith('-'))) {
        const why = check(dir, a);
        if (why) return why;
      }
    if (INTERPRETERS.has(head) && args.some((a) => /^-[a-z]*[ce]$/.test(a)))
      for (const a of args) {
        const why = a.startsWith('-') || !WRITE_WORDS.test(a) ? null : kitInlineReason(a);
        if (why) return why;
      }
  }
  for (const g of gitInvocations(cmd, cwd))
    if (KIT_GIT_WRITERS.has(g.sub))
      for (const a of g.args.filter((x) => !x.startsWith('-'))) {
        const why = check(g.dir, a);
        if (why) return why;
      }
  return null;
}

// Inline code that names a kit path (relative): `.claude/`, `.patternflow-ai-factory/loop/`...
function kitInlineReason(code) {
  const r = loopRoots();
  for (const lit of INLINE_KIT_PATHS)
    if (code.includes(lit)) return kitPathReason(`${r.primary || r.secondary}/${lit}`, r);
  return null;
}

// Reason the command is denied, or null when it is allowed.
export function denyReason(cmd, cwd, env = process.env) {
  const bare = executablePart(cmd);
  const hit = RULES.find(({ re }) => re.test(bare));
  if (hit) return hit.reason;
  // `git -C <dir> push`, `git -c k=v push`: the push rule above only sees `git push` written together
  if (gitInvocations(cmd, cwd || process.cwd()).some((g) => g.sub === 'push')) return RULES.find(({ re }) => re.test('git push')).reason;
  return (
    secretBashReason(cmd, cwd || process.cwd(), segments) ||
    kitBashReason(cmd, cwd || process.cwd()) ||
    protectedCommit(cmd, cwd || process.cwd(), env)
  );
}
