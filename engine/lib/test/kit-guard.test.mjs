// Kit guard: what a loop session cannot change, and what stays free
// (records, probes, feature registry, pattern documents, app code).
import './develop-base.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const FE = mkdtempSync(join(tmpdir(), 'kit-fe-')).replace(/\\/g, '/');
const BE = mkdtempSync(join(tmpdir(), 'kit-be-')).replace(/\\/g, '/');
process.env.FACTORY_PROJECT_ROOT = FE;
process.env.FACTORY_SECONDARY_ROOT = BE;
const { isKitProtected, kitPathReason } = await import('../kit-guard.mjs');
const { denyReason } = await import('../bash-policy.mjs');
test.after(() => {
  rmSync(FE, { recursive: true, force: true });
  rmSync(BE, { recursive: true, force: true });
});

test('kit machinery, policy and CI are protected; task records and code are not', () => {
  const protectedFe = [
    '.patternflow-ai-factory/loop/run.mjs',
    '.patternflow-ai-factory/loop/hooks/bash-guard.mjs',
    '.patternflow-ai-factory/loop/prompts/_conventions.md',
    '.patternflow-ai-factory/kit/engine/run.mjs',
    '.patternflow-ai-factory/agents/docs-scribe.md',
    '.patternflow-ai-factory/checklists/security-review.md',
    '.patternflow-ai-factory/context-packs/_how-to-build-a-pack.md',
    '.patternflow-ai-factory/factory.config.json',
    '.patternflow-ai-factory/factory.config.yml',
    '.patternflow-ai-factory/README.md',
    '.patternflow-ai-factory/docs/00-product/DECISION-POLICY.md',
    '.patternflow-ai-factory/docs/50-standards/UNATTENDED-L3.md',
    '.patternflow-ai-factory/docs/50-standards/CODING-STANDARD.md',
    '.claude/skills/run-loop/SKILL.md',
    '.claude/agents/diff-reviewer.md',
    '.github/workflows/ci.yml',
    '.husky/pre-commit',
  ];
  const openFe = [
    '.patternflow-ai-factory/docs/20-tasks/TODO.md',
    '.patternflow-ai-factory/docs/20-tasks/DONE.md',
    '.patternflow-ai-factory/docs/20-tasks/active/T-SELLER-001.md',
    '.patternflow-ai-factory/docs/20-tasks/plans/T-SELLER-001.md',
    '.patternflow-ai-factory/e2e/T-SELLER-001/probe.cjs',
    '.patternflow-ai-factory/e2e/MANIFEST.md',
    '.patternflow-ai-factory/templates/features.json',
    '.patternflow-ai-factory/docs/50-standards/PATTERNS.md',
    '.patternflow-ai-factory/docs/40-ux/UX-PATTERNS.md',
    '.patternflow-ai-factory/docs/10-architecture/PACKAGE-BOUNDARIES.md',
    '.patternflow-ai-factory/loop-notes.md',
    'apps/tenant/src/main.tsx',
    'packages/shared-ui/src/a.ts',
  ];
  for (const p of protectedFe) assert.equal(isKitProtected(p, 'primary'), true, p);
  for (const p of openFe) assert.equal(isKitProtected(p, 'primary'), false, p);
  assert.equal(isKitProtected('.github/workflows/ci.yml', 'secondary'), true);
  assert.equal(isKitProtected('.husky/pre-commit', 'secondary'), true);
  assert.equal(isKitProtected('apps/api/src/a.ts', 'secondary'), false);
  assert.equal(isKitProtected('docs/security/AUDIT-BASELINE-2026-10.md', 'secondary'), false);
});

test('kitPathReason resolves against the repository roots only', () => {
  const roots = { primary: FE, secondary: BE };
  assert.match(kitPathReason(`${FE}/.claude/agents/a.md`, roots), /read-only in a loop run/);
  assert.match(kitPathReason(`${BE}/.github/workflows/ci.yml`, roots), /read-only in a loop run/);
  assert.equal(kitPathReason(`${FE}/apps/tenant/a.ts`, roots), null);
  assert.equal(kitPathReason('/somewhere/else/.claude/agents/a.md', roots), null);
  assert.equal(kitPathReason(FE, roots), null);
});

function hook(tool, input) {
  const r = spawnSync('node', [join(here, '..', '..', 'hooks', 'kit-guard.mjs')], {
    input: JSON.stringify({ tool_name: tool, tool_input: input, cwd: FE }),
    env: { ...process.env, FACTORY_PROJECT_ROOT: FE, FACTORY_SECONDARY_ROOT: BE },
    encoding: 'utf8',
  });
  return r.stdout ? JSON.parse(r.stdout).hookSpecificOutput : null;
}

test('the Write/Edit hook denies kit files and lets task files through', () => {
  const d = hook('Edit', { file_path: `${FE}/.patternflow-ai-factory/loop/run.mjs` });
  assert.equal(d.permissionDecision, 'deny');
  assert.match(d.permissionDecisionReason, /stop, report it in one message and wait for the owner/);
  assert.equal(hook('Write', { file_path: `${FE}/.claude/skills/x/SKILL.md` }).permissionDecision, 'deny');
  assert.equal(hook('NotebookEdit', { notebook_path: `${BE}/.github/workflows/ci.yml` }).permissionDecision, 'deny');
  assert.equal(hook('Edit', { file_path: '.claude/agents/a.md' }).permissionDecision, 'deny', 'relative path resolves from cwd');
  assert.equal(hook('Write', { file_path: `${FE}/.patternflow-ai-factory/docs/20-tasks/active/T-SELLER-001.md` }), null);
  assert.equal(hook('Edit', { file_path: `${BE}/apps/api/src/a.ts` }), null);
  assert.equal(hook('Read', { file_path: `${FE}/.patternflow-ai-factory/loop/run.mjs` }), null, 'reading the kit stays allowed');
});

test('Bash writes to the kit are denied', () => {
  const denied = [
    'echo x > .claude/agents/a.md',
    'cat a >> .patternflow-ai-factory/loop/run.mjs',
    'echo x 2> .github/workflows/ci.yml',
    'tee .github/workflows/ci.yml < a',
    "sed -i 's/a/b/' .patternflow-ai-factory/agents/docs-scribe.md",
    'cp x .patternflow-ai-factory/agents/a.md',
    'rm .patternflow-ai-factory/loop/lib/x.mjs',
    'mv a .claude/skills/b',
    'git checkout origin/develop -- .patternflow-ai-factory/loop/run.mjs',
    'git restore .claude/agents/a.md',
    'cd .patternflow-ai-factory/loop && touch x',
    `cd ${FE} && echo x > .husky/pre-commit`,
    `echo x > ${BE}/.github/workflows/ci.yml`,
    `python3 -c "open('.claude/agents/a.md','w').write('x')"`,
    `node -e "require('fs').writeFileSync('.patternflow-ai-factory/loop/run.mjs','')"`,
  ];
  for (const cmd of denied) {
    const why = denyReason(cmd, FE, {});
    assert.ok(why && /read-only in a loop run/.test(why), `${cmd} -> ${why}`);
  }
});

test('Bash reads, task-file writes and ordinary commands stay allowed', () => {
  const allowed = [
    'echo x > /tmp/out',
    'cat .claude/agents/a.md > /tmp/a',
    "sed -i 's/a/b/' apps/tenant/src/a.ts",
    'cp a .patternflow-ai-factory/docs/20-tasks/active/T-SELLER-001.md',
    'echo r >> .patternflow-ai-factory/docs/20-tasks/TODO.md',
    'git checkout -b fix/T-SELLER-001',
    'git add .claude/agents/a.md',
    'grep -r foo .patternflow-ai-factory/loop',
    'ls .claude/skills',
    'git commit -m "chore: note about .claude/agents"',
    'patternflow lint-new .',
    'node -e "console.log(1)"',
    `python3 -c "print(open('.claude/agents/a.md').read())"`,
    'git merge --no-ff fix/T-SELLER-001',
  ];
  for (const cmd of allowed) assert.equal(denyReason(cmd, FE, {}), null, cmd);
});
