// One plain model call through the project's provider, for work that needs text back and
// no tools (translation). It runs in an empty temporary folder with the `fast` tier, a
// time cap and a small budget, so it cannot touch the project.
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadProvider } from '../providers/index.mjs';
import { spawnSession } from '../run/session.mjs';
import { killTree } from '../run/processes.mjs';

/**
 * @param {object} cfg - loop.config.json
 * @param {string} prompt
 * @param {{ model?: string, timeoutMin?: number, budgetUsd?: number }} [o]
 * @returns {Promise<{ text: string, cost: number, ok: boolean, error: string|null }>}
 */
export async function modelCall(cfg, prompt, { model = 'fast', timeoutMin = 10, budgetUsd = 0.5 } = {}) {
  const provider = loadProvider(cfg);
  const cwd = mkdtempSync(join(tmpdir(), 'patternflow-call-'));
  try {
    const inv = provider.invocation({ promptText: prompt, model, effort: 'low', sessionId: randomUUID(), budgetUsd });
    const env = { ...process.env };
    delete env.CLAUDECODE;
    delete env.TYPESAFE_API_KEY;
    // The call runs in its own process group: stop it with this process on Ctrl+C.
    let child = null;
    const stop = () => {
      if (child) killTree(child.pid);
      process.exit(130);
    };
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
    const { code, out, err, timedOut } = await spawnSession({ command: inv.command, stdin: inv.stdin, cwd, env, timeoutMin, onChild: (c) => (child = c) }).finally(() => {
      process.off('SIGINT', stop);
      process.off('SIGTERM', stop);
    });
    const parsed = provider.parse({ stdout: out, stderr: err, code });
    const failed = code !== 0 || parsed.isError || timedOut;
    return { text: parsed.result, cost: parsed.costTotal, ok: !failed, error: failed ? (timedOut ? 'timed out' : String(err || parsed.result).slice(-300)) : null };
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}
