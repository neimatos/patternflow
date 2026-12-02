// Process hygiene of the driver: kill a session's process tree, and the dev servers or
// watchers a session left behind (UNATTENDED-L3.md section 3).
// pt-BR: Higiene de processos do driver: encerrar a árvore de processos de uma sessão, e os
// dev servers ou watchers que uma sessão deixou para trás (UNATTENDED-L3.md, seção 3).
import { execSync } from 'node:child_process';

// Kills a session's whole process tree; child.kill() alone only reaches the shell wrapper.
export function killTree(pid) {
  if (!pid) return;
  try {
    if (process.platform === 'win32')
      execSync(`taskkill /PID ${pid} /T /F`, {
        stdio: 'ignore',
        windowsHide: true,
      });
    else process.kill(-pid, 'SIGKILL');
  } catch {
    /* already gone */
  }
}

// Process hygiene (UNATTENDED-L3.md section 3): a session must not leave dev/preview
// servers or watchers behind. After every session, kills node processes created after
// the session started whose command line looks like a server, and journals each one.
export const ORPHAN =
  /vite|npm(-cli\.js)?\s+run|start:dev|preview|nest start|--watch/i;
export function sweepOrphans(startedAt, onKill) {
  if (process.platform !== 'win32') return;
  let rows = [];
  try {
    const ps =
      "Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | ForEach-Object { if ($_.CreationDate) { '{0}|{1}|{2}' -f $_.ProcessId, [int64]([DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds(), $_.CommandLine } }";
    const enc = Buffer.from(ps, 'utf16le').toString('base64');
    rows = execSync(
      `powershell -NoProfile -NonInteractive -EncodedCommand ${enc}`,
      {
        encoding: 'utf8',
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'ignore'],
      }
    )
      .split(/\r?\n/)
      .filter(Boolean);
  } catch {
    return;
  }
  for (const row of rows) {
    const [pid, created, ...rest] = row.split('|');
    const cmd = rest.join('|');
    if (!/^\d+$/.test(pid) || !/^\d+$/.test(created)) continue;
    if (
      Number(pid) === process.pid ||
      Number(created) < startedAt ||
      !ORPHAN.test(cmd)
    )
      continue;
    killTree(pid);
    onKill(pid, cmd.trim().slice(0, 140));
  }
}
