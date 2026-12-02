// Operations shared by the CLI and the web server: project scaffolding, agent sync,
// preflight checks, control commands and read-only views of a project's run data.
// The driver (engine/run.mjs) is never imported here: it is started as a process.
import { execFileSync, spawn } from 'node:child_process';
import {
  appendFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { randomBytes } from 'node:crypto';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { ENGINE_DIR, PACKAGE_DIR, KIT_DIRNAME, loadProject, readData, readRegistry } from '../engine/lib/project.mjs';
import { loadPacks } from '../engine/lib/packs.mjs';
import { readTokens, tokensIssues } from '../engine/lib/tokens.mjs';
import { ICON_LIBRARIES } from '../engine/lib/icons.mjs';
import { loadProvider, providerIssues } from '../engine/providers/index.mjs';
import { loadSchema, validate } from '../engine/lib/schema.mjs';
import { i18nConfig, i18nIssues, untranslated } from '../engine/lib/i18n.mjs';
import { deprecations } from '../engine/lib/deprecations.mjs';
import { ciConfigIssues } from '../engine/lib/ci-tiers.mjs';
import { resolveSigning, signingConfig } from '../engine/lib/signing.mjs';
import { nameIssue, pickName, srpeName } from '../engine/lib/srpe.mjs';
import { syncAgents } from '../engine/lib/agents.mjs';
import { SUGGESTED_STACK, STACK_SIDES, describeSide, stackIssues, stackState } from '../engine/lib/stack.mjs';

export const TEMPLATE_DIR = join(PACKAGE_DIR, 'template');
export const VERSION = JSON.parse(readFileSync(join(PACKAGE_DIR, 'package.json'), 'utf8')).version;
const posix = (p) => String(p).replace(/\\/g, '/');
const AGENT_NAME = /^[a-z][a-z0-9-]{1,40}$/;

function git(root, args) {
  try {
    return execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return null;
  }
}

/** Copies src into dest without overwriting existing files (unless force). Returns the files written. */
function copyTree(src, dest, { force = false, skip = () => false } = {}) {
  const written = [];
  const walk = (from, to) => {
    for (const name of readdirSync(from)) {
      const a = join(from, name);
      const b = join(to, name);
      if (skip(a)) continue;
      if (statSync(a).isDirectory()) {
        mkdirSync(b, { recursive: true });
        walk(a, b);
      } else if (force || !existsSync(b)) {
        mkdirSync(dirname(b), { recursive: true });
        cpSync(a, b);
        written.push(b);
      }
    }
  };
  mkdirSync(dest, { recursive: true });
  walk(src, dest);
  return written;
}

/**
 * Scaffolds .patternflow-ai-factory (config, docs, agents, registry), the pipeline skills and the
 * runtime copy of the agents into a repository. Existing files are kept unless `force`.
 * With `vendor`, the engine itself is copied to .patternflow-ai-factory/kit so the repository runs
 * without any install (the way a cloud session uses it).
 */
export function initProject({
  root,
  name,
  baseBranch,
  primaryName = 'app',
  secondaryName = null,
  secondaryRoot = null,
  vendor = false,
  force = false,
  srpeName: chosenName = null,
  decisionModule = null,
}) {
  root = resolve(root);
  if (!existsSync(root)) throw new Error(`${posix(root)} does not exist`);
  const kit = join(root, KIT_DIRNAME);
  const fresh = !existsSync(join(kit, 'loop', 'loop.config.json'));
  const written = [];
  for (const dir of ['agents', 'checklists', 'context-packs', 'docs', 'templates', 'e2e', 'design'])
    if (existsSync(join(TEMPLATE_DIR, dir))) written.push(...copyTree(join(TEMPLATE_DIR, dir), join(kit, dir), { force }));
  for (const [from, to] of [
    [join(TEMPLATE_DIR, 'factory.config.json'), join(kit, 'factory.config.json')],
    [join(TEMPLATE_DIR, 'loop.config.json'), join(kit, 'loop', 'loop.config.json')],
    [join(ENGINE_DIR, 'env.example'), join(kit, 'loop', '.env.example')],
  ])
    if (force || !existsSync(to)) {
      // A project that already has a .yml factory config keeps it.
      if (to.endsWith('factory.config.json') && ['.yml', '.yaml'].some((e) => existsSync(join(kit, `factory.config${e}`)))) continue;
      mkdirSync(dirname(to), { recursive: true });
      cpSync(from, to);
      written.push(to);
    }
  for (const d of ['loop/journal', 'docs/20-tasks/plans', 'docs/20-tasks/active', 'docs/40-ux'])
    mkdirSync(join(kit, d), { recursive: true });

  // First init only: fill in the identity of the project.
  if (fresh) {
    const projectName = name || basename(root);
    // The remote's default branch, when it exists here; else the branch checked out.
    const remoteDefault = git(root, ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD'])?.replace(/^origin\//, '');
    const base =
      baseBranch ||
      (remoteDefault && git(root, ['rev-parse', '--verify', '--quiet', `refs/heads/${remoteDefault}`]) !== null ? remoteDefault : null) ||
      git(root, ['symbolic-ref', '--short', '-q', 'HEAD']) ||
      'main';
    const cfgPath = join(kit, 'loop', 'loop.config.json');
    const cfg = JSON.parse(readFileSync(cfgPath, 'utf8'));
    cfg.project = projectName;
    cfg.git = { ...(cfg.git || {}), baseBranch: base };
    cfg.repos = {
      primary: { name: primaryName },
      secondary: secondaryName && secondaryRoot ? { name: secondaryName, root: posix(secondaryRoot) } : null,
    };
    // The Sr. PE gets a name: the one asked for, or one at random (patternflow srpe name <new>).
    if (chosenName && nameIssue(chosenName)) throw new Error(`--srpe-name: ${nameIssue(chosenName)}`);
    cfg.srpe = { ...(cfg.srpe || {}), name: chosenName ? chosenName.trim() : pickName() };
    // The decision module stays off unless the owner asked for it (patternflow decisions on|off).
    if (decisionModule !== null) cfg.decisions = { ...(cfg.decisions || {}), laneRouter: { ...(cfg.decisions?.laneRouter || {}), enabled: !!decisionModule } };
    writeFileSync(cfgPath, JSON.stringify(cfg, null, 2) + '\n');
    const fcPath = join(kit, 'factory.config.json');
    if (existsSync(fcPath)) {
      const fc = JSON.parse(readFileSync(fcPath, 'utf8'));
      fc.project = projectName;
      writeFileSync(fcPath, JSON.stringify(fc, null, 2) + '\n');
    }
  }

  // Pipelines are project skills: the task sessions the driver starts load them from here.
  written.push(...copyTree(join(TEMPLATE_DIR, 'claude', 'skills'), join(root, '.claude', 'skills'), { force }));

  if (vendor) {
    const dest = join(kit, 'kit');
    rmSync(dest, { recursive: true, force: true });
    const skipTests = (p) => /[\\/]test$/.test(p) || /[\\/]node_modules$/.test(p);
    for (const d of ['bin', 'engine', 'server', 'packs', 'schemas']) copyTree(join(PACKAGE_DIR, d), join(dest, d), { force: true, skip: skipTests });
    for (const f of ['package.json', 'LICENSE', 'NOTICE']) if (existsSync(join(PACKAGE_DIR, f))) cpSync(join(PACKAGE_DIR, f), join(dest, f));
    // The user-facing skills, pointing at the vendored CLI instead of the plugin root.
    for (const skill of readdirSync(join(PACKAGE_DIR, 'skills'))) {
      if (!statSync(join(PACKAGE_DIR, 'skills', skill)).isDirectory()) continue;
      const to = join(root, '.claude', 'skills', skill);
      copyTree(join(PACKAGE_DIR, 'skills', skill), to, { force: true });
      const md = join(to, 'SKILL.md');
      if (existsSync(md))
        writeFileSync(md, readFileSync(md, 'utf8').replaceAll('${CLAUDE_PLUGIN_ROOT}', '.patternflow-ai-factory/kit'));
    }
    // Skills for the provider's cloud session (cloud-skills/): --vendor is the setup for it.
    const cloud = join(PACKAGE_DIR, 'cloud-skills', 'claude');
    if (existsSync(cloud))
      for (const skill of readdirSync(cloud)) copyTree(join(cloud, skill), join(root, '.claude', 'skills', skill), { force: true });
    written.push(dest);
  }

  const ignore = join(root, '.gitignore');
  // .claude/agents is written per machine, with absolute paths (engine/lib/agents.mjs).
  const wanted = ['.patternflow-ai-factory/state/', '.patternflow-ai-factory/loop/state/', '.patternflow-ai-factory/loop/gates/', '.patternflow-ai-factory/loop/.env', '.claude/agents/'];
  const have = existsSync(ignore) ? readFileSync(ignore, 'utf8') : '';
  const missing = wanted.filter((l) => !have.split(/\r?\n/).includes(l));
  if (missing.length) appendFileSync(ignore, `${have && !have.endsWith('\n') ? '\n' : ''}# PatternFlow: local run state\n${missing.join('\n')}\n`);

  const sync = syncAgents(root);
  return { root, fresh, written: written.map((p) => posix(relative(root, p))), sync };
}

// Agent sync and the frontmatter check live in the engine, shared with the driver.
export { syncAgents, agentIssues } from '../engine/lib/agents.mjs';

/** Creates .patternflow-ai-factory/agents/<name>.md from the template. The owner fills it in, then syncs. */
export function newAgent(root, name) {
  if (!AGENT_NAME.test(name)) throw new Error(`agent name "${name}" must be kebab-case (letters, digits, hyphens)`);
  const dir = join(root, KIT_DIRNAME, 'agents');
  const tpl = join(dir, '_TEMPLATE.md');
  const to = join(dir, `${name}.md`);
  if (!existsSync(tpl)) throw new Error(`${posix(tpl)} is missing; run \`patternflow init\``);
  if (existsSync(to)) throw new Error(`${posix(to)} already exists`);
  writeFileSync(to, readFileSync(tpl, 'utf8').replace(/^name:.*$/m, `name: ${name}`));
  return to;
}

/**
 * Writes one control command for a running driver (CONTROL-PROTOCOL.md): a JSON file
 * `<unix-ms>-<cmd>-<uid>.json`, written to a temporary name and renamed.
 */
/** Sets the Sr. PE's name in loop.config.json; returns the name. */
export function setSrpeName(project, name) {
  const issue = nameIssue(name);
  if (issue) throw new Error(issue);
  const cfg = JSON.parse(readFileSync(project.cfgPath, 'utf8'));
  cfg.srpe = { ...(cfg.srpe || {}), name: name.trim() };
  writeFileSync(project.cfgPath, JSON.stringify(cfg, null, 2) + '\n');
  return name.trim();
}

/**
 * Repairs the kit's part of a project, and brings it to the installed version after an upgrade:
 * files the scaffold should have and are missing are written again; the files the kit owns
 * (protocols, task template, a vendored engine) are replaced when they differ; agents and
 * pipeline skills the owner may have edited are only reported, unless `all`. What the project
 * owns (product docs, standards, backlog, registry, config values) is never touched.
 *
 * @param {{ root: string, dryRun?: boolean, all?: boolean }} o
 * @returns {{ restored: string[], updated: string[], differ: string[], vendored: boolean, sync: object | null }}
 */
export function repairProject({ root, dryRun = false, all = false }) {
  root = resolve(root);
  const kit = join(root, KIT_DIRNAME);
  if (!existsSync(kit)) throw new Error(`${posix(kit)} does not exist: run \`patternflow init\` (or \`patternflow migrate\` from the old kit)`);
  const pairs = [];
  const walk = (src, dest, rel) => {
    for (const e of readdirSync(src)) {
      const a = join(src, e);
      if (statSync(a).isDirectory()) walk(a, join(dest, e), `${rel}/${e}`);
      else pairs.push({ from: a, to: join(dest, e), rel: `${rel}/${e}` });
    }
  };
  for (const dir of ['agents', 'checklists', 'context-packs', 'docs', 'templates', 'e2e', 'design'])
    if (existsSync(join(TEMPLATE_DIR, dir))) walk(join(TEMPLATE_DIR, dir), join(kit, dir), dir);
  const skillsFrom = join(TEMPLATE_DIR, 'claude', 'skills');
  walk(skillsFrom, join(root, '.claude', 'skills'), '.claude/skills');
  pairs.push({ from: join(ENGINE_DIR, 'env.example'), to: join(kit, 'loop', '.env.example'), rel: 'loop/.env.example' });

  const restored = [];
  const updated = [];
  const differ = [];
  const editable = (rel) => rel.startsWith('agents/') || rel.startsWith('.claude/skills/');
  const write = ({ from, to }) => {
    if (dryRun) return;
    mkdirSync(dirname(to), { recursive: true });
    cpSync(from, to);
  };
  for (const pair of pairs) {
    // A project that keeps its registry or config as .yml has no .json to restore.
    if (pair.rel === 'templates/features.json' && ['.yml', '.yaml'].some((e) => existsSync(join(kit, 'templates', `features${e}`)))) continue;
    if (!existsSync(pair.to)) {
      restored.push(pair.rel);
      write(pair);
    } else if (KIT_OWNED_DOCS.includes(pair.rel) || pair.rel === 'loop/.env.example' || (all && editable(pair.rel))) {
      if (!readFileSync(pair.from).equals(readFileSync(pair.to))) {
        updated.push(pair.rel);
        write(pair);
      }
    } else if (editable(pair.rel) && !readFileSync(pair.from).equals(readFileSync(pair.to))) differ.push(pair.rel);
  }
  // Config files: written again only when missing; an existing one is the project's.
  for (const [from, to, rel] of [
    [join(TEMPLATE_DIR, 'loop.config.json'), join(kit, 'loop', 'loop.config.json'), 'loop/loop.config.json'],
    [join(TEMPLATE_DIR, 'factory.config.json'), join(kit, 'factory.config.json'), 'factory.config.json'],
  ]) {
    if (existsSync(to) || (rel === 'factory.config.json' && ['.yml', '.yaml'].some((e) => existsSync(join(kit, `factory.config${e}`))))) continue;
    restored.push(rel);
    write({ from, to });
  }
  const vendored = existsSync(join(kit, 'kit'));
  if (dryRun) return { restored, updated, differ, vendored, sync: null };
  // The rest of the scaffold (folders, .gitignore lines, the vendored engine, the agent copies).
  const r = initProject({ root, vendor: vendored });
  return { restored, updated, differ, vendored, sync: r.sync };
}

/** The folder of the kit before it was PatternFlow. */
export const OLD_KIT_DIRNAME = '.ai-factory';
// Documents the kit owns: a migration takes them from PatternFlow, never from the old folder.
const KIT_OWNED_DOCS = [
  'docs/50-standards/LANES.md',
  'docs/50-standards/UNATTENDED-L3.md',
  'docs/50-standards/EVENT-SCHEMA.md',
  'docs/50-standards/CONTROL-PROTOCOL.md',
  'docs/20-tasks/_TASK-TEMPLATE.md',
  'docs/20-tasks/active/README.md',
];
// What a migration carries, from the old folder to the new one: the project's documents and task
// records, its pattern registry, its own e2e probes, context packs and archived history, and the
// loop's records. Agents, prompts, skills, the driver and the kit protocols come from PatternFlow.
const CARRIED = [
  ['docs', 'docs'],
  ['templates', 'templates'],
  ['e2e-recovered', 'e2e'],
  ['e2e', 'e2e'],
  ['context-packs', 'context-packs'],
  ['history', 'history'],
  ['loop/journal', 'loop/journal'],
  ['loop/lane-stats.json', 'loop/lane-stats.json'],
  ['loop/gates', 'loop/gates'],
  ['loop/decisions/calibration', 'loop/decisions/calibration'],
];
const TEXT_FILE = /\.(md|json|ya?ml|txt|ndjson|[cm]?js|ts|sh)$/i;
// Settings of the old loop.config.json that keep their meaning; the paths do not.
const CARRIED_SETTINGS = ['milestones', 'models', 'caps', 'usageLimitPollMinutes', 'usageLimitMaxWaitMinutes', 'maxAttemptsPerTask', 'maxTasksPerRun'];
const CARRIED_ROUTER = ['enabled', 'humanGate', 'minCasesToClose', 'allowUnattendedNovel', 'shadowAfterCases', 'laneFeedbackCases', 'gateConsole', 'gatePollSeconds', 'timeoutMs', 'maxRetries', 'totalTimeoutMs', 'model'];

/**
 * The old kit's commands and paths in a text, as PatternFlow names them. Commands first (the old
 * scripts are gone), then the folders that moved, then the kit folder itself.
 * @param {string} text
 */
export function rewriteOldKitRefs(text) {
  return text
    .replace(/node\s+(?:\.\.\/)*\.ai-factory\/loop\/lib\/lint-new\.mjs/g, 'patternflow lint-new')
    .replace(/node\s+(?:\.\.\/)*\.ai-factory\/scripts\/validate-registry\.mjs/g, 'patternflow validate-registry')
    .replace(/node\s+(?:\.\.\/)*\.ai-factory\/loop\/gate-answer\.mjs/g, 'patternflow gate-answer')
    .replace(/node\s+(?:\.\.\/)*\.ai-factory\/loop\/run\.mjs/g, 'patternflow run')
    .replace(/\.ai-factory\/e2e-recovered(?![-\w])/g, `${KIT_DIRNAME}/e2e`)
    .replace(/\.ai-factory(?![-\w])/g, KIT_DIRNAME);
}

/**
 * Fills the new factory.config.json from the old one: the project's identity, its verify commands
 * and its standards documents, with the old commands and paths rewritten, and the lanes' sizes and
 * cost references. Lanes, models and the rest stay PatternFlow's. Returns notes for the owner.
 */
function convertFactoryConfig(oldPath, newPath, root, name) {
  let o;
  try {
    o = name.endsWith('.json') ? JSON.parse(readFileSync(oldPath, 'utf8')) : readData(oldPath.replace(/\.ya?ml$/, ''), root)?.data;
  } catch (e) {
    return [`${name} not converted (${String(e.message || e).split('\n')[0]}): it is kept in history/old-kit/; copy its verify commands into factory.config.json by hand`];
  }
  if (!o || typeof o !== 'object') return [];
  const fc = JSON.parse(readFileSync(newPath, 'utf8'));
  const rw = (v) => (typeof v === 'string' ? rewriteOldKitRefs(v) : v);
  const took = [];
  for (const k of ['project', 'scope']) if (typeof o[k] === 'string') (fc[k] = o[k]), took.push(k);
  if (o.verify && typeof o.verify === 'object') {
    for (const k of ['install', 'typecheck', 'lint', 'build', 'test_scoped'])
      if (typeof o.verify[k] === 'string') fc.verify[k] = rw(o.verify[k]).replace(/<areaRoot>/g, '<repoRoot>');
    if (typeof o.verify.scoped?.template === 'string') fc.verify.scoped = { ...fc.verify.scoped, template: rw(o.verify.scoped.template) };
    if (typeof o.verify.scoped?.max_seconds === 'number') fc.verify.scoped.max_seconds = o.verify.scoped.max_seconds;
    took.push('verify');
  }
  for (const lane of ['mechanical', 'pattern', 'novel']) {
    const ol = o.lanes?.[lane];
    if (!ol || !fc.lanes?.[lane]) continue;
    for (const k of ['max_files', 'reference_seed']) if (ol[k] !== undefined) fc.lanes[lane][k] = ol[k];
  }
  if (o.lanes) took.push('lane sizes and cost references');
  if (Array.isArray(o.router?.standards_docs)) (fc.router.standards_docs = o.router.standards_docs.map(rw)), took.push('router.standards_docs');
  // The old lint gate's extra rules per area (AREA_RULES in its lint-new.mjs).
  const oldLint = join(dirname(oldPath), 'loop', 'lib', 'lint-new.mjs');
  const areaRules = existsSync(oldLint) ? /AREA_RULES\s*=\s*\{([\s\S]*?)\};/.exec(readFileSync(oldLint, 'utf8'))?.[1] : null;
  if (areaRules) {
    const rules = {};
    for (const m of areaRules.matchAll(/([\w-]+)\s*:\s*\[([^\]]*)\]/g)) rules[m[1]] = [...m[2].matchAll(/['"]([^'"]+)['"]/g)].map((x) => x[1]);
    if (Object.keys(rules).length) (fc.lint_new = { rules }), took.push(`lint_new.rules (${Object.keys(rules).join(', ')})`);
  }
  writeFileSync(newPath, JSON.stringify(fc, null, 2) + '\n');
  const extra = Object.keys(o).filter((k) => !(k in fc));
  return [
    `factory.config.json filled from ${name}: ${took.join(', ')}; the old file is in history/old-kit/`,
    ...(extra.length ? [`old factory keys PatternFlow does not read, kept only in history/old-kit/${name}: ${extra.join(', ')}`] : []),
  ];
}

/**
 * Moves a project from the old kit (.ai-factory) to PatternFlow: a fresh scaffold, then the
 * project's own files are copied over it with the old commands and paths rewritten, and the old
 * loop settings that keep their meaning are carried into the new loop.config.json. The old folder
 * is left in place for the owner to review and delete. With `rewriteRefs`, the repository's other
 * tracked text files that name the old folder (CLAUDE.md, package.json, skills) are rewritten too.
 *
 * @param {{ root: string, dryRun?: boolean, rewriteRefs?: boolean, init?: object }} o
 */
export function migrateProject({ root, dryRun = false, rewriteRefs = false, init = {} }) {
  root = resolve(root);
  const old = join(root, OLD_KIT_DIRNAME);
  const kit = join(root, KIT_DIRNAME);
  if (!existsSync(old)) throw new Error(`${posix(old)} does not exist: nothing to migrate`);
  if (existsSync(kit)) throw new Error(`${posix(kit)} already exists: migrate only into a project PatternFlow was not initialised in`);

  const files = []; // { from, rel } with rel the path in the new folder
  const walk = (src, dest) => {
    const abs = join(old, src);
    if (!existsSync(abs)) return;
    if (statSync(abs).isDirectory()) for (const e of readdirSync(abs)) walk(`${src}/${e}`, `${dest}/${e}`);
    else files.push({ from: abs, rel: dest });
  };
  for (const [src, dest] of CARRIED) walk(src, dest);
  // The old factory config is converted into the new one (below) and kept for reference.
  const oldFactory = ['factory.config.json', 'factory.config.yml', 'factory.config.yaml'].find((f) => existsSync(join(old, f)));
  if (oldFactory) files.push({ from: join(old, oldFactory), rel: `history/old-kit/${oldFactory}` });
  // Agents the old kit had and PatternFlow does not ship are the project's own builders: carried.
  const names = (dir) => (existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.md') && !f.startsWith('_')).map((f) => f.slice(0, -3)) : []);
  const shipped = new Set(names(join(TEMPLATE_DIR, 'agents')));
  const agents = names(join(old, 'agents')).filter((a) => !shipped.has(a));
  for (const a of agents) files.push({ from: join(old, 'agents', `${a}.md`), rel: `agents/${a}.md` });

  const kitOwned = (rel) => KIT_OWNED_DOCS.includes(rel) || rel === 'context-packs/_how-to-build-a-pack.md';
  const kept = files.filter((f) => kitOwned(f.rel)).map((f) => f.rel);
  const carriedFiles = files.filter((f) => !kitOwned(f.rel));
  const carried = carriedFiles.map((f) => f.rel);
  const carriedTop = new Set(CARRIED.map(([src]) => src.split('/')[0]).filter((t) => t !== 'loop'));
  if (oldFactory) carriedTop.add(oldFactory);
  const left = readdirSync(old)
    .filter((e) => !carriedTop.has(e) && e !== 'loop' && e !== 'agents')
    .concat(existsSync(join(old, 'loop')) ? readdirSync(join(old, 'loop')).filter((e) => !CARRIED.some(([src]) => src === `loop/${e}` || src.startsWith(`loop/${e}/`))).map((e) => `loop/${e}`) : [])
    .concat(existsSync(join(old, 'agents')) ? ['agents (the ones PatternFlow ships)'] : [])
    .sort();

  let oldCfg = {};
  try {
    oldCfg = JSON.parse(readFileSync(join(old, 'loop', 'loop.config.json'), 'utf8'));
  } catch {
    /* no readable loop config: the scaffold's defaults stand */
  }
  let oldName = typeof oldCfg.project === 'string' ? oldCfg.project : undefined;
  if (!oldName && oldFactory) oldName = /^project:\s*["']?([^"'\s#]+)/m.exec(readFileSync(join(old, oldFactory), 'utf8'))?.[1];
  if (!oldName && oldFactory?.endsWith('.json')) {
    try {
      oldName = JSON.parse(readFileSync(join(old, oldFactory), 'utf8')).project;
    } catch {
      /* the name comes from the folder */
    }
  }
  const oldRouter = oldCfg.decisions?.laneRouter || {};
  const decisionsCarried = typeof oldRouter.enabled === 'boolean' ? oldRouter.enabled : null;

  // The pipelines PatternFlow ships replace the old copies in .claude/skills.
  const shippedSkills = readdirSync(join(TEMPLATE_DIR, 'claude', 'skills'));
  // Tracked text files outside both kit folders that still name the old one (not the old dashboard app).
  const outside = [];
  const tracked = git(root, ['ls-files']);
  for (const f of tracked ? tracked.split('\n').filter(Boolean) : []) {
    if (/^\.ai-factory[-/]/.test(f) || f.startsWith(`${KIT_DIRNAME}/`) || f.startsWith('.claude/agents/') || !TEXT_FILE.test(f)) continue;
    if (shippedSkills.some((k) => f.startsWith(`.claude/skills/${k}/`))) continue;
    const abs = join(root, f);
    if (!existsSync(abs) || statSync(abs).size > 2_000_000) continue;
    const text = readFileSync(abs, 'utf8');
    if (/\.ai-factory(?![-\w])/.test(text)) outside.push(f);
  }

  const notes = [];
  const result = { carried, kept, left, agents, outside, rewritten: [], decisionsCarried, name: oldName || null, notes };
  if (dryRun) return result;

  const decisionModule = init.decisionModule ?? decisionsCarried;
  initProject({ root, name: init.name || oldName, ...init, decisionModule });
  for (const { from, rel } of carriedFiles) {
    const to = join(kit, rel);
    mkdirSync(dirname(to), { recursive: true });
    if (TEXT_FILE.test(rel)) writeFileSync(to, rewriteOldKitRefs(readFileSync(from, 'utf8')));
    else cpSync(from, to);
  }
  // One registry file, in JSON: the project's own replaces the scaffold's empty one. A YAML
  // registry is converted, so the kit reads it with no optional package (a fresh cloud session
  // has not installed one); the original goes to history/old-kit/.
  const yamlReg = carried.find((r) => /^templates\/features\.ya?ml$/.test(r));
  if (yamlReg && !carried.includes('templates/features.json')) {
    const from = join(kit, yamlReg);
    let data = null;
    rmSync(join(kit, 'templates', 'features.json'), { force: true }); // the scaffold's empty one would be read first
    try {
      data = readData(from.replace(/\.ya?ml$/, ''), root)?.data;
    } catch (e) {
      notes.push(`${yamlReg} kept as YAML (${String(e.message || e).split('\n')[0]}): the kit reads it once the optional \`yaml\` package is installed`);
    }
    if (data && typeof data === 'object') {
      writeFileSync(join(kit, 'templates', 'features.json'), JSON.stringify(data, null, 2) + '\n');
      mkdirSync(join(kit, 'history', 'old-kit', 'templates'), { recursive: true });
      renameSync(from, join(kit, 'history', 'old-kit', yamlReg));
      // Every carried text that named the YAML registry now names the JSON one.
      const yamlName = yamlReg.split('/').pop();
      for (const rel of carried.filter((r) => TEXT_FILE.test(r) && r !== yamlReg)) {
        const f = join(kit, rel);
        if (!existsSync(f)) continue;
        const text = readFileSync(f, 'utf8');
        if (text.includes(yamlName)) writeFileSync(f, text.replaceAll(`templates/${yamlName}`, 'templates/features.json').replaceAll(yamlName, 'features.json'));
      }
      notes.push(`pattern registry converted to templates/features.json (${Object.keys(data).length} entries); the YAML original is in history/old-kit/`);
    } else rmSync(join(kit, 'templates', 'features.json'), { force: true }); // the YAML one is read
  }
  if (oldFactory) notes.push(...convertFactoryConfig(join(old, oldFactory), join(kit, 'factory.config.json'), root, oldFactory));

  // The old settings that keep their meaning.
  const cfgPath = join(kit, 'loop', 'loop.config.json');
  const cfg = JSON.parse(readFileSync(cfgPath, 'utf8'));
  const TIERS = { opus: 'strong', sonnet: 'balanced', haiku: 'fast' };
  const took = [];
  for (const k of CARRIED_SETTINGS) {
    if (oldCfg[k] === undefined) continue;
    if (k === 'models') {
      const m = { ...cfg.models };
      for (const [mk, v] of Object.entries(oldCfg.models || {})) m[mk] = typeof v === 'string' && TIERS[v] ? TIERS[v] : v;
      cfg.models = m;
    } else if (k === 'caps') cfg.caps = { ...cfg.caps, ...oldCfg.caps };
    else cfg[k] = oldCfg[k];
    took.push(k);
  }
  const router = {};
  for (const k of CARRIED_ROUTER) if (oldRouter[k] !== undefined && !(k === 'enabled' && init.decisionModule != null)) router[k] = oldRouter[k];
  if (Object.keys(router).length) {
    cfg.decisions = { ...(cfg.decisions || {}), laneRouter: { ...(cfg.decisions?.laneRouter || {}), ...router } };
    took.push(`decisions.laneRouter (${Object.keys(router).join(', ')})`);
  }
  // Read scope: the project's own paths of the old allow-list (the kit's are already in the new one).
  const extra = (Array.isArray(oldCfg.alwaysAllow) ? oldCfg.alwaysAllow : []).filter((a) => typeof a === 'string' && !/^\.ai-factory(?![-\w])/.test(a) && !(cfg.alwaysAllow || []).includes(a));
  if (extra.length) {
    cfg.alwaysAllow = [...(cfg.alwaysAllow || []), ...extra];
    took.push(`alwaysAllow (${extra.length} project path(s))`);
  }
  // Areas: a registry whose sides are folders of this repository (frontend/, backend/).
  try {
    const reg = readData(join(kit, 'templates', 'features'), root)?.data;
    const sides = new Set();
    for (const e of Object.values(reg && typeof reg === 'object' ? reg : {}))
      if (e && typeof e === 'object' && typeof e.repo === 'string' && e.repo !== 'both') sides.add(e.repo);
    const folders = [...sides].filter((d) => /^[A-Za-z0-9_-]+$/.test(d) && existsSync(join(root, d)) && statSync(join(root, d)).isDirectory());
    if (folders.length && folders.length === sides.size) {
      cfg.repos = { ...(cfg.repos || {}), primary: { ...(cfg.repos?.primary || {}), areas: Object.fromEntries(folders.map((d) => [d, d])) } };
      took.push(`repos.primary.areas (${folders.join(', ')}: the registry's sides are folders of this repository)`);
    }
  } catch (e) {
    notes.push(`registry not read for areas: ${String(e.message || e).split('\n')[0]}`);
  }
  if (Array.isArray(cfg.milestones) && cfg.milestones.length) notes.push(`milestones: ${cfg.milestones.join(', ')}`);
  writeFileSync(cfgPath, JSON.stringify(cfg, null, 2) + '\n');
  if (took.length) notes.push(`settings carried into loop.config.json: ${took.join('; ')}`);

  for (const k of shippedSkills) copyTree(join(TEMPLATE_DIR, 'claude', 'skills', k), join(root, '.claude', 'skills', k), { force: true });
  notes.push(`pipeline skills from PatternFlow: ${shippedSkills.join(', ')}`);
  // The carried builders reach .claude/agents like the shipped ones.
  if (agents.length) syncAgents(root);
  // .claude/agents is written per machine now: out of the index (the files stay; .gitignore has the line).
  if (git(root, ['ls-files', '.claude/agents'])) {
    git(root, ['rm', '-r', '-q', '--cached', '.claude/agents']);
    notes.push('.claude/agents taken out of git (written per machine by `patternflow sync-agents`); commit the removal');
  }
  if (existsSync(join(root, '.claude', 'skills', 'run-loop')) && !init.vendor)
    notes.push('.claude/skills/run-loop is the old kit\'s cloud skill: for cloud sessions run `patternflow init --vendor` to replace it with PatternFlow\'s');
  if (rewriteRefs)
    for (const f of outside) {
      const abs = join(root, f);
      writeFileSync(abs, rewriteOldKitRefs(readFileSync(abs, 'utf8')));
      result.rewritten.push(f);
    }
  return result;
}

/**
 * What the decision module is, shown to the owner before they choose (init, `patternflow decisions`).
 * It is off until they turn it on.
 */
export const DECISION_MODULE_NOTE = `Decision module (Jev, a decision model by TypeSafe, https://typesafe.ai): optional, off by default.

  What it does   The Sr. PE proposes a lane for every task. Jev reads the same evidence on its
                 own, without the Sr. PE's conclusion, and the kit turns its answers into a
                 second verdict on the lane. It is calibrated on your lane-gate answers.
  Without it     Every novel task waits for you at the lane gate, always. Mechanical and
                 pattern tasks run unattended either way.
  With it        Jev's reading shows at the gate from your 10th answer. Once you have
                 answered 100 lane gates you may close the gate; novel tasks then run
                 unattended when Jev confirms the Sr. PE's lane.
  What it needs  A TypeSafe API key (TYPESAFE_API_KEY, in the environment or in
                 .patternflow-ai-factory/loop/.env), the optional @typesafe-ai/sdk package
                 and Node.js 22 or later.
  What it sends  To TypeSafe's API: the task's TODO entry, its plan, units and delta, the
                 standards the plan names and a summary of the pattern registry. Source
                 files are not read for it.`;

/** Whether the decision module is on in loop.config (an absent key counts as on, as the driver reads it). */
export const decisionModuleOn = (project) => project.cfg.decisions?.laneRouter?.enabled !== false;

/** Turns the decision module on or off in loop.config.json. */
export function setDecisionModule(project, on) {
  if (!/\.json$/.test(project.cfgPath)) throw new Error(`set decisions.laneRouter.enabled in ${posix(project.cfgPath)} by hand (not a .json file)`);
  const cfg = JSON.parse(readFileSync(project.cfgPath, 'utf8'));
  cfg.decisions = { ...(cfg.decisions || {}), laneRouter: { ...(cfg.decisions?.laneRouter || {}), enabled: !!on } };
  writeFileSync(project.cfgPath, JSON.stringify(cfg, null, 2) + '\n');
  return !!on;
}

export function writeControl(project, cmd, args = {}) {
  const allowed = ['pause', 'resume', 'kill', 'skip', 'retry', 'set_cap', 'approve', 'start_task'];
  if (!allowed.includes(cmd)) throw new Error(`unknown control command "${cmd}" (${allowed.join(', ')})`);
  const dir = resolve(project.root, project.cfg.control?.dir || '.patternflow-ai-factory/state/control');
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${Date.now()}-${cmd}-${randomBytes(3).toString('hex')}.json`);
  writeFileSync(`${file}.tmp`, JSON.stringify({ cmd, ...args }));
  renameSync(`${file}.tmp`, file);
  return file;
}

/** Pid of the driver that holds the run lock of this project, or null. */
export function runningDriver(project) {
  const lock = join(project.dataDir, 'state', 'run.lock');
  if (!existsSync(lock)) return null;
  try {
    const pid = Number(JSON.parse(readFileSync(lock, 'utf8')).pid ?? readFileSync(lock, 'utf8'));
    if (!pid) return null;
    process.kill(pid, 0);
    return pid;
  } catch {
    return null;
  }
}

/** Starts the driver detached, logging to .patternflow-ai-factory/state/driver.log. Returns its pid. */
export function startDriver(project, args = []) {
  const running = runningDriver(project);
  if (running) throw new Error(`a driver is already running on this project (pid ${running})`);
  const stateDir = join(project.kitDir, 'state');
  mkdirSync(stateDir, { recursive: true });
  const log = join(stateDir, 'driver.log');
  const out = openSync(log, 'a');
  const child = spawn(process.execPath, [join(ENGINE_DIR, 'run.mjs'), ...args], {
    cwd: project.root,
    detached: true,
    stdio: ['ignore', out, out],
    env: { ...process.env, FACTORY_PROJECT_ROOT: project.root },
  });
  child.unref();
  return { pid: child.pid, log };
}

/** Preflight: every check as { name, ok, detail }. `ok: null` marks an optional item. */
export function doctor(root) {
  const checks = [];
  const add = (name, ok, detail = '') => checks.push({ name, ok, detail });
  const [major, minor] = process.versions.node.split('.').map(Number);
  add('node >= 20.12', major > 20 || (major === 20 && minor >= 12), `v${process.versions.node}`);
  let project = null;
  try {
    project = loadProject({ root });
    add('project config', true, `${project.name} (${posix(project.root)})`);
  } catch (e) {
    add('project config', false, String(e.message || e));
    return { ok: false, checks };
  }
  // Deprecated forms still work for a while (docs/stability.md); name them and their replacement.
  const old = deprecations(project.cfg, project.root);
  add('no deprecated settings', old.length ? null : true, old.map((d) => `${d.what} is deprecated since ${d.since}: use ${d.use}`).join('; '));
  // Signing (docs/signing.md): with it on, both keys and the owner's identity must be there.
  if (signingConfig(project.cfg).enabled) {
    const s = resolveSigning({ cfg: project.cfg, root: project.root, importKeys: false });
    const keyOf = (x) => (x.key ? x.key.slice(-16) : 'no key');
    add('commit signing (the keys and identities the policy needs)', !s.issues.length, s.issues.length ? s.issues.join('; ') : `owner ${s.owner.email || '-'} ${keyOf(s.owner)}, provider ${s.provider.email} ${keyOf(s.provider)}`);
  }
  // CI tiers: workspaces and their `uses` must name real workspaces (docs/ci.md).
  if (project.factory?.ci !== undefined) {
    const ci = ciConfigIssues(project.factory);
    add('CI tiers (factory.config ci)', !ci.length, ci.join('; '));
  }
  // Both config files against their schemas (schemas/*.schema.json).
  for (const [name, data] of [['loop.config', project.cfg], ['factory.config', project.factory]]) {
    const issues = validate(data, loadSchema(name));
    add(`${name} matches its schema`, !issues.length, issues.length ? issues.slice(0, 5).join('; ') + (issues.length > 5 ? ` (+${issues.length - 5} more)` : '') : `schemaVersion ${data.schemaVersion ?? 1}`);
  }
  // The Sr. PE, by the name the project gave it.
  const sName = srpeName(project.cfg);
  add('Sr. PE (Senior Principal Engineer)', null, sName ? `goes by ${sName}; change it with \`patternflow srpe name <name>\`` : 'has no name; give it one with `patternflow srpe name <name>`');
  // Translation: the owner's language in, English to the agents (docs/languages.md).
  const iIssues = i18nIssues(project.factory.i18n);
  const i18n = iIssues.length ? null : i18nConfig(project.factory);
  if (iIssues.length) add('translation (i18n)', false, iIssues.join('; '));
  else if (i18n) {
    const left = untranslated(project.root, i18n);
    add(`translation (i18n): ${i18n.language} in, English to the agents${i18n.condense ? ', condensed' : ''}`, !left.length || i18n.onUntranslated === 'warn' ? (left.length ? null : true) : false, left.length ? `not in English yet: ${left.map((u) => u.key).join(', ')}; run \`patternflow translate\`` : 'everything the agents read is in English');
  }
  // The coding CLI that runs the sessions: Claude Code by default, or any CLI (provider.id command).
  const pIssues = providerIssues(project.cfg.provider);
  if (pIssues.length) add('model provider', false, pIssues.join('; '));
  else {
    const provider = loadProvider(project.cfg);
    let version = null;
    try {
      version = execFileSync(provider.bin, ['--version'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], shell: process.platform === 'win32' }).trim().split('\n')[0];
    } catch {
      /* reported below */
    }
    add(`model provider: ${provider.name}`, !!version, version || `\`${provider.bin}\` not found on PATH`);
    if (!provider.capabilities.hooks)
      add('session hooks', null, `${provider.name} has no hooks: the read scope is a prompt rule, and the kit is checked and put back after each session (docs/providers.md)`);
  }
  for (const [id, r] of [['primary', project.repos.primary], ['secondary', project.repos.secondary]]) {
    if (!r) continue;
    const top = existsSync(r.root) ? git(r.root, ['rev-parse', '--show-toplevel']) : null;
    add(`${id} repo "${r.name}" is a git repository`, !!top, posix(r.root));
    if (top) add(`${id} repo has branch ${project.baseBranch}`, git(r.root, ['rev-parse', '--verify', '--quiet', `refs/heads/${project.baseBranch}`]) !== null, '');
  }
  for (const f of ['docs/00-product/PRODUCT-VISION.md', 'docs/00-product/DECISION-POLICY.md', 'docs/50-standards/UNATTENDED-L3.md', 'docs/50-standards/LANES.md', 'docs/20-tasks/TODO.md', 'docs/20-tasks/DONE.md'])
    add(`.patternflow-ai-factory/${f}`, existsSync(join(project.kitDir, f)));
  // Still to write: notes, not failures. A run on them spends a planning session and builds nothing.
  for (const f of ['docs/00-product/PRODUCT-VISION.md', 'docs/00-product/DECISION-POLICY.md']) {
    const file = join(project.kitDir, f);
    if (existsSync(file) && /^\{[^}\n]{12,}/m.test(readFileSync(file, 'utf8'))) add(`${basename(f)} still has template placeholders`, null, 'write it before the first run');
  }
  try {
    const open = listTasks(project).filter((t) => /^(BACKLOG|IN_PROGRESS)\b/i.test(t.section || ''));
    if (!open.length) add('backlog', null, 'no task under BACKLOG or IN_PROGRESS in TODO.md: a run would plan nothing');
  } catch {
    /* an unreadable TODO is reported by the run itself */
  }
  try {
    const reg = readRegistry(project.root);
    const n = reg ? Object.keys(reg.data || {}).filter((k) => !/^[_$]/.test(k)).length : 0;
    add('pattern registry', !!reg, reg ? `${n} entr${n === 1 ? 'y' : 'ies'} (${posix(relative(project.root, reg.path))})` : 'templates/features.json not found');
  } catch (e) {
    add('pattern registry', false, String(e.message || e));
  }
  const sync = syncAgents(project.root, { check: true });
  const trackedAgents = git(project.root, ['ls-files', '.claude/agents']);
  add('.claude/agents not tracked by git (written per machine, absolute paths)', !trackedAgents, trackedAgents ? 'run: git rm -r --cached .claude/agents, add .claude/agents/ to .gitignore, commit, then patternflow sync-agents' : '');
  add('agents in sync (.patternflow-ai-factory/agents -> .claude/agents)', !sync.copied.length && !sync.invalid.length,
    [sync.copied.length && `out of date: ${sync.copied.join(', ')}`, sync.invalid.length && `invalid: ${sync.invalid.join('; ')}`, sync.strays.length && `not from the kit: ${sync.strays.join(', ')}`].filter(Boolean).join(' | '));
  add('pipeline skills in .claude/skills', existsSync(join(project.root, '.claude', 'skills', 'feature-pipeline', 'SKILL.md')));
  try {
    const tokens = readTokens(project.root);
    const issues = tokens ? tokensIssues(tokens.data) : ['.patternflow-ai-factory/design/tokens.json not found'];
    const lib = ICON_LIBRARIES[tokens?.data?.icon?.library?.$value];
    add('design tokens', !issues.length, issues.length ? issues.slice(0, 3).join('; ') : `icons: ${lib.name} (${lib.package}, ${lib.license})`);
  } catch (e) {
    add('design tokens', false, `tokens.json is not valid JSON: ${e.message}`);
  }
  // Stack: chosen by the owner. Unchosen sides are information, not a failure; the
  // suggestion is shown, never applied.
  const stack = project.factory.stack;
  const sIssues = stackIssues(stack);
  if (sIssues.length) add('stack', false, sIssues.slice(0, 3).join('; '));
  else {
    const { pending, chosen } = stackState(stack);
    const have = Object.entries(chosen).map(([side, v]) => `${side}: ${describeSide(v)}`).join('; ');
    const suggest = pending.map((side) => `${side} ${describeSide(SUGGESTED_STACK[side])}`).join('; ');
    add('stack', pending.length ? null : true, [have, pending.length && `not chosen yet: ${pending.join(', ')} (suggested: ${suggest})`].filter(Boolean).join(' | '));
  }
  const packs = loadPacks(project.root);
  const badPacks = packs.filter((p) => p.issues.length);
  add('block packs', !badPacks.length,
    badPacks.length ? badPacks.map((p) => `${p.id}: ${p.issues.slice(0, 2).join('; ')}`).join(' | ') : packs.map((p) => `${p.id} (${p.pack.blocks.length} blocks, ${p.source})`).join(', '));
  const lr = project.cfg.decisions?.laneRouter || {};
  if (lr.enabled === false) add('decision module (lane-router)', null, 'disabled in loop.config.json; the Sr. PE lane stands and novel proposals wait at the lane gate');
  else {
    const key = process.env.TYPESAFE_API_KEY || (existsSync(join(project.dataDir, '.env')) && /TYPESAFE_API_KEY=\S+/.test(readFileSync(join(project.dataDir, '.env'), 'utf8')));
    add('decision module (lane-router) API key', !!key, key ? '' : 'enabled but no TYPESAFE_API_KEY in the environment or .patternflow-ai-factory/loop/.env');
    // The SDK, resolved the way the driver imports it; without it Jev is unavailable and every
    // novel task waits for the owner.
    let sdk = true;
    try {
      import.meta.resolve('@typesafe-ai/sdk');
    } catch {
      sdk = false;
    }
    add('decision module (lane-router) SDK', sdk, sdk ? '' : 'enabled but @typesafe-ai/sdk is not installed: run `npm install` (it is an optional dependency of PatternFlow; in a project with the kit vendored, add it to the project: npm install -D @typesafe-ai/sdk)');
  }
  const pid = runningDriver(project);
  add('driver', null, pid ? `running (pid ${pid})` : 'not running');
  return { ok: checks.every((c) => c.ok !== false), checks, project };
}

// ---- read-only views for `status` and the web server --------------------------------

const readJson = (p, fallback = null) => {
  try {
    return JSON.parse(readFileSync(p, 'utf8'));
  } catch {
    return fallback;
  }
};

export function readNdjson(file, { after = 0, limit = 5000 } = {}) {
  if (!existsSync(file)) return { events: [], next: 0 };
  const lines = readFileSync(file, 'utf8').split('\n').filter(Boolean);
  const events = [];
  for (const l of lines.slice(after, after + limit)) {
    try {
      events.push(JSON.parse(l));
    } catch {
      /* a line being written */
    }
  }
  return { events, next: Math.min(lines.length, after + limit), total: lines.length };
}

export function paths(project) {
  const cfg = project.cfg;
  return {
    current: resolve(project.root, cfg.events?.current || '.patternflow-ai-factory/state/events/current.ndjson'),
    ledgerDir: resolve(project.root, cfg.events?.perRunLedgerDir || '.patternflow-ai-factory/loop/journal'),
    journalDir: join(project.dataDir, 'journal'),
    state: join(project.dataDir, 'state', 'state.json'),
    gates: join(project.dataDir, 'gates'),
    stats: join(project.dataDir, 'lane-stats.json'),
    todo: join(project.kitDir, 'docs', '20-tasks', 'TODO.md'),
    done: join(project.kitDir, 'docs', '20-tasks', 'DONE.md'),
  };
}

/** Runs of the project, newest first, each summarised from its ledger. */
export function listRuns(project) {
  const p = paths(project);
  if (!existsSync(p.ledgerDir)) return [];
  return readdirSync(p.ledgerDir)
    .filter((f) => f.endsWith('.ndjson'))
    .map((f) => summariseRun(f.replace(/\.ndjson$/, ''), readNdjson(join(p.ledgerDir, f), { limit: Infinity }).events))
    .sort((a, b) => String(b.startedAt).localeCompare(String(a.startedAt)));
}

export function summariseRun(runId, events) {
  const first = events[0];
  const last = events[events.length - 1];
  const of = (k) => events.filter((e) => e.kind === k);
  const done = of('run.completed')[0]?.payload;
  const stopped = of('run.stopped')[0]?.payload;
  const tools = of('session.tool').filter((e) => e.payload?.phase === 'pre');
  return {
    runId,
    startedAt: first?.ts ?? null,
    endedAt: last?.ts ?? null,
    status: done ? done.status || 'completed' : stopped ? 'stopped' : 'open',
    stopReason: stopped?.reason ?? null,
    usd: done?.totalUsd ?? done?.total_usd ?? sum(of('session.end').map((e) => e.payload?.costDelta ?? e.payload?.cost)),
    tasks: [...new Set(of('task.started').map((e) => e.payload?.task))],
    tasksDone: of('task.completed').length,
    tasksParked: of('task.parked').filter((e) => e.payload?.status).length,
    sessions: of('session.start').length,
    toolCalls: tools.length,
    denied: of('policy.denied').length,
    violations: of('violation').length,
    events: events.length,
  };
}

const sum = (xs) => Number(xs.reduce((s, x) => s + (Number(x) || 0), 0).toFixed(4));

/**
 * Tool-call metrics of one run: per session and per agent phase (calls made after an
 * Agent launch are attributed to that agent until the next launch in the same session).
 */
export function toolMetrics(events) {
  const sessions = new Map();
  const agents = new Map();
  const tools = new Map();
  const bump = (map, key, f) => {
    const row = map.get(key) || { key, calls: 0, failed: 0, denied: 0 };
    f(row);
    map.set(key, row);
  };
  const phase = new Map(); // sessionId -> current agent label
  const meta = new Map();
  for (const e of events) {
    const sid = e.sessionId || 'run';
    if (e.kind === 'session.start') meta.set(sid, { role: e.payload?.role, model: e.payload?.model, effort: e.payload?.effort, task: e.payload?.task, lane: e.payload?.lane });
    if (e.kind === 'session.end') Object.assign(meta.get(sid) || {}, { usd: e.payload?.costDelta ?? e.payload?.cost, minutes: e.payload?.minutes, status: e.payload?.status });
    if (e.kind === 'policy.denied') {
      bump(sessions, sid, (r) => (r.denied += 1));
      bump(agents, phase.get(sid) || 'main session', (r) => (r.denied += 1));
    }
    if (e.kind !== 'session.tool') continue;
    const p = e.payload || {};
    const agent = p.agentType || phase.get(sid) || 'main session';
    if (p.phase === 'pre') {
      bump(sessions, sid, (r) => (r.calls += 1));
      bump(agents, agent, (r) => (r.calls += 1));
      bump(tools, p.tool || '?', (r) => (r.calls += 1));
      if (p.tool === 'Agent' && p.subagentType) phase.set(sid, p.subagentType);
    } else if (p.phase === 'post' && p.ok === false) {
      bump(sessions, sid, (r) => (r.failed += 1));
      bump(agents, agent, (r) => (r.failed += 1));
      bump(tools, p.tool || '?', (r) => (r.failed += 1));
    }
  }
  const rate = (r) => ({ ...r, failRate: r.calls ? Number((r.failed / r.calls).toFixed(3)) : 0 });
  return {
    sessions: [...sessions.values()].map((r) => rate({ ...r, ...(meta.get(r.key) || {}) })),
    agents: [...agents.values()].map(rate).sort((a, b) => b.calls - a.calls),
    tools: [...tools.values()].map(rate).sort((a, b) => b.calls - a.calls),
  };
}

/** Backlog entries of TODO.md (`### [ID] title` plus the metadata line) with their run state. */
export function listTasks(project) {
  const p = paths(project);
  const state = readJson(p.state, { tasks: {} });
  const text = existsSync(p.todo) ? readFileSync(p.todo, 'utf8') : '';
  const tasks = [];
  let section = '';
  for (const block of text.split(/^(?=#{2,6}\s)/m)) {
    const head = /^(#{2,6})\s+(.*)$/m.exec(block);
    if (!head) continue;
    const idm = /^\[([^\]\s]+)\]\s*(.*)$/.exec(head[2]);
    if (!idm) {
      if (head[1].length === 2) section = head[2].trim();
      continue;
    }
    const meta = {};
    for (const m of block.matchAll(/(?:^|\|)\s*-?\s*(type|priority|surface|repo|lane|state|branch):\s*([^|\n]+)/gm)) meta[m[1]] = m[2].trim();
    const st = state.tasks?.[idm[1]];
    tasks.push({
      id: idm[1],
      title: idm[2].trim(),
      section,
      ...meta,
      run: st
        ? { attempts: st.attempts ?? 0, lane: st.lane ?? st.routed?.lane ?? null, gate: st.gate?.status ?? null, usd: st.meter?.usd ?? null, minutes: st.meter?.minutes ?? null, branches: st.branches ?? null }
        : null,
    });
  }
  return tasks;
}

/** Pending lane gates: the report the driver wrote for the owner. */
export function listGates(project) {
  const dir = paths(project).gates;
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.endsWith('.lane.md'))
    .map((f) => {
      const task = f.replace(/\.lane\.md$/, '');
      return { task, kind: 'lane', report: readFileSync(join(dir, f), 'utf8'), answered: existsSync(join(dir, `${task}.lane.answer.json`)) };
    });
}

export function registrySummary(project) {
  const reg = readRegistry(project.root);
  const entries = Object.entries(reg?.data || {}).filter(([k, v]) => !/^[_$]/.test(k) && v && typeof v === 'object');
  return {
    path: reg ? posix(relative(project.root, reg.path)) : null,
    entries: entries.map(([key, e]) => ({
      key,
      kind: e.kind ?? null,
      repo: e.repo ?? null,
      status: e.status ?? null,
      description: e.description ?? '',
      forming_task: e.forming_task ?? null,
      instances: Object.values(e.instances && typeof e.instances === 'object' ? e.instances : {}).flat().length,
    })),
  };
}

export function overview(project) {
  const p = paths(project);
  const state = readJson(p.state, {});
  return {
    version: VERSION,
    project: project.name,
    root: posix(project.root),
    repos: [project.repos.primary, project.repos.secondary].filter(Boolean).map((r) => ({ name: r.name, root: posix(r.root) })),
    baseBranch: project.baseBranch,
    milestones: project.milestones.map((m) => ({ name: m, approved: !!state.milestones?.[m] })),
    milestoneReached: state.milestoneReached ?? null,
    driverPid: runningDriver(project),
    spentUsd: state.spentUsd ?? 0,
    runs: state.runs ?? 0,
    provider: (() => {
      try {
        const pv = loadProvider(project.cfg);
        return { id: pv.id, name: pv.name, capabilities: pv.capabilities };
      } catch {
        return null;
      }
    })(),
    models: project.cfg.models || {},
    lanes: Object.fromEntries(Object.entries(project.factory.lanes || {}).map(([k, v]) => [k, { model: v.model ?? null, effort: v.effort ?? null, max_files: v.max_files ?? null }])),
    laneRouter: { enabled: project.cfg.decisions?.laneRouter?.enabled !== false, humanGate: project.cfg.decisions?.laneRouter?.humanGate !== false },
    laneStats: readJson(p.stats, null),
  };
}

// ---- timing: phases of a run ----------------------------------------------------------
// A run is cut into phase segments, per task: the planning and routing sessions, the
// task session itself, and inside it each agent the session launched (from the start
// and the end of its Agent call). Six fixed phases, so a phase keeps its colour and its
// meaning in every chart.
export const PHASES = ['Plan', 'Spec', 'Build', 'Verify', 'Review', 'Close'];

/** Phase of an agent type. Builders a project defines, and anything unknown, are Build. */
export function phaseOfAgent(type = '') {
  const t = String(type).toLowerCase();
  if (/orchestrator|planner/.test(t)) return 'Plan';
  if (/spec/.test(t)) return 'Spec';
  if (/verif|e2e|test/.test(t)) return 'Verify';
  if (/review/.test(t)) return 'Review';
  if (/scribe|docs|close/.test(t)) return 'Close';
  return 'Build';
}

const ms = (ts) => new Date(ts).getTime();
const minutes = (a, b) => Math.max(0, (b - a) / 60000);

/**
 * @returns {{ start: number|null, end: number|null, tasks: { task: string, lane: string|null,
 *   status: string|null, usd: number|null, segments: { phase: string, label: string, start: number,
 *   end: number, sessionId: string|null }[] }[], setup: object[] }}
 */
export function phaseTimeline(events) {
  const sessions = new Map();
  const order = [];
  const taskInfo = new Map();
  const info = (id) => {
    if (!taskInfo.has(id)) taskInfo.set(id, { task: id, lane: null, status: null, usd: null, first: null });
    return taskInfo.get(id);
  };
  for (const e of events) {
    const p = e.payload || {};
    const t = ms(e.ts);
    if (e.kind === 'session.start') {
      const role = String(p.role || '');
      const routerTask = /^router:(.+)$/.exec(role)?.[1] || null;
      const s = { id: e.sessionId, role, task: p.task || routerTask, planning: /^srpe:|^router:/.test(role), setup: role === 'srpe:bootstrap' || role === 'smoke', start: t, end: null, launches: [] };
      sessions.set(e.sessionId, s);
      order.push(s);
    } else if (e.kind === 'session.end') {
      const s = sessions.get(e.sessionId);
      if (s) s.end = t;
    } else if (e.kind === 'session.tool' && p.tool === 'Agent') {
      const s = sessions.get(e.sessionId);
      if (!s) continue;
      if (p.phase === 'pre') s.launches.push({ type: p.subagentType || 'agent', start: t });
    } else if (p.task && /^(task\.|router\.classified)/.test(e.kind)) {
      const x = info(p.task);
      x.first ??= t;
      if (p.lane) x.lane = p.lane;
      if (e.kind === 'task.completed' || (e.kind === 'task.parked' && p.status)) {
        x.status = p.status || 'parked';
        x.usd = p.usd ?? x.usd;
      }
    }
  }
  const last = events.length ? ms(events[events.length - 1].ts) : null;
  // A planning session with no task belongs to the task picked next.
  const firsts = [...taskInfo.values()].filter((x) => x.first != null).sort((a, b) => a.first - b.first);
  const tasks = new Map();
  const setup = [];
  const add = (task, seg) => {
    if (seg.end <= seg.start) return;
    if (!task) return setup.push(seg);
    if (!tasks.has(task)) tasks.set(task, []);
    tasks.get(task).push(seg);
  };
  for (const s of order) {
    const end = s.end ?? last ?? s.start;
    if (s.setup) {
      add(null, { phase: 'Plan', label: s.role, start: s.start, end, sessionId: s.id });
      continue;
    }
    if (s.planning) {
      const task = s.task || firsts.find((x) => x.first >= s.start)?.task || null;
      add(task, { phase: 'Plan', label: s.role, start: s.start, end, sessionId: s.id });
      continue;
    }
    // Agents are usually launched in the background, so the end of an Agent call says
    // nothing about when the agent finished. A phase therefore runs from an agent's
    // launch to the next launch in the session (or to the session's end). Agents launched
    // together (within 10 s) share one phase, named after the first.
    const groups = [];
    for (const a of s.launches.sort((x, y) => x.start - y.start)) {
      const g = groups[groups.length - 1];
      if (g && a.start - g.last <= 10000) {
        if (!g.types.includes(a.type)) g.types.push(a.type);
        g.last = a.start;
      } else groups.push({ start: a.start, last: a.start, types: [a.type] });
    }
    // Before the first launch the session works by itself: Build.
    add(s.task, { phase: 'Build', label: 'session', start: s.start, end: Math.min(groups[0]?.start ?? end, end), sessionId: s.id });
    groups.forEach((g, i) => {
      const to = Math.min(groups[i + 1]?.start ?? end, end);
      add(s.task, { phase: phaseOfAgent(g.types[0]), label: g.types.join(' + '), start: Math.min(g.start, to), end: to, sessionId: s.id });
    });
  }
  return {
    start: events.length ? ms(events[0].ts) : null,
    end: last,
    setup,
    tasks: [...tasks.entries()].map(([task, segments]) => ({ ...(taskInfo.get(task) || { task, lane: null, status: null, usd: null }), segments })),
  };
}

/** Minutes per phase of one task of a run, with its total and its wall-clock time. */
export function taskTiming(runId, t) {
  const per = Object.fromEntries(PHASES.map((p) => [p, 0]));
  for (const s of t.segments) per[s.phase] += minutes(s.start, s.end);
  const round = (x) => Number(x.toFixed(2));
  const start = Math.min(...t.segments.map((s) => s.start));
  const end = Math.max(...t.segments.map((s) => s.end));
  const total = Object.values(per).reduce((a, b) => a + b, 0);
  return {
    task: t.task,
    runId,
    lane: t.lane,
    status: t.status,
    usd: t.usd,
    start: new Date(start).toISOString(),
    end: new Date(end).toISOString(),
    minutes: Object.fromEntries(PHASES.map((p) => [p, round(per[p])])),
    total: round(total),
    waiting: round(Math.max(0, minutes(start, end) - total)),
  };
}

// ---- the Box: blocks a project can start from ------------------------------------------

/**
 * Everything the Box page shows for a project: the packs and their blocks, each block's
 * state in the project's pattern registry, the design tokens, the icon set and the stack
 * (with the suggestion while a side is not chosen). Read-only.
 */
export function boxView(project) {
  const reg = readRegistry(project.root);
  const entries = Object.entries(reg?.data || {}).filter(([k, v]) => !/^[_$]/.test(k) && v && typeof v === 'object');
  // a block is in the project when a registry entry names it
  const inProject = new Map();
  for (const [key, e] of entries) if (typeof e.block === 'string') inProject.set(e.block, { key, status: e.status ?? null });
  const packs = loadPacks(project.root).map((p) => ({
    id: p.id,
    source: p.source,
    issues: p.issues,
    name: p.pack?.name ?? p.id,
    version: p.pack?.version ?? null,
    description: p.pack?.description ?? '',
    layers: p.pack?.layers ?? {},
    blocks: (p.pack?.blocks || []).map((b) => ({ ...b, ref: `${p.id}/${b.id}`, project: inProject.get(`${p.id}/${b.id}`) || null })),
  }));
  let tokens = null;
  let tokenIssues = [];
  try {
    const t = readTokens(project.root);
    tokens = t?.data ?? null;
    tokenIssues = t ? tokensIssues(t.data) : ['.patternflow-ai-factory/design/tokens.json not found'];
  } catch (e) {
    tokenIssues = [`tokens.json is not valid JSON: ${e.message}`];
  }
  const libId = tokens?.icon?.library?.$value;
  const { pending, chosen } = stackState(project.factory.stack);
  return {
    packs,
    tokens,
    tokenIssues,
    icons: { selected: libId ?? null, style: tokens?.icon?.style?.$value ?? null, library: ICON_LIBRARIES[libId] ?? null, libraries: ICON_LIBRARIES },
    stack: { sides: STACK_SIDES, chosen, pending, issues: stackIssues(project.factory.stack), suggestion: SUGGESTED_STACK },
  };
}
