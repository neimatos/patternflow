// Registry of the projects the dashboard serves: ~/.patternflow/projects.json.
// A project is a repository root that holds .patternflow-ai-factory. The file is a plain list, so it
// can be edited by hand; an entry whose folder is gone is kept and reported as missing.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { KIT_DIRNAME } from '../engine/lib/project.mjs';

export const homeDir = () => resolve(process.env.PATTERNFLOW_HOME || join(homedir(), '.patternflow'));
const file = () => join(homeDir(), 'projects.json');
const posix = (p) => String(p).replace(/\\/g, '/');
export const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'project';

/** @returns {{ id: string, root: string }[]} */
export function listProjects() {
  try {
    const rows = JSON.parse(readFileSync(file(), 'utf8'));
    return Array.isArray(rows) ? rows.filter((r) => r && typeof r.id === 'string' && typeof r.root === 'string') : [];
  } catch {
    return [];
  }
}

function save(rows) {
  mkdirSync(homeDir(), { recursive: true });
  const tmp = `${file()}.tmp`;
  writeFileSync(tmp, JSON.stringify(rows, null, 2) + '\n');
  renameSync(tmp, file());
}

/** Adds a repository root. Returns the existing entry when the root is already listed. */
export function addProject(root) {
  const abs = resolve(root);
  if (!existsSync(join(abs, KIT_DIRNAME))) throw new Error(`${posix(abs)} has no ${KIT_DIRNAME} folder; run \`patternflow init\` there first`);
  const rows = listProjects();
  const have = rows.find((r) => resolve(r.root) === abs);
  if (have) return have;
  const base = slug(basename(abs));
  let id = base;
  for (let n = 2; rows.some((r) => r.id === id); n++) id = `${base}-${n}`;
  const entry = { id, root: posix(abs) };
  save([...rows, entry]);
  return entry;
}

export function removeProject(id) {
  const rows = listProjects();
  if (!rows.some((r) => r.id === id)) return false;
  save(rows.filter((r) => r.id !== id));
  return true;
}
