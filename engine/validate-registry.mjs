#!/usr/bin/env node
/**
 * validate-registry - validator of the project's pattern registry.
 *
 * Reads .patternflow-ai-factory/templates/features.json (or .yml) and checks the contract of the
 * registry: required fields, allowed values of kind/repo/status, that every exemplar
 * and instance path exists (relative to the root of its repo), at least two instances
 * per repo side (one while forming), the `docs` anchors, the `forming` rule
 * (`forming_task` required while a task forms the pattern), the `seed` rule (a block
 * picked from a pack and not built yet: it names its `block`, and needs no code), the "Registry: <key>"
 * lines in .patternflow-ai-factory/docs and the `pairs`. Exits 1 with the list of failures, 0 when
 * everything holds.
 *
 * Usage: patternflow validate-registry [--project <dir>]
 */
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { resolve, join, relative, isAbsolute } from 'node:path';
import { loadProject, readRegistry } from './lib/project.mjs';
import { findBlock, loadPacks } from './lib/packs.mjs';

let PROJECT;
try {
  PROJECT = loadProject();
} catch (err) {
  console.error(String(err instanceof Error ? err.message : err));
  process.exit(1);
}
const FE = PROJECT.root;
const KIT = PROJECT.kitDir;
const REGISTRY = resolve(KIT, 'templates/features.json');
const PACKS = loadPacks(FE);
const DOCS_DIR = resolve(KIT, 'docs');

const KINDS = ['page', 'extension'];
// Sides: the repos, or the areas of the primary repo (loop.config repos.primary.areas).
const SIDE_LIST = PROJECT.sides.map((s) => s.id);
const REPOS = SIDE_LIST.length > 1 ? [...SIDE_LIST, 'both'] : SIDE_LIST;
const STATUSES = ['certified', 'unverified', 'forming', 'seed'];
const REQUIRED = [
  'kind',
  'repo',
  'status',
  'description',
  'exemplar',
  'instances',
  'files',
  'slots',
  'verify',
  'docs',
  'pairs',
  'notes',
];
const ROOTS = Object.fromEntries(PROJECT.sides.map((s) => [s.id, s.root]));

const failures = [];
const fail = (where, msg) => failures.push(`${where}: ${msg}`);
const rel = (p) => relative(FE, p).replace(/\\/g, '/');

/**
 * Converts the text of a markdown heading into the slug GitHub generates for the
 * anchor: strips inline markup (code, links, emphasis), lowercases,
 * drops punctuation (keeps letters, digits, space, hyphen and underscore) and
 * turns each space into a hyphen. Repeated headings in the same file get
 * the suffix -1, -2... in the order they appear, as on GitHub.
 */
function slugify(text) {
  return text
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[`*]/g, '')
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N} _-]/gu, '')
    .replace(/ /g, '-');
}

/**
 * Reads a markdown file and returns the list of sections in text order:
 * { slug, line, registryKeys[] }. Lines inside fenced code blocks
 * count neither as headings nor as Registry lines. The keys of a "Registry:" line
 * are tied to the nearest heading above it.
 */
function readSections(file) {
  const lines = readFileSync(file, 'utf8').split(/\r?\n/);
  const seen = new Map();
  const sections = [{ slug: '', line: 0, registryKeys: [], registryLines: [] }];
  let fenced = false;
  lines.forEach((raw, i) => {
    if (/^\s*(```|~~~)/.test(raw)) {
      fenced = !fenced;
      return;
    }
    if (fenced) return;
    const h = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(raw);
    if (h) {
      const base = slugify(h[2]);
      const n = seen.get(base) || 0;
      seen.set(base, n + 1);
      sections.push({
        slug: n === 0 ? base : `${base}-${n}`,
        line: i + 1,
        registryKeys: [],
        registryLines: [],
      });
      return;
    }
    const r = /^Registry:\s*(.+)$/.exec(raw.trim());
    if (r) {
      const keys = r[1]
        .split(',')
        .map((k) => k.replace(/`/g, '').trim())
        .filter(Boolean);
      const current = sections[sections.length - 1];
      current.registryKeys.push(...keys);
      current.registryLines.push(i + 1);
    }
  });
  return sections;
}

function walkMarkdown(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const p = join(dir, entry);
    if (statSync(p).isDirectory()) out.push(...walkMarkdown(p));
    else if (p.endsWith('.md')) out.push(p);
  }
  return out;
}

const isStringArray = (v) =>
  Array.isArray(v) && v.every((x) => typeof x === 'string' && x.trim() !== '');

// --- loading the registry ----------------------------------------------

let registry;
try {
  const found = readRegistry(FE);
  if (!found) {
    console.error(`registry not found: ${rel(REGISTRY)} (or .yml)`);
    process.exit(1);
  }
  registry = found.data;
} catch (err) {
  console.error(`registry does not parse: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
}

if (!registry || typeof registry !== 'object' || Array.isArray(registry)) {
  console.error('registry root must be a mapping of pattern keys');
  process.exit(1);
}

// Keys starting with `_` or `$` are notes (JSON has no comments), not patterns.
const keys = Object.keys(registry).filter((k) => !/^[_$]/.test(k));
const sectionCache = new Map();
const sectionsOf = (file) => {
  if (!sectionCache.has(file)) sectionCache.set(file, readSections(file));
  return sectionCache.get(file);
};

// --- validating each entry -----------------------------------------------

for (const key of keys) {
  const e = registry[key];
  const at = `[${key}]`;

  if (!/^[a-z][a-z0-9_]*$/.test(key)) fail(at, 'key must be lower_snake_case');
  if (!e || typeof e !== 'object' || Array.isArray(e)) {
    fail(at, 'entry must be a mapping');
    continue;
  }

  for (const field of REQUIRED) {
    if (!(field in e)) fail(at, `missing required field "${field}"`);
  }

  if (!KINDS.includes(e.kind)) fail(at, `kind "${e.kind}" not in ${KINDS.join('|')}`);
  if (!REPOS.includes(e.repo)) fail(at, `repo "${e.repo}" not in ${REPOS.join('|')}`);
  if (!STATUSES.includes(e.status)) fail(at, `status "${e.status}" not in ${STATUSES.join('|')}`);
  if (typeof e.description !== 'string' || e.description.trim() === '') {
    fail(at, 'description must be a non-empty string');
  }
  // Pattern in formation: born with one instance and points to the task that forms it
  const forming = e.status === 'forming';
  // Seed: a block picked from a pack that no task has built yet. It names the block it
  // comes from and has no code, instances or rules section yet.
  const seed = e.status === 'seed';
  if (seed && e.block === undefined) fail(at, 'status seed requires block ("<pack>/<block>")');
  if (e.block !== undefined && !findBlock(PACKS, e.block)) fail(at, `block "${e.block}" is not a block of a loaded pack`);
  if (forming && (typeof e.forming_task !== 'string' || e.forming_task.trim() === '')) {
    fail(at, 'status forming requires forming_task (the in-flight task id)');
  }
  if (!forming && e.forming_task !== undefined) {
    fail(at, 'forming_task is only allowed while status is forming');
  }
  if (e.max_files !== undefined && !(Number.isInteger(e.max_files) && e.max_files > 0)) {
    fail(at, 'max_files, when present, must be a positive integer');
  }

  const sides = e.repo === 'both' && SIDE_LIST.length > 1 ? [...SIDE_LIST] : REPOS.includes(e.repo) ? [e.repo] : [];

  // The per-repo fields must have exactly the sides that `repo` declares
  for (const field of ['exemplar', 'instances', 'files', 'verify']) {
    const v = e[field];
    if (!v || typeof v !== 'object' || Array.isArray(v)) {
      if (field in e) fail(at, `${field} must be a mapping keyed by repo (${sides.join(', ')})`);
      continue;
    }
    if (seed) {
      if (Object.keys(v).length) fail(at, `${field} must be empty ({}) while status is seed: nothing is built yet`);
      continue;
    }
    for (const k of Object.keys(v)) {
      if (!sides.includes(k)) fail(at, `${field}.${k} is not a side of repo "${e.repo}"`);
    }
    for (const side of sides) {
      const sv = v[side];
      if (field === 'verify') {
        if (typeof sv !== 'string' || sv.trim() === '') fail(at, `verify.${side} must be a non-empty command`);
      } else if (!isStringArray(sv) || sv.length === 0) {
        fail(at, `${field}.${side} must be a non-empty list of paths`);
      }
    }
  }

  for (const side of seed ? [] : sides) {
    const root = ROOTS[side];
    const exemplars = isStringArray(e.exemplar?.[side]) ? e.exemplar[side] : [];
    const instances = isStringArray(e.instances?.[side]) ? e.instances[side] : [];

    const minInstances = forming ? 1 : 2;
    if (instances.length < minInstances) {
      fail(
        at,
        `instances.${side} has ${instances.length} path(s); ${forming ? 'a forming pattern needs >= 1' : 'a pattern needs >= 2'}`,
      );
    }
    if (new Set(instances).size !== instances.length) fail(at, `instances.${side} has duplicates`);

    for (const [field, list] of [['exemplar', exemplars], ['instances', instances]]) {
      for (const p of list) {
        if (isAbsolute(p) || p.split(/[\\/]/).includes('..')) {
          fail(at, `${field}.${side} "${p}" must be relative to the ${side} root, without ".."`);
          continue;
        }
        if (!existsSync(resolve(root, p))) {
          fail(at, `${field}.${side} "${p}" does not exist under ${rel(root) || '.'}`);
        }
      }
    }

    // Each exemplar must be (or be inside) one of the listed instances
    for (const p of exemplars) {
      const inside = instances.some((i) => p === i || p.startsWith(`${i}/`));
      if (!inside) fail(at, `exemplar.${side} "${p}" is not one of (or inside) its instances`);
    }
  }

  if (!Array.isArray(e.slots) || !e.slots.every((s) => typeof s === 'string' && /^[a-z][a-z0-9_]*$/.test(s))) {
    fail(at, 'slots must be a list of lower_snake_case names');
  }
  if (!Array.isArray(e.notes) || !e.notes.every((n) => typeof n === 'string' && n.trim() !== '')) {
    fail(at, 'notes must be a list of non-empty strings (may be empty)');
  }

  // Docs anchors: file relative to .patternflow-ai-factory and an existing heading
  // A pattern in formation may not have a rules section yet
  if (!isStringArray(e.docs) || (e.docs.length === 0 && e.status !== 'forming' && !seed)) {
    fail(at, 'docs must be a non-empty list of "docs/<path>.md#<anchor>"');
  } else {
    for (const anchor of e.docs) {
      const m = /^(docs\/[^#]+\.md)#([^#\s]+)$/.exec(anchor);
      if (!m) {
        fail(at, `docs "${anchor}" must look like docs/<path>.md#<anchor>`);
        continue;
      }
      const file = resolve(KIT, m[1]);
      if (!existsSync(file)) {
        fail(at, `docs "${anchor}": file ${m[1]} does not exist`);
        continue;
      }
      if (!sectionsOf(file).some((s) => s.slug === m[2])) {
        fail(at, `docs "${anchor}": no heading with anchor #${m[2]} in ${m[1]}`);
      }
    }
  }

  // Pairs: existing key, opposite side, and reciprocal
  if (!Array.isArray(e.pairs) || !e.pairs.every((p) => typeof p === 'string')) {
    fail(at, 'pairs must be a list of registry keys (may be empty)');
  } else {
    for (const p of e.pairs) {
      const other = registry[p];
      if (!other) {
        fail(at, `pairs "${p}" is not a registry key`);
        continue;
      }
      if (p === key) fail(at, 'pairs must not name the entry itself');
      if (e.repo === 'both' || other.repo === 'both' || other.repo === e.repo) {
        fail(at, `pairs "${p}" must be the counterpart on the other side (${SIDE_LIST.join(' <-> ')})`);
      }
      if (!Array.isArray(other.pairs) || !other.pairs.includes(key)) {
        fail(at, `pairs "${p}" does not list "${key}" back`);
      }
    }
  }
}

// --- "Registry:" lines in the kit docs ------------------------------------

const describedKeys = new Set();
let registryLineCount = 0;
for (const file of walkMarkdown(DOCS_DIR)) {
  const docRel = `docs/${relative(DOCS_DIR, file).replace(/\\/g, '/')}`;
  for (const section of sectionsOf(file)) {
    registryLineCount += section.registryLines.length;
    for (const k of section.registryKeys) {
      const where = `${docRel}:${section.registryLines[0]}`;
      if (!registry[k]) {
        fail(where, `Registry line names unknown key "${k}"`);
        continue;
      }
      describedKeys.add(k);
      if (!section.slug) {
        fail(where, `Registry line for "${k}" sits before any heading`);
        continue;
      }
      const anchor = `${docRel}#${section.slug}`;
      if (!Array.isArray(registry[k].docs) || !registry[k].docs.includes(anchor)) {
        fail(where, `section ${anchor} declares "Registry: ${k}" but [${k}].docs does not list it`);
      }
    }
  }
}

for (const key of keys) {
  if (!describedKeys.has(key) && !['forming', 'seed'].includes(registry[key]?.status)) {
    fail(`[${key}]`, 'no doc section begins with "Registry: ' + key + '" (the rules have no home)');
  }
}

// --- result ---------------------------------------------------------------

if (failures.length > 0) {
  console.error(`registry INVALID - ${failures.length} failure(s):`);
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}

console.log(
  `registry OK - ${keys.length} entries, ${registryLineCount} Registry line(s) in .patternflow-ai-factory/docs`,
);
