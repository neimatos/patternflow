// Single-execution lock of the L3 driver (the driver): two drivers on the
// same checkout and the same dev database fight over branches, files and test data.
// The state/run.lock file holds the pid of the live driver; a lock from a dead process is
// taken over.
import { existsSync, readFileSync, writeFileSync, unlinkSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
};

/**
 * @param {string} file - lock path
 * @param {{ pid?: number, isAlive?: (pid: number) => boolean }} [opts]
 * @returns {{ ok: true } | { ok: false, pid: number }}
 */
export function acquireRunLock(file, opts = {}) {
  const pid = opts.pid ?? process.pid;
  const isAlive = opts.isAlive ?? alive;
  if (existsSync(file)) {
    const other = Number.parseInt(readFileSync(file, 'utf8'), 10);
    if (Number.isInteger(other) && other !== pid && isAlive(other)) return { ok: false, pid: other };
  }
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, String(pid));
  return { ok: true };
}

/** @param {string} file @param {number} [pid] */
export function releaseRunLock(file, pid = process.pid) {
  try {
    if (Number.parseInt(readFileSync(file, 'utf8'), 10) === pid) unlinkSync(file);
  } catch {
    /* no lock */
  }
}
