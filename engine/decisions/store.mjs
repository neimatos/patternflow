// @ts-check
// Calibration store of the decision modules (.patternflow-ai-factory/loop/decisions/calibration):
// one versioned JSON per module (weights, thresholds, risks, owner questions) and one
// file per labelled case in calibration/<module>/cases/<TASK>.json. An invalid store
// never becomes a default: the module is unavailable until the owner fixes the file.
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { dataDir } from '../lib/project.mjs';

export const CALIBRATION_DIR = join(dataDir(), 'decisions', 'calibration');
export const QUESTION_ID = /^[a-z][a-z0-9_]{2,40}$/;
export const MAX_EFFECT_WEIGHT = 0.5;

const clone = (o) => JSON.parse(JSON.stringify(o));
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const frac = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1;

// Atomic write: temp file and rename, so a kill midway does not leave half a JSON.
function writeJson(path, data) {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n');
  renameSync(tmp, path);
}

export const storePath = (module, dir = CALIBRATION_DIR) => join(dir, `${module}.json`);
export const casesDir = (module, dir = CALIBRATION_DIR) => join(dir, module, 'cases');
export const casePath = (module, task, dir = CALIBRATION_DIR) =>
  join(casesDir(module, dir), `${String(task).replace(/[^A-Za-z0-9._-]/g, '_')}.json`);

/**
 * Validates an owner question. Returns the list of problems (empty = valid).
 * @param {any} q
 * @param {{ reserved: (id: string) => boolean }} opts
 */
export function questionIssues(q, { reserved }) {
  const issues = [];
  if (!isObj(q)) return ['parameter is not an object'];
  const id = q.id;
  if (typeof id !== 'string' || !QUESTION_ID.test(id)) issues.push(`id ${JSON.stringify(id)} must match ${QUESTION_ID}`);
  else if (reserved(id)) issues.push(`id ${id} collides with a base question id`);
  if (!['noul', 'score', 'choice'].includes(q.type)) issues.push(`${id}: type must be noul | score | choice`);
  if (!(typeof q.instructions === 'string' ? q.instructions.trim() : isObj(q.instructions) || Array.isArray(q.instructions)))
    issues.push(`${id}: instructions required`);
  const effectIssues = (e, where) => {
    if (!isObj(e)) return [`${where}: effect must be an object`];
    const out = [];
    if (!['pattern', 'novel'].includes(e.toward)) out.push(`${where}: effect.toward must be pattern | novel`);
    if (!(typeof e.weight === 'number' && e.weight >= 0 && e.weight <= MAX_EFFECT_WEIGHT))
      out.push(`${where}: effect.weight must be a number in [0, ${MAX_EFFECT_WEIGHT}]`);
    if (e.veto != null) {
      if (!frac(e.veto)) out.push(`${where}: effect.veto must be null or in [0, 1]`);
      else if (e.toward !== 'novel') out.push(`${where}: effect.veto is allowed only toward novel`);
    }
    return out;
  };
  if (q.type === 'noul') {
    if (q.criteria != null && !isObj(q.criteria)) issues.push(`${id}: noul criteria must be { true, false }`);
    issues.push(...effectIssues(q.effect, id));
  } else if (q.type === 'score') {
    if (!Array.isArray(q.criteria) || q.criteria.length < 2 || q.criteria.length > 10)
      issues.push(`${id}: score criteria must be a list of 2..10 levels`);
    issues.push(...effectIssues(q.effect, id));
  } else if (q.type === 'choice') {
    const opts = isObj(q.criteria) ? Object.keys(q.criteria) : [];
    if (!opts.length || opts.length > 255) issues.push(`${id}: choice criteria must map 1..255 labels to descriptions`);
    if (!isObj(q.effect) || !isObj(q.effect.options) || !Object.keys(q.effect.options).length)
      issues.push(`${id}: choice effect must be { options: { <label>: { toward, weight, veto } } }`);
    else
      for (const [opt, e] of Object.entries(q.effect.options)) {
        if (!opts.includes(opt)) issues.push(`${id}: effect option ${opt} is not a criteria label`);
        issues.push(...effectIssues(e, `${id}.${opt}`));
      }
  }
  return issues;
}

/**
 * Validates partial weights/thresholds/risks against the known keys of the default store.
 * @param {string} field
 * @param {any} value
 * @param {any} defaults
 */
export function partialIssues(field, value, defaults) {
  if (value == null) return [];
  if (!isObj(value)) return [`${field} must be an object`];
  const issues = [];
  for (const [k, v] of Object.entries(value)) {
    if (!(k in defaults[field])) issues.push(`${field}.${k} is not a known key`);
    else if (field === 'risks') {
      if (!isObj(v) || !frac(v.weight)) issues.push(`risks.${k} must be { weight: 0..1 }`);
    } else if (!frac(v)) issues.push(`${field}.${k} must be a number in [0, 1]`);
  }
  return issues;
}

/**
 * Validates the whole store against the module's DEFAULT_STORE format.
 * @param {any} s
 * @param {any} defaults
 * @param {(id: string) => boolean} reserved
 */
export function storeIssues(s, defaults, reserved) {
  if (!isObj(s)) return ['store is not an object'];
  const issues = [];
  if (s.module !== defaults.module) issues.push(`module must be ${defaults.module}`);
  if (s.schema !== defaults.schema) issues.push(`schema must be ${defaults.schema}`);
  if (!Number.isInteger(s.version) || s.version < 1) issues.push('version must be an integer >= 1');
  for (const f of ['weights', 'thresholds', 'risks']) {
    if (!isObj(s[f])) issues.push(`${f} must be an object`);
    else issues.push(...partialIssues(f, s[f], defaults));
  }
  if (isObj(s.thresholds))
    for (const k of Object.keys(defaults.thresholds))
      if (!(k in s.thresholds)) issues.push(`thresholds.${k} is missing`);
  if (!Array.isArray(s.questions)) issues.push('questions must be a list');
  else {
    const seen = new Set();
    for (const q of s.questions) {
      issues.push(...questionIssues(q, { reserved }));
      if (seen.has(q?.id)) issues.push(`question ${q?.id} is duplicated`);
      seen.add(q?.id);
    }
  }
  return issues;
}

/**
 * Loads the store; missing -> created from the default. Invalid -> { ok: false }.
 * @param {string} module
 * @param {any} defaults
 * @param {(id: string) => boolean} reserved
 * @param {string} [dir]
 */
export function loadStore(module, defaults, reserved, dir = CALIBRATION_DIR) {
  const p = storePath(module, dir);
  if (!existsSync(p)) {
    const fresh = clone(defaults);
    try {
      writeJson(p, fresh);
    } catch {
      /* no write: continue with the default in memory */
    }
    return { ok: true, store: fresh, path: p, created: true };
  }
  let s;
  try {
    s = JSON.parse(readFileSync(p, 'utf8'));
  } catch (e) {
    return { ok: false, reason: 'invalid-store', issues: [`parse: ${e.message}`], path: p };
  }
  const issues = storeIssues(s, defaults, reserved);
  if (issues.length) return { ok: false, reason: 'invalid-store', issues, path: p };
  return { ok: true, store: s, path: p, created: false };
}

export function saveStore(module, store, dir = CALIBRATION_DIR) {
  writeJson(storePath(module, dir), store);
}

export function readCase(module, task, dir = CALIBRATION_DIR) {
  const p = casePath(module, task, dir);
  if (!existsSync(p)) return null;
  try {
    return JSON.parse(readFileSync(p, 'utf8'));
  } catch {
    return null;
  }
}

export function writeCase(module, task, data, dir = CALIBRATION_DIR) {
  const p = casePath(module, task, dir);
  writeJson(p, data);
  return p;
}

/** All readable cases of the module, in no guaranteed order. */
export function listCases(module, dir = CALIBRATION_DIR) {
  const d = casesDir(module, dir);
  if (!existsSync(d)) return [];
  const out = [];
  for (const f of readdirSync(d)) {
    if (!f.endsWith('.json')) continue;
    try {
      out.push(JSON.parse(readFileSync(join(d, f), 'utf8')));
    } catch {
      /* unreadable case stays out of the replay */
    }
  }
  return out;
}
