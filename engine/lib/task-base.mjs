// Base of each TODO task. A task bound to a develop-<name> only runs with
// --target-base-branch develop-<name> (the driver); a run without the flag, or with
// another one, ignores it. The rest (base branch, or entry without a `branch:` field) run as
// always. No dependencies: the driver and the tests import it.

import { baseBranch } from './project.mjs';

const SUFFIX_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const isBaseName = (name) => {
  const base = baseBranch();
  return name === base || (name.startsWith(`${base}-`) && SUFFIX_RE.test(name.slice(base.length + 1)));
};

/**
 * Base declared in the entry: the first `develop` or `develop-<name>` between backticks of the
 * `branch:` field. "`develop-seller` (never `develop`)" gives develop-seller; "own fix branch
 * from `develop`, merged into `develop` and then into `develop-seller`" gives develop.
 *
 * @param {string} entryText - task section in the TODO (and/or the active file)
 * @returns {string|null}
 */
export function declaredBase(entryText) {
  for (const line of String(entryText ?? '').split(/\r?\n/)) {
    const m = /\bbranch:\s*([^\n]*)/i.exec(line);
    if (!m) continue;
    // The field ends at the next " | " separator of the metadata line.
    const field = m[1].split(/\s\|\s/)[0];
    for (const tok of field.matchAll(/`([^`]+)`/g)) {
      const name = tok[1].trim();
      if (isBaseName(name)) return name;
    }
  }
  return null;
}

/**
 * The develop-<name> the task is bound to, or null (base branch or no field).
 *
 * @param {string} entryText
 * @returns {string|null}
 */
export function boundBranch(entryText) {
  const base = declaredBase(entryText);
  return base && base !== baseBranch() ? base : null;
}

/**
 * Can the task run in a run with this target base (null/empty = no flag)?
 *
 * @param {string} entryText
 * @param {string|null|undefined} targetBase
 * @returns {boolean}
 */
export function runsOnBase(entryText, targetBase) {
  const bound = boundBranch(entryText);
  return !bound || bound === (targetBase || baseBranch());
}

/**
 * TODO tasks this run ignores: those bound to a develop-<name> that is not the target base.
 *
 * @param {string} todoText - the whole TODO.md
 * @param {string|null|undefined} targetBase
 * @returns {{ id: string, bound: string }[]}
 */
export function ineligibleTasks(todoText, targetBase) {
  const out = [];
  const sections = String(todoText ?? '').split(/^(?=#{2,6}\s+\[)/m);
  for (const section of sections) {
    const id = /^#{2,6}\s+\[([^\]\s]+)\]/.exec(section)?.[1];
    if (!id) continue;
    const bound = boundBranch(section);
    if (bound && bound !== (targetBase || baseBranch())) out.push({ id, bound });
  }
  return out;
}
