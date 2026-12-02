# Commit signing

**English** | [Português (Brasil)](pt-BR/signing.md)

Who authors and signs each commit the loop makes, and which lines its
message gets. Off by default; turn it on with `signing.enabled` in
`loop.config.json`. Each project sets its own policy; when it is on, the loop
does not start while a key or an identity the policy needs is missing.

## Three kinds of commit

| Kind | What |
|---|---|
| `task` | The work you asked for: a new feature, an improvement, a chore, a fix, a rollback to an earlier version |
| `spec` | A spec written from a scenario you asked the session to analyse, before it enters the TODO |
| `kit` | Docs, bookkeeping, loop state: run records, the DONE rotation, uncommitted run state |

## The policy: yours to set

For each kind, `signing.kinds.<kind>` says:

| Key | Values |
|---|---|
| `author` | `owner` (you) or `provider` (the coding agent's identity) |
| `sign` | `owner`, `provider`, `owner+provider-tag` (you sign the commit; the provider signs a tag `cosign/<sha>` on it, since a commit holds one signature) or `none` |
| `lines` | Lines added at the end of the message; `{provider}` becomes `Name <email>` |

A kind you leave out keeps the default below; a key you leave out of a kind
keeps that key's default.

### The default policy

```json
"signing": {
  "enabled": true,
  "provider": { "name": "Claude", "email": "noreply@anthropic.com" },
  "kinds": {
    "task": { "author": "owner", "sign": "owner", "lines": ["Generated with Claude Code"] },
    "spec": { "author": "owner", "sign": "owner+provider-tag", "lines": ["Co-authored-by: {provider}"] },
    "kit": { "author": "provider", "sign": "provider", "lines": [] }
  }
}
```

| Kind | Author | Signed by | Message |
|---|---|---|---|
| `task` | You | Your key, never the provider's | Ends with `Generated with Claude Code` |
| `spec` | You | Your key, plus the provider's tag on the same commit | `Co-authored-by: Claude <noreply@anthropic.com>` |
| `kit` | The provider | The provider's key | No extra line |

### Other choices

- `Co-authored-by` on every task, signed by you:
  `"task": { "lines": ["Co-authored-by: {provider}"] }`.
- Tasks authored by you but signed by the provider's key:
  `"task": { "sign": "provider" }`.
- No signatures at all, only the message lines checked:
  `"sign": "none"` on each kind. Then no key is needed.
- Bookkeeping as your own commits: `"kit": { "author": "owner", "sign": "owner" }`.

`patternflow signing` prints the policy in force, kind by kind.

## Where the keys come from

| | Identity | Key |
|---|---|---|
| You (owner) | `OWNER_GIT_NAME`, `OWNER_GIT_EMAIL`; else `git config user.name`, `user.email` | `GIT_SIGNING_KEY` (the armored secret key, or base64 of it, imported at start); else `git config user.signingkey` on your machine |
| Provider | `signing.provider`; default `Claude <noreply@anthropic.com>` | First the environment's own git signing, when git's identity is the provider's email (a Claude Code cloud session has it); else `PROVIDER_SIGNING_KEY`; else the secret key in the keyring whose user id has the provider's email |

Only the keys your policy uses are required. Keys must have no passphrase: the
loop signs unattended. Your key: in a cloud environment, set `GIT_SIGNING_KEY`
and `OWNER_GIT_*` as secrets; on your machine, your git setup is enough.

**The provider in a cloud session needs nothing.** A Claude Code cloud session
already configures git as `Claude <noreply@anthropic.com>` and signs commits
itself (SSH signing through the environment's program), and GitHub shows
those commits as Verified. The kit finds that setup and uses it for the
provider's commits and tags, leaving its key and program alone. Your own
commits still use your key: the session's git is set to it for those kinds.

**Elsewhere** (your machine, a container of your own), create a provider key
once:

```bash
patternflow signing provider-key
```

It prints the value for `PROVIDER_SIGNING_KEY` and the public key. GitHub shows
a commit as Verified only when the key's email is verified on a GitHub account;
`noreply@anthropic.com` is not, so commits signed by such a key show as
Unverified. Your commits are Verified when your key is on your GitHub account
and `OWNER_GIT_EMAIL` is a verified email of it.

```bash
patternflow signing
```

shows the policy, which keys were found and what is missing.
`patternflow doctor` checks the same.

## How the loop applies it

- **Task sessions** run with git set to the `task` kind: its author, and its
  signing key unless it signs nothing, through the environment. A plain
  `git commit` in a session follows the policy. The prompt asks for the
  kind's message lines.
- **The Bash guard** denies `--no-gpg-sign`, `commit.gpgsign=false`, and
  setting `user.name`, `user.email`, `user.signingkey` or `commit.gpgsign`.
- **At close**, the driver checks every commit of the task branch against the
  `task` policy: the expected key (unless unsigned) and every line. A commit
  that fails parks the task, with each commit and its problem, and nothing is
  published.
- **The driver's own commits** (the DONE rotation, the records branch) follow
  the `kit` policy.

## Outside the loop

```bash
patternflow commit --kind task -- -m "feat: booking calendar"
```

```bash
patternflow commit --kind spec -- -m "docs: spec of the waiting list"
```

```bash
patternflow commit --kind kit -- -m "docs: README"
```

Each uses the kind's author and key, adds its lines, and creates the
provider's tag when the kind is `owner+provider-tag`. Arguments after `--` go
to `git commit`.
