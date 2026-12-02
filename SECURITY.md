# Security policy

PatternFlow is **experimental**. It starts coding agents that run commands and
change code without a person approving each step. Read
[docs/security.md](docs/security.md) before running it, and run it only in an
environment you can throw away.

## Supported versions

| Version | Security fixes |
|---|---|
| Latest release on `main` | Yes |
| Anything older | No |

## Reporting a vulnerability

Do not open a public issue for a vulnerability.

Report it privately through GitHub: on the repository page, **Security** >
**Report a vulnerability** (private vulnerability reporting). Include:

- what an attacker can do, and what they need first (access, a crafted
  repository, a malicious prompt, a network position);
- the steps to reproduce it, with the version or commit;
- the impact you see, and a fix if you have one.

What to expect:

| Step | When |
|---|---|
| Acknowledgement | Within 7 days |
| First assessment (accepted or not, severity) | Within 14 days |
| Fix or mitigation for an accepted report | Depends on severity; you are kept informed |
| Public advisory | After the fix is released, crediting you unless you ask not to be |

## In scope

- The driver, the hooks and their guards (`engine/`).
- The CLI (`bin/`) and the dashboard server and page (`server/`).
- The templates a project is scaffolded from (`template/`), and the plugin
  files (`.claude-plugin/`, `skills/`).

## Out of scope

- The behaviour of the coding CLI or the model a project uses (report those to
  their vendors), except where PatternFlow fails to apply a guard it documents.
- The hooks being bypassed by a determined session. The hooks are documented as
  best effort, not a sandbox; isolation comes from the environment
  ([docs/security.md](docs/security.md)). A bypass of a documented guard is
  still welcome as a regular issue.
- Problems that need the dashboard to be bound beyond `127.0.0.1` by the
  owner and its token to be shared.
