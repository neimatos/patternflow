// Project resolution shared by the driver, the hooks, the CLI and the web server.
// The engine (this package) holds code only. Everything a project owns lives in
// <primary repo>/.patternflow-ai-factory: the factory config, the registry, the docs, the agents and,
// under .patternflow-ai-factory/loop, the run data (loop.config.json, journal, state, gates, stats).
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ENGINE_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const PACKAGE_DIR = resolve(ENGINE_DIR, '..');
export const KIT_DIRNAME = '.patternflow-ai-factory';
export const DEFAULT_BASE_BRANCH = 'main';
/** Version of the config formats this kit reads (`schemaVersion` in each config file). */
export const SCHEMA_VERSION = 1;

/**
 * Checks a config file's schemaVersion: absent means 1; newer than this kit is an error
 * (the file was written by a newer PatternFlow and may use keys this one ignores).
 */
export function versionIssue(cfg, file) {
  const v = cfg?.schemaVersion;
  if (v === undefined) return null;
  if (!Number.isInteger(v) || v < 1) return `${file}: schemaVersion must be a positive integer`;
  if (v > SCHEMA_VERSION) return `${file}: schemaVersion ${v} is newer than this PatternFlow reads (${SCHEMA_VERSION}); upgrade PatternFlow`;
  return null;
}

const posix = (p) => String(p).replace(/\\/g, '/');

/**
 * Base branch of the project: tasks start from it and merge into it.
 * The driver exports FACTORY_BASE_BRANCH to itself and to every session it starts.
 * @returns {string}
 */
export function baseBranch() {
  return process.env.FACTORY_BASE_BRANCH?.trim() || DEFAULT_BASE_BRANCH;
}

/**
 * Primary repo root: FACTORY_PROJECT_ROOT, else `--project <dir>`, else the nearest
 * ancestor of `start` that contains .patternflow-ai-factory. Null when none is found.
 * @param {{ argv?: string[], start?: string }} [opts]
 * @returns {string|null}
 */
export function findProjectRoot({ argv = process.argv.slice(2), start = process.cwd() } = {}) {
  const fromEnv = process.env.FACTORY_PROJECT_ROOT?.trim();
  if (fromEnv) return resolve(fromEnv);
  const i = argv.indexOf('--project');
  if (i >= 0 && argv[i + 1]) return resolve(argv[i + 1]);
  let dir = resolve(start);
  for (;;) {
    if (existsSync(join(dir, KIT_DIRNAME))) return dir;
    const up = dirname(dir);
    if (up === dir) return null;
    dir = up;
  }
}

/**
 * Reads a data file that may be JSON or YAML. `base` has no extension: `<base>.json` wins,
 * then `<base>.yml` / `<base>.yaml`. YAML needs the optional `yaml` package, resolved from
 * the project first and from the kit second.
 * @param {string} base
 * @param {string} [projectRoot]
 * @returns {{ data: any, path: string } | null} null when no file exists
 */
export function readData(base, projectRoot) {
  const json = `${base}.json`;
  if (existsSync(json)) return { data: JSON.parse(readFileSync(json, 'utf8')), path: json };
  for (const ext of ['.yml', '.yaml']) {
    const file = `${base}${ext}`;
    if (!existsSync(file)) continue;
    return { data: yamlParser(projectRoot)(readFileSync(file, 'utf8')), path: file };
  }
  return null;
}

function yamlParser(projectRoot) {
  const from = [projectRoot && join(projectRoot, 'package.json'), join(PACKAGE_DIR, 'package.json')].filter(Boolean);
  for (const anchor of from) {
    try {
      return createRequire(anchor)('yaml').parse;
    } catch {
      /* try the next location */
    }
  }
  throw new Error(
    'a .yml file was found but the optional `yaml` package is not installed. Run `npm install yaml` in the project, or convert the file to .json.'
  );
}

/**
 * Loads a project. Throws with a readable message when the project is not initialised.
 * @param {{ root?: string|null }} [opts]
 */
export function loadProject({ root = findProjectRoot() } = {}) {
  if (!root) throw new Error(`no ${KIT_DIRNAME} folder found from ${process.cwd()} upward. Run \`patternflow init\` in the project root, or pass --project <dir>.`);
  const kitDir = join(root, KIT_DIRNAME);
  const dataDir = join(kitDir, 'loop');
  const cfgPath = join(dataDir, 'loop.config.json');
  if (!existsSync(cfgPath)) throw new Error(`${posix(cfgPath)} is missing. Run \`patternflow init\` in ${posix(root)}.`);
  const cfg = JSON.parse(readFileSync(cfgPath, 'utf8'));
  const fc = readData(join(kitDir, 'factory.config'), root);
  if (!fc) throw new Error(`${posix(join(kitDir, 'factory.config.json'))} is missing. Run \`patternflow init\` in ${posix(root)}.`);
  const factory = fc.data || {};
  for (const [c, f] of [[cfg, 'loop.config.json'], [factory, 'factory.config']]) {
    const issue = versionIssue(c, f);
    if (issue) throw new Error(issue);
  }

  const primaryName = cfg.repos?.primary?.name || 'app';
  const sec = cfg.repos?.secondary || null;
  const secRootRaw = process.env.FACTORY_SECONDARY_ROOT?.trim() || sec?.root || null;
  const secondary = sec?.name && secRootRaw
    ? { name: sec.name, root: isAbsolute(secRootRaw) ? resolve(secRootRaw) : resolve(root, secRootRaw) }
    : null;
  if (secondary && secondary.name === primaryName)
    throw new Error(`loop.config.json: repos.primary.name and repos.secondary.name must differ (${primaryName})`);
  // Areas: one repository in parts (e.g. frontend/ and backend/), each a side of the registry
  // with its own folder; git stays per repository.
  const areaCfg = cfg.repos?.primary?.areas;
  const areas = areaCfg && typeof areaCfg === 'object' && !Array.isArray(areaCfg) && Object.keys(areaCfg).length
    ? Object.fromEntries(Object.entries(areaCfg).map(([id, dir]) => [id, resolve(root, String(dir))]))
    : null;
  if (areas && secondary && secondary.name in areas)
    throw new Error(`loop.config.json: repos.primary.areas and repos.secondary.name must differ (${secondary.name})`);
  // Sides of the registry, in pipeline order (the secondary repo first): id, its repository, its folder.
  const sides = [
    ...(secondary ? [{ id: secondary.name, repo: secondary.name, root: secondary.root }] : []),
    ...(areas ? Object.entries(areas).map(([id, dir]) => ({ id, repo: primaryName, root: dir })) : [{ id: primaryName, repo: primaryName, root }]),
  ];

  return {
    root,
    kitDir,
    dataDir,
    cfg,
    cfgPath,
    factory,
    factoryPath: fc.path,
    name: factory.project || cfg.project || root.split(/[\\/]/).pop(),
    repos: { primary: { name: primaryName, root, areas }, secondary },
    sides,
    baseBranch: process.env.FACTORY_BASE_BRANCH?.trim() || cfg.git?.baseBranch || DEFAULT_BASE_BRANCH,
    milestones: Array.isArray(cfg.milestones) ? cfg.milestones.filter((m) => typeof m === 'string' && m) : [],
  };
}

/**
 * Registry file of a project: .patternflow-ai-factory/templates/features.json (or .yml).
 * @param {string} root
 * @returns {{ data: any, path: string } | null}
 */
export function readRegistry(root) {
  return readData(join(root, KIT_DIRNAME, 'templates', 'features'), root);
}

/**
 * Run-data folder of the project (.patternflow-ai-factory/loop): FACTORY_LOOP_DATA when the driver
 * exported it, else derived from the project root.
 * @returns {string}
 */
export function dataDir() {
  const fromEnv = process.env.FACTORY_LOOP_DATA?.trim();
  if (fromEnv) return resolve(fromEnv);
  return join(findProjectRoot() || process.cwd(), KIT_DIRNAME, 'loop');
}
