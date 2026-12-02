// Design tokens of a project: .patternflow-ai-factory/design/tokens.json. One file holds every style
// choice the UI blocks read (colours per theme, typography, borders, lines, spacing,
// shadows, icons). The format follows the Design Tokens Community Group draft: a token is
// an object with `$value` and `$type`; groups nest; keys starting with `$` are metadata.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { KIT_DIRNAME } from './project.mjs';
import { ICON_LIBRARIES } from './icons.mjs';

export const TOKENS_FILE = join('design', 'tokens.json');
export const THEMES = ['light', 'dark'];
// Colour roles every theme defines, so a block can rely on them.
export const COLOR_ROLES = [
  'background', 'surface', 'text', 'text-muted', 'border', 'separator',
  'primary', 'primary-contrast', 'success', 'warning', 'danger', 'info',
];
const STROKE_STYLES = ['solid', 'dashed', 'dotted', 'double', 'groove', 'ridge', 'inset', 'outset'];

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const HEX = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
const DIM = /^-?\d+(\.\d+)?(px|rem|em)$|^0$/;

function tokenIssue(path, t, inheritedType) {
  const type = t.$type || inheritedType;
  const v = t.$value;
  if (!type) return `${path}: token has no $type`;
  switch (type) {
    case 'color':
      return typeof v === 'string' && HEX.test(v) ? null : `${path}: colour must be a hex value, got ${JSON.stringify(v)}`;
    case 'dimension':
      return typeof v === 'string' && DIM.test(v) ? null : `${path}: dimension must look like 4px, 0.25rem or 0, got ${JSON.stringify(v)}`;
    case 'fontWeight':
      return Number.isInteger(v) && v >= 100 && v <= 900 ? null : `${path}: font weight must be an integer 100..900`;
    case 'number':
      return typeof v === 'number' && Number.isFinite(v) ? null : `${path}: must be a number`;
    case 'fontFamily':
      return (typeof v === 'string' && v.trim()) || (Array.isArray(v) && v.length && v.every((x) => typeof x === 'string' && x.trim()))
        ? null
        : `${path}: font family must be a name or a list of names`;
    case 'strokeStyle':
      return STROKE_STYLES.includes(v) ? null : `${path}: stroke style must be one of ${STROKE_STYLES.join(', ')}`;
    case 'shadow': {
      const list = Array.isArray(v) ? v : [v];
      for (const s of list) {
        if (!isObj(s) || !HEX.test(s.color || '') || !['offsetX', 'offsetY', 'blur', 'spread'].every((k) => DIM.test(String(s[k] ?? ''))))
          return `${path}: shadow needs color (hex) and offsetX, offsetY, blur, spread (dimensions)`;
      }
      return null;
    }
    case 'string':
      return typeof v === 'string' && v.trim() ? null : `${path}: must be a non-empty string`;
    default:
      return `${path}: unknown $type "${type}"`;
  }
}

/** Every token of a tree as [path, token, type]. */
export function walkTokens(tree, path = '', inheritedType = null, out = []) {
  if (!isObj(tree)) return out;
  const type = tree.$type || inheritedType;
  for (const [k, v] of Object.entries(tree)) {
    if (k.startsWith('$') || !isObj(v)) continue;
    const p = path ? `${path}.${k}` : k;
    if ('$value' in v) out.push([p, v, v.$type || type]);
    else walkTokens(v, p, type, out);
  }
  return out;
}

/** Problems of a tokens tree; an empty list means valid. */
export function tokensIssues(tree) {
  if (!isObj(tree)) return ['tokens must be a JSON object'];
  const issues = [];
  for (const [p, t, type] of walkTokens(tree)) {
    const why = tokenIssue(p, t, type);
    if (why) issues.push(why);
  }
  // colours: both themes, the same roles in each
  for (const theme of THEMES) {
    const set = tree.color?.[theme];
    if (!isObj(set)) {
      issues.push(`color.${theme}: missing theme`);
      continue;
    }
    for (const role of COLOR_ROLES) if (!isObj(set[role]) || !('$value' in set[role])) issues.push(`color.${theme}.${role}: missing colour role`);
  }
  const lightRoles = Object.keys(tree.color?.light || {}).filter((k) => !k.startsWith('$')).sort().join();
  const darkRoles = Object.keys(tree.color?.dark || {}).filter((k) => !k.startsWith('$')).sort().join();
  if (lightRoles && darkRoles && lightRoles !== darkRoles) issues.push('color: the light and dark themes must define the same roles');
  // icons: a known open-source library and one of its styles
  const lib = tree.icon?.library?.$value;
  const style = tree.icon?.style?.$value;
  if (!ICON_LIBRARIES[lib]) issues.push(`icon.library: "${lib}" is not one of ${Object.keys(ICON_LIBRARIES).join(', ')}`);
  else if (!ICON_LIBRARIES[lib].styles.includes(style))
    issues.push(`icon.style: "${style}" is not a style of ${lib} (${ICON_LIBRARIES[lib].styles.join(', ')})`);
  return issues;
}

/** The project's tokens file: { path, data } or null when it does not exist. Throws on bad JSON. */
export function readTokens(root) {
  const path = join(root, KIT_DIRNAME, TOKENS_FILE);
  if (!existsSync(path)) return null;
  return { path, data: JSON.parse(readFileSync(path, 'utf8')) };
}
