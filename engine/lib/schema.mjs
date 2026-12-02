// JSON Schema validation for the kit's own formats (schemas/*.schema.json). Supports the
// subset those schemas use: type, enum, const, required, properties,
// additionalProperties, items, minItems, minimum, maximum, minLength, pattern, anyOf,
// oneOf, $ref to #/$defs. No dependencies. Editors and other tools can read the same
// schema files with a full validator.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PACKAGE_DIR, SCHEMA_VERSION, versionIssue } from './project.mjs';

export { SCHEMA_VERSION, versionIssue };

export const SCHEMA_DIR = join(PACKAGE_DIR, 'schemas');

const typeOf = (v) => (v === null ? 'null' : Array.isArray(v) ? 'array' : Number.isInteger(v) ? 'integer' : typeof v);
const fits = (v, t) => t === typeOf(v) || (t === 'number' && typeof v === 'number');

/** Loads schemas/<name>.schema.json. */
export function loadSchema(name) {
  return JSON.parse(readFileSync(join(SCHEMA_DIR, `${name}.schema.json`), 'utf8'));
}

/**
 * Problems of a value against a schema; an empty list means valid.
 * @returns {string[]} "path: message" lines
 */
export function validate(value, schema, root = schema, at = '$') {
  const out = [];
  if (schema === true || schema === undefined) return out;
  if (schema === false) return [`${at}: not allowed`];
  if (schema.$ref) {
    const name = /^#\/\$defs\/(.+)$/.exec(schema.$ref)?.[1];
    if (!name || !root.$defs?.[name]) return [`${at}: unknown $ref ${schema.$ref}`];
    return validate(value, root.$defs[name], root, at);
  }
  if (schema.type) {
    const types = [].concat(schema.type);
    if (!types.some((t) => fits(value, t))) return [`${at}: must be ${types.join(' or ')}`];
  }
  if (schema.const !== undefined && value !== schema.const) out.push(`${at}: must be ${JSON.stringify(schema.const)}`);
  if (schema.enum && !schema.enum.some((e) => e === value)) out.push(`${at}: must be one of ${schema.enum.map((e) => JSON.stringify(e)).join(', ')}`);
  if (typeof value === 'string') {
    if (schema.minLength !== undefined && value.length < schema.minLength) out.push(`${at}: must not be empty`);
    if (schema.pattern && !new RegExp(schema.pattern).test(value)) out.push(`${at}: must match ${schema.pattern}`);
  }
  if (typeof value === 'number') {
    if (schema.minimum !== undefined && value < schema.minimum) out.push(`${at}: must be at least ${schema.minimum}`);
    if (schema.maximum !== undefined && value > schema.maximum) out.push(`${at}: must be at most ${schema.maximum}`);
  }
  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) out.push(`${at}: needs at least ${schema.minItems} item(s)`);
    if (schema.items) value.forEach((v, i) => out.push(...validate(v, schema.items, root, `${at}[${i}]`)));
  }
  if (typeOf(value) === 'object') {
    for (const k of schema.required || []) if (!(k in value)) out.push(`${at}: missing ${k}`);
    const props = schema.properties || {};
    for (const [k, v] of Object.entries(value)) {
      if (props[k] !== undefined) out.push(...validate(v, props[k], root, `${at}.${k}`));
      else if (schema.additionalProperties === false) out.push(`${at}.${k}: unknown key`);
      else if (typeof schema.additionalProperties === 'object') out.push(...validate(v, schema.additionalProperties, root, `${at}.${k}`));
    }
  }
  if (schema.anyOf && !schema.anyOf.some((s) => validate(value, s, root, at).length === 0))
    out.push(`${at}: does not match any allowed form`);
  if (schema.oneOf) {
    const results = schema.oneOf.map((s) => validate(value, s, root, at));
    const ok = results.filter((r) => r.length === 0).length;
    if (ok !== 1) {
      // the closest form explains the problem best
      const best = results.reduce((a, b) => (b.length < a.length ? b : a));
      out.push(...(ok === 0 ? best : [`${at}: matches more than one form`]));
    }
  }
  return out;
}
