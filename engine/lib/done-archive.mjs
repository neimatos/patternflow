// DONE rotation: DONE.md keeps the newest entries; older ones move to
// docs/20-tasks/archive/DONE-<label>.md, so no agent ever has a large DONE.md to read.
// The driver rotates on the base branch before planning, when DONE.md is over its line
// limit or right after a milestone is approved. Entries are moved verbatim and stay
// findable by task id or module (findEntries, `patternflow history`). No dependencies:
// the driver, the CLI and the tests import it.
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const DONE_DEFAULTS = { maxLines: 400, keep: 20, archiveAtMilestone: true };

// The two entry headings: `### [T-ID] Title` and `### T-ID - Title`.
const HEADING = /^### (?:\[([^\]\s]+)\]|(\S+)(?=[ \t]))/;
const SEPARATOR = /^---\s*$/;

/**
 * Splits DONE text into its head (title and rules) and its entries, in file order.
 * An entry starts at its `### ` heading, with the `---` line and blank lines just above it.
 *
 * @param {string} text
 * @returns {{ head: string[], entries: { id: string, lines: string[] }[] }}
 */
export function parseDone(text) {
  const lines = String(text ?? '').replace(/\r\n?/g, '\n').replace(/\n+$/, '').split('\n');
  const starts = [];
  for (let i = 0; i < lines.length; i++) {
    const m = HEADING.exec(lines[i]);
    if (!m) continue;
    // take in the `---` and blank lines right above the heading, never the previous heading
    const floor = starts.length ? starts[starts.length - 1].i + 1 : 0;
    let s = i;
    while (s > floor && (lines[s - 1].trim() === '' || SEPARATOR.test(lines[s - 1]))) s--;
    starts.push({ s, i, id: m[1] || m[2] });
  }
  if (!starts.length) return { head: lines, entries: [] };
  const head = lines.slice(0, starts[0].s);
  const entries = starts.map((st, k) => ({
    id: st.id,
    lines: lines.slice(st.s, k + 1 < starts.length ? starts[k + 1].s : lines.length),
  }));
  return { head, entries };
}

const join_ = (parts) => parts.join('\n').replace(/\n+$/, '') + '\n';

/**
 * What a rotation does, without touching the disk: null when nothing moves.
 * `force` (a milestone approval) moves everything but the newest `keep` entries
 * whatever the size; otherwise only a DONE.md over `maxLines` rotates.
 *
 * @param {string} text - DONE.md
 * @param {{ maxLines?: number, keep?: number, force?: boolean }} [opts]
 * @returns {{ moved: { id: string, lines: string[] }[], doneText: string } | null}
 */
export function rotationPlan(text, { maxLines = DONE_DEFAULTS.maxLines, keep = DONE_DEFAULTS.keep, force = false } = {}) {
  const lineCount = String(text ?? '').replace(/\n+$/, '').split('\n').length;
  if (!force && lineCount <= maxLines) return null;
  const { head, entries } = parseDone(text);
  const k = Math.max(0, Math.floor(keep));
  if (entries.length <= k) return null;
  const moved = entries.slice(0, entries.length - k);
  const kept = entries.slice(entries.length - k);
  const doneText = join_([...trimEnd(head), ...(kept.length ? kept.flatMap((e) => e.lines) : [''])]);
  return { moved, doneText };
}

const trimEnd = (lines) => {
  const out = [...lines];
  while (out.length && out[out.length - 1].trim() === '') out.pop();
  return out;
};

/** Archive file text: the existing one with the entries appended, or a new one. */
export function archiveText(existing, moved, { label, date }) {
  const body = moved.flatMap((e) => e.lines);
  if (existing) return join_([...trimEnd(String(existing).replace(/\r\n?/g, '\n').split('\n')), ...body]);
  return join_([
    `# DONE archive - ${label}`,
    '',
    `Entries moved from DONE.md on ${date}, oldest first. Look a task up with`,
    '`patternflow history <task-id>` or by its `### [<task-id>]` heading; never read this file whole.',
    ...body,
  ]);
}

/** Archive file name for a label: letters, digits, dot, dash and underscore only. */
export const archiveName = (label) => `DONE-${String(label).replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '') || 'archive'}.md`;

/**
 * Rotates DONE.md in `tasksDir` on disk. Returns what moved, or null when nothing did.
 *
 * @param {{ tasksDir: string, label: string, date?: string, maxLines?: number, keep?: number, force?: boolean }} opts
 * @returns {{ moved: string[], doneFile: string, archiveFile: string, archiveIsNew: boolean } | null}
 */
export function rotateDone({ tasksDir, label, date = new Date().toISOString().slice(0, 10), ...limits }) {
  const doneFile = join(tasksDir, 'DONE.md');
  if (!existsSync(doneFile)) return null;
  const plan = rotationPlan(readFileSync(doneFile, 'utf8'), limits);
  if (!plan) return null;
  const dir = join(tasksDir, 'archive');
  mkdirSync(dir, { recursive: true });
  const archiveFile = join(dir, archiveName(label));
  const archiveIsNew = !existsSync(archiveFile);
  writeFileSync(archiveFile, archiveText(archiveIsNew ? null : readFileSync(archiveFile, 'utf8'), plan.moved, { label, date }));
  writeFileSync(doneFile, plan.doneText);
  return { moved: plan.moved.map((e) => e.id), doneFile, archiveFile, archiveIsNew };
}

/** The archive files (by name), then DONE.md, which holds the newest: every file with entries. */
export function doneFiles(tasksDir) {
  const dir = join(tasksDir, 'archive');
  const files = existsSync(dir)
    ? readdirSync(dir).filter((n) => /^DONE-.*\.md$/.test(n)).sort().map((f) => join(dir, f))
    : [];
  return [...files, join(tasksDir, 'DONE.md')].filter(existsSync);
}

/**
 * Entries of a task id, or of a module (`module: <name>` in the entry), across DONE.md
 * and the archive.
 *
 * @param {string} tasksDir
 * @param {{ id?: string, module?: string }} query
 * @returns {{ file: string, id: string, text: string }[]}
 */
export function findEntries(tasksDir, { id, module } = {}) {
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const byModule = module && new RegExp(`\\bmodule:\\s*${esc(module)}(?=\\s|\\||$)`, 'im');
  const out = [];
  for (const file of doneFiles(tasksDir))
    for (const e of parseDone(readFileSync(file, 'utf8')).entries) {
      const text = trimEnd(e.lines.filter((l) => !SEPARATOR.test(l))).join('\n').trim();
      if ((id && e.id === id) || (byModule && byModule.test(text))) out.push({ file, id: e.id, text });
    }
  return out;
}
