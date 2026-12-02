// Block packs: catalogs of the blocks a project starts from (UI components, layouts,
// styles and backend blocks). A pack is stack-neutral: it says what a block is, what it is made of,
// its options and, for backend blocks, the security and performance layers attached to
// it. PatternFlow ships no stack: each project defines its own, and its agents build the
// blocks in it.
//
// Packs are found in the kit (<kit>/packs/<id>/pack.json) and in the project
// (.patternflow-ai-factory/packs/<id>/pack.json). A project pack with the same id replaces the kit's.
// A block is referenced as "<pack id>/<block id>", for example "core/data-table".
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { KIT_DIRNAME, PACKAGE_DIR } from './project.mjs';

export const GROUPS = ['ui', 'layout', 'style', 'backend'];
export const LEVELS = ['primitive', 'composite'];
export const LAYER_KINDS = ['security', 'performance'];
export const OPTION_TYPES = ['boolean', 'enum', 'multi', 'text'];
// Top-level groups of the tokens file a UI or style block may read.
export const TOKEN_GROUPS = ['color', 'typography', 'border', 'line', 'spacing', 'shadow', 'icon'];
// Risk ids of the security baseline (template/docs/50-standards/SECURITY-BASELINE.md).
export const RISK_IDS = [
  'auth', 'tokens', 'email', 'tenant_isolation', 'destructive', 'uploads',
  'authorization', 'output_shaping', 'injection', 'secrets', 'abuse_controls',
];
const ID = /^[a-z][a-z0-9-]*$/;
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const text = (v) => typeof v === 'string' && v.trim() !== '';

function optionIssues(where, options) {
  if (options === undefined) return [];
  if (!isObj(options)) return [`${where}.options must be an object`];
  const out = [];
  for (const [name, o] of Object.entries(options)) {
    const at = `${where}.options.${name}`;
    if (!/^[a-z][a-z0-9-]*$/.test(name)) out.push(`${at}: name must be kebab-case`);
    if (!isObj(o) || !OPTION_TYPES.includes(o.type)) {
      out.push(`${at}: type must be one of ${OPTION_TYPES.join(', ')}`);
      continue;
    }
    if (o.description !== undefined && !text(o.description)) out.push(`${at}: description must be text`);
    if (o.type === 'enum' || o.type === 'multi') {
      if (!Array.isArray(o.values) || !o.values.length || !o.values.every(text) || new Set(o.values).size !== o.values.length)
        out.push(`${at}: values must be a non-empty list of distinct names`);
    }
    const values = Array.isArray(o.values) ? o.values : [];
    const d = o.default;
    const okDefault =
      o.type === 'boolean' ? typeof d === 'boolean'
        : o.type === 'enum' ? values.includes(d)
          : o.type === 'multi' ? Array.isArray(d) && d.every((x) => values.includes(x))
            : typeof d === 'string';
    if (!okDefault) out.push(`${at}: default does not fit type ${o.type}`);
  }
  return out;
}

/** Problems of one pack; an empty list means valid. */
export function packIssues(pack) {
  if (!isObj(pack)) return ['pack must be a JSON object'];
  const out = [];
  if (!ID.test(pack.id || '')) out.push('id must be kebab-case');
  for (const f of ['name', 'version', 'description']) if (!text(pack[f])) out.push(`${f} must be text`);
  // layers the pack defines
  const layers = isObj(pack.layers) ? pack.layers : {};
  if (pack.layers !== undefined && !isObj(pack.layers)) out.push('layers must be an object');
  for (const [id, l] of Object.entries(layers)) {
    const at = `layers.${id}`;
    if (!ID.test(id)) out.push(`${at}: id must be kebab-case`);
    if (!isObj(l)) {
      out.push(`${at}: must be an object`);
      continue;
    }
    if (!LAYER_KINDS.includes(l.kind)) out.push(`${at}: kind must be ${LAYER_KINDS.join(' or ')}`);
    if (!text(l.name) || !text(l.description)) out.push(`${at}: name and description are required`);
    if (l.kind === 'security') {
      if (!Array.isArray(l.baseline) || !l.baseline.length || !l.baseline.every((r) => RISK_IDS.includes(r)))
        out.push(`${at}: a security layer names the baseline risks it covers (${RISK_IDS.join(', ')})`);
    } else if (l.baseline !== undefined) out.push(`${at}: only a security layer has baseline risks`);
    out.push(...optionIssues(at, l.options));
  }
  // blocks
  if (!Array.isArray(pack.blocks) || !pack.blocks.length) {
    out.push('blocks must be a non-empty list');
    return out;
  }
  const ids = new Set();
  for (const [i, b] of pack.blocks.entries()) {
    const at = `blocks[${i}]${b?.id ? ` (${b.id})` : ''}`;
    if (!isObj(b)) {
      out.push(`${at}: must be an object`);
      continue;
    }
    if (!ID.test(b.id || '')) out.push(`${at}: id must be kebab-case`);
    else if (ids.has(b.id)) out.push(`${at}: duplicate id`);
    ids.add(b.id);
    if (!GROUPS.includes(b.group)) out.push(`${at}: group must be one of ${GROUPS.join(', ')}`);
    if (!LEVELS.includes(b.level)) out.push(`${at}: level must be primitive or composite`);
    if (!text(b.name) || !text(b.description)) out.push(`${at}: name and description are required`);
    out.push(...optionIssues(at, b.options));
    if (b.uses !== undefined && (!Array.isArray(b.uses) || !b.uses.every((u) => typeof u === 'string')))
      out.push(`${at}: uses must be a list of block ids`);
    if (b.level === 'composite' && !(Array.isArray(b.uses) && b.uses.length)) out.push(`${at}: a composite block lists the blocks it uses`);
    if (b.tokens !== undefined) {
      if (b.group === 'backend') out.push(`${at}: a backend block reads no design tokens`);
      else if (!Array.isArray(b.tokens) || !b.tokens.every((t) => TOKEN_GROUPS.includes(t)))
        out.push(`${at}: tokens must be token groups (${TOKEN_GROUPS.join(', ')})`);
    }
    if (b.group === 'style' && !(Array.isArray(b.tokens) && b.tokens.length)) out.push(`${at}: a style block names the token groups it edits`);
    if (b.layers !== undefined) {
      if (b.group !== 'backend') out.push(`${at}: only a backend block carries layers`);
      else if (!isObj(b.layers)) out.push(`${at}: layers must be an object`);
      else
        for (const [lid, cfg] of Object.entries(b.layers)) {
          if (!layers[lid]) out.push(`${at}: layer ${lid} is not defined in the pack`);
          else if (!isObj(cfg) || typeof cfg.default !== 'boolean') out.push(`${at}: layer ${lid} needs default true or false`);
          // Security comes with the block: a pack never ships a security layer switched off.
          else if (layers[lid].kind === 'security' && cfg.default !== true) out.push(`${at}: security layer ${lid} must be on by default`);
        }
    }
  }
  // uses: known blocks, no cycles
  const byId = new Map(pack.blocks.filter(isObj).map((b) => [b.id, b]));
  for (const b of byId.values())
    for (const u of Array.isArray(b.uses) ? b.uses : []) if (!byId.has(u)) out.push(`blocks (${b.id}): uses unknown block ${u}`);
  const state = new Map();
  const visit = (id, trail) => {
    if (state.get(id) === 'done') return;
    if (state.get(id) === 'open') {
      out.push(`blocks: uses form a cycle: ${[...trail, id].join(' -> ')}`);
      return;
    }
    state.set(id, 'open');
    for (const u of byId.get(id)?.uses || []) if (byId.has(u)) visit(u, [...trail, id]);
    state.set(id, 'done');
  };
  for (const id of byId.keys()) visit(id, []);
  return [...new Set(out)];
}

function packsIn(dir, source) {
  if (!existsSync(dir)) return [];
  const out = [];
  for (const name of readdirSync(dir).sort()) {
    const file = join(dir, name, 'pack.json');
    if (!existsSync(file)) continue;
    let pack = null;
    let error = null;
    try {
      pack = JSON.parse(readFileSync(file, 'utf8'));
    } catch (e) {
      error = `pack.json is not valid JSON: ${e.message}`;
    }
    out.push({ id: pack?.id || name, source, file, pack, issues: error ? [error] : packIssues(pack) });
  }
  return out;
}

/** Packs visible to a project: the kit's, then the project's (same id replaces). */
export function loadPacks(root) {
  const found = new Map();
  for (const p of packsIn(join(PACKAGE_DIR, 'packs'), 'kit')) found.set(p.id, p);
  if (root) for (const p of packsIn(join(root, KIT_DIRNAME, 'packs'), 'project')) found.set(p.id, p);
  return [...found.values()];
}

/** The block a "<pack>/<block>" reference names, or null. */
export function findBlock(packs, ref) {
  const m = /^([a-z][a-z0-9-]*)\/([a-z][a-z0-9-]*)$/.exec(String(ref || ''));
  if (!m) return null;
  const pack = packs.find((p) => p.id === m[1] && p.pack);
  const block = pack?.pack.blocks?.find((b) => b?.id === m[2]);
  return block ? { pack: pack.pack, block } : null;
}
