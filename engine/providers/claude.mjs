// Claude Code provider: `claude -p` with JSON output, session ids, resume, budget caps,
// effort levels and the hooks that keep a session inside its task (read scope, Bash
// policy, read-only kit, event stream, result contract).
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { USAGE_LIMIT, resolveModel, shellArg } from './shared.mjs';

const CAP_HIT = /error_max_budget_usd|error_max_turns/;
const DEFAULT_MODELS = { strong: 'opus', balanced: 'sonnet', fast: 'haiku' };
const posix = (p) => String(p).replace(/\\/g, '/');

// Claude CLI --effort takes low|medium|high|xhigh|max. The kit tier "ultracode" is
// --effort max plus a first prompt line `ultracode` (multi-agent orchestration keyword).
export function resolveEffort(effort) {
  if (effort === 'ultracode') return { cliEffort: 'max', promptPrefix: 'ultracode\n' };
  return { cliEffort: effort || null, promptPrefix: '' };
}

export function claudeProvider(p = {}) {
  const models = { ...DEFAULT_MODELS, ...(p.models || {}) };
  return {
    id: 'claude',
    name: 'Claude Code',
    bin: p.bin || 'claude',
    capabilities: { hooks: true, resume: true, sessionId: true, budget: true, effort: true, subagents: true, transcripts: true, cost: true },
    model: (name) => resolveModel(name, models),
    /** The command line of one session; the prompt goes through stdin. */
    invocation({ promptText, model, effort, resume, sessionId, settingsFile, budgetUsd, addDirs = [] }) {
      const { cliEffort, promptPrefix } = resolveEffort(effort);
      const parts = [this.bin, '-p', '--output-format', 'json', '--permission-mode', 'bypassPermissions', '--model', shellArg(this.model(model))];
      for (const d of addDirs) parts.push('--add-dir', shellArg(d));
      if (cliEffort) parts.push('--effort', cliEffort);
      if (resume) parts.push('--resume', shellArg(resume));
      else if (sessionId) parts.push('--session-id', shellArg(sessionId));
      if (settingsFile) parts.push('--settings', shellArg(settingsFile));
      if (budgetUsd) parts.push('--max-budget-usd', String(budgetUsd));
      return { command: parts.join(' '), stdin: promptPrefix + promptText };
    },
    /** Reads the CLI's JSON result. */
    parse({ stdout }) {
      let json = null;
      try {
        json = JSON.parse(stdout);
      } catch {
        /* not json */
      }
      return {
        json,
        result: json?.result ?? stdout,
        sessionId: json?.session_id ?? null,
        costTotal: json?.total_cost_usd ?? 0,
        tokensIn: json?.usage?.input_tokens ?? 0,
        tokensOut: json?.usage?.output_tokens ?? 0,
        isError: !!json?.is_error,
        subtype: json?.subtype || '',
      };
    },
    // A cap (budget or turns) is decided first and wins: the CLI's own cap texts ("Budget
    // limit reached", "Context limit reached") must never enter usage-limit recovery.
    classify({ parsed, code, stdout, stderr }) {
      const capHit = CAP_HIT.test(parsed.subtype);
      const isError = parsed.isError || code !== 0;
      const errText = `${parsed.isError ? (parsed.json?.result ?? '') : ''}\n${stderr}${parsed.json ? '' : stdout}`;
      return { capHit, isError, usageLimited: !capHit && isError && USAGE_LIMIT.test(errText) };
    },
    /**
     * Writes the per-session hook settings and returns the file. allowFile lists the
     * absolute paths a session may read; the hooks live in <engine>/hooks.
     */
    sessionSettings({ stateDir, hooksDir, taskId, allowAbs }) {
      const allowFile = posix(join(stateDir, `${taskId}.allow.json`));
      writeFileSync(allowFile, JSON.stringify(allowAbs, null, 2));
      const hook = (name) => posix(join(hooksDir, `${name}.mjs`));
      // emit-event runs on every tool call (no matcher); it never blocks. bash-guard denies
      // `npm run lint`, `eslint --fix`, `git push`, `--no-verify` and writes to the kit;
      // kit-guard denies Write/Edit on the kit.
      const settings = {
        hooks: {
          PreToolUse: [
            { matcher: 'Read|Glob|Grep', hooks: [{ type: 'command', command: `node "${hook('pack-guard')}" "${allowFile}"` }] },
            { matcher: 'Bash', hooks: [{ type: 'command', command: `node "${hook('bash-guard')}"` }] },
            { matcher: 'Write|Edit|NotebookEdit', hooks: [{ type: 'command', command: `node "${hook('kit-guard')}"` }] },
            { hooks: [{ type: 'command', command: `node "${hook('emit-event')}"` }] },
          ],
          PostToolUse: [{ hooks: [{ type: 'command', command: `node "${hook('emit-event')}"` }] }],
          Stop: [{ hooks: [{ type: 'command', command: `node "${hook('stop-guard')}"` }] }],
        },
      };
      const settingsFile = posix(join(stateDir, `${taskId}.settings.json`));
      writeFileSync(settingsFile, JSON.stringify(settings, null, 2));
      return settingsFile;
    },
  };
}
