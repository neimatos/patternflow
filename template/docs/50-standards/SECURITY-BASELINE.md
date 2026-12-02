# Security Baseline

The kit's closed security checklist. Owned by the project: distil it from
OWASP ASVS levels 1-2 and the project's own security documentation. Every
task's spec carries a `security` section mapping to these items;
`diff-reviewer` checks the diff against them; the program's final sweep
audits each feature against them at full depth.

This document points to the deep material, it does not rewrite it:

- {Paths of the project's security documents, one per line.}

## The checklist

Every item is checked per task (scoped to the diff) and per feature (the
final sweep). "n/a" is acceptable only with a written justification in the
spec. The heading ids are the risk ids the lane-router and the Sr. PE plan
use (`lane_checks.sensitive`); keep them.

### auth

{How authentication and sessions work, and what a change to them must preserve.}

### tokens

{How tokens are issued, stored, rotated and revoked. Tokens are never logged.}

### email

{Which flows send email, and the rules for templates, recipients and links.}

### tenant_isolation

Data isolation between accounts/organizations. {How every scoped query is
filtered, and the only documented paths that cross the boundary.}

### destructive

{Rules for endpoints and jobs that delete or irreversibly change data.}

### uploads

Uploaded or referenced external content (files, URLs) is validated for
type, size and destination. {Project specifics.}

### authorization

Every endpoint carries an authorization check - no unprotected route
without an explicit, documented public decision. {How permissions are
declared and checked.}

### output_shaping

No password, token, hash or internal field in any response. Error
responses never leak stack traces, query text or internal identifiers.
{Project specifics, such as field policies per profile.}

### injection

No raw SQL without parameters. No string-built queries. No shell-outs
built from user input. {Input validation rules per layer.}

### secrets

Environment variables only. Never in code, logs, commits or client
bundles.

### abuse_controls

Rate limiting present on authentication and mutation endpoints.
{Where it is configured.}

## Wiring

- **Spec (PHASE 1):** the `security` section addresses each item or
  justifies "n/a". The gate checklist (`phase-done.md`) blocks GATE 1
  without it.
- **Build phases:** the builder agents apply the spec's security section;
  they never improvise beyond it.
- **Review (PHASE 6):** `diff-reviewer` checks the diff item by item.
- **Final sweep:** full-depth audit per feature, same items, over the
  code as it stands - not a diff.
