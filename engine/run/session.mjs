// One session process: spawn the provider's command, feed the prompt on stdin, collect
// the output, stop it at the time cap. No driver state: the driver does the accounting.
// pt-BR: O processo de uma sessão: iniciar o comando do provider, enviar o prompt pelo stdin,
// coletar a saída e parar no limite de tempo. Sem estado do driver: a contabilidade é
// do driver.
import { spawn } from 'node:child_process';
import { killTree } from './processes.mjs';

/**
 * @param {{ command: string, stdin: string, cwd: string, env: object, timeoutMin?: number,
 *   tick?: { ms: number, fn: () => void }, onChild?: (child: object|null) => void }} spec
 * @returns {Promise<{ code: number|null, out: string, err: string, timedOut: boolean }>}
 */
export function spawnSession({ command, stdin, cwd, env, timeoutMin, tick, onChild = () => {} }) {
  return new Promise((done) => {
    // Its own process group on POSIX, so the time cap (killTree) stops the shell and
    // everything it started, not only the shell.
    const child = spawn(command, { cwd, shell: true, env, windowsHide: true, detached: process.platform !== 'win32' });
    onChild(child);
    let out = '';
    let err = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    let timedOut = false;
    const timer = timeoutMin
      ? setTimeout(() => {
          timedOut = true;
          killTree(child.pid);
        }, timeoutMin * 60_000)
      : null;
    const ticker = tick ? setInterval(tick.fn, tick.ms) : null;
    child.stdin.on('error', () => {
      /* the CLI exited before reading the whole prompt: its exit code tells */
    });
    child.stdin.end(stdin);
    child.on('close', (code) => {
      if (timer) clearTimeout(timer);
      if (ticker) clearInterval(ticker);
      onChild(null);
      done({ code, out, err, timedOut });
    });
  });
}

/**
 * Cost of one call. A CLI reports the session's running total (restored on resume), so
 * only the delta counts. `totals` maps session ids to the last total seen and is updated.
 * A resumed session with no recorded total has an unknown baseline: its whole total
 * becomes the baseline and this call counts 0.
 */
export function costDelta({ costTotal, costKey, resume, totals }) {
  // Baseline: the total of the key itself, else that of the resumed id (the CLI may
  // return another session id on resume).
  const known = totals[costKey] ?? (resume ? totals[resume] : undefined);
  const baselineUnknown = known === undefined && !!resume && costTotal > 0;
  const prevTotal = baselineUnknown ? costTotal : (known ?? 0);
  const cost = Math.max(0, costTotal - prevTotal);
  for (const k of new Set([costKey, resume].filter(Boolean))) if (costTotal > (totals[k] ?? 0)) totals[k] = costTotal;
  return { cost, baselineUnknown };
}
