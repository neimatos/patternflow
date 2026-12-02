// Tamper evidence for run records. At the end of a run the driver writes
// <run>.seal.json beside its journal: the SHA-256 of the run's journal and event ledger,
// and of the previous run's seal. Changing, removing or reordering a sealed record later
// breaks its own seal and every seal after it, which `patternflow verify-records` reports.
// It shows a change; it does not prevent one (git history and the records branch keep the
// copies to compare with).
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');
const posix = (p) => String(p).replace(/\\/g, '/');
const SEAL = /\.seal\.json$/;

/** Seals of a journal folder, oldest first (by their own sequence number). */
function readSeals(journalDir) {
  if (!existsSync(journalDir)) return [];
  const out = [];
  for (const f of readdirSync(journalDir).filter((x) => SEAL.test(x))) {
    const abs = join(journalDir, f);
    try {
      out.push({ file: f, abs, seal: JSON.parse(readFileSync(abs, 'utf8')) });
    } catch {
      out.push({ file: f, abs, seal: null });
    }
  }
  return out.sort((a, b) => (a.seal?.seq ?? 0) - (b.seal?.seq ?? 0) || a.file.localeCompare(b.file));
}

/**
 * Writes the seal of one run.
 * @param {{ root: string, journalDir: string, runId: string, files: string[] }} o
 *   files: absolute paths of the run's records (missing ones are skipped)
 * @returns {string | null} the seal's path, or null when the run left no record
 */
export function sealRun({ root, journalDir, runId, files }) {
  const present = files.filter((f) => existsSync(f));
  if (!present.length) return null;
  const last = readSeals(journalDir).filter((s) => s.seal).pop() || null;
  const seal = {
    run: runId,
    seq: (last?.seal.seq ?? 0) + 1,
    sealedAt: new Date().toISOString(),
    files: Object.fromEntries(present.map((f) => [posix(relative(root, f)), sha256(readFileSync(f))])),
    prev: last ? { run: last.seal.run, sha256: sha256(readFileSync(last.abs)) } : null,
  };
  const path = join(journalDir, `${runId}.seal.json`);
  writeFileSync(path, JSON.stringify(seal, null, 2) + '\n');
  return path;
}

/**
 * Checks every seal of a project: each sealed file still has its hash, and each seal names
 * the one before it as it is now.
 * @param {{ root: string, journalDir: string }} o
 * @returns {{ seals: number, files: number, problems: string[] }}
 */
export function verifySeals({ root, journalDir }) {
  const seals = readSeals(journalDir);
  const problems = [];
  let files = 0;
  let prev = null;
  for (const s of seals) {
    if (!s.seal) {
      problems.push(`${s.file}: not a valid seal`);
      prev = s;
      continue;
    }
    for (const [rel, hash] of Object.entries(s.seal.files || {})) {
      files++;
      const abs = resolve(root, rel);
      if (!existsSync(abs)) problems.push(`${rel}: sealed by ${s.seal.run}, now missing`);
      else if (sha256(readFileSync(abs)) !== hash) problems.push(`${rel}: changed after ${s.seal.run} was sealed`);
    }
    const want = prev ? { run: prev.seal?.run ?? null, sha256: sha256(readFileSync(prev.abs)) } : null;
    if (JSON.stringify(s.seal.prev ?? null) !== JSON.stringify(want))
      problems.push(`${s.file}: the chain is broken before it (a seal was changed, removed or added)`);
    prev = s;
  }
  return { seals: seals.length, files, problems };
}
