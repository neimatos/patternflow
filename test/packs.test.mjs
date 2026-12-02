// Block packs, design tokens and the seed status: the catalog a greenfield project starts
// from, the style choices its UI blocks read, and blocks picked but not built yet.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { findBlock, loadPacks, packIssues, RISK_IDS } from '../engine/lib/packs.mjs';
import { COLOR_ROLES, tokensIssues } from '../engine/lib/tokens.mjs';
import { DEFAULT_ICON_LIBRARY, ICON_LIBRARIES } from '../engine/lib/icons.mjs';
import { firstSeedKey } from '../engine/lib/routing.mjs';
import * as ops from '../bin/ops.mjs';
const awaitImport = await import('../engine/lib/project.mjs');

delete process.env.FACTORY_BASE_BRANCH;
const here = fileURLToPath(new URL('.', import.meta.url));
const TOKENS = JSON.parse(readFileSync(join(here, '..', 'template', 'design', 'tokens.json'), 'utf8'));
const clone = (o) => JSON.parse(JSON.stringify(o));
const core = () => clone(loadPacks(null).find((p) => p.id === 'core').pack);

test('the core pack is valid and covers UI, layout, style and backend blocks', () => {
  const [p] = loadPacks(null).filter((x) => x.id === 'core');
  assert.deepEqual(p.issues, []);
  const groups = new Set(p.pack.blocks.map((b) => b.group));
  assert.deepEqual([...groups].sort(), ['backend', 'layout', 'style', 'ui']);
  // layouts: sign-in page in one or two columns, console shell options, text direction
  const auth = findBlock([p], 'core/auth-layout').block.options;
  assert.deepEqual([auth.columns.values, auth.columns.default, auth['image-side'].values], [['one', 'two'], 'one', ['left', 'right']]);
  const shell = findBlock([p], 'core/console-shell').block;
  assert.deepEqual(shell.uses, ['navigation']);
  assert.deepEqual(shell.options['sidebar-mode'].values, ['docked', 'floating', 'auto-hide']);
  assert.deepEqual(shell.options['top-bar-scroll'].values, ['sticky', 'auto-hide', 'scrolls-away']);
  for (const b of p.pack.blocks.filter((x) => x.group === 'layout')) assert.deepEqual(b.options.direction.values, ['ltr', 'rtl'], b.id);
  for (const id of ['form', 'data-table', 'filters', 'button', 'auth', 'crud-resource', 'icons'])
    assert.ok(findBlock([p], `core/${id}`), id);
  // the icons block offers exactly the open-source libraries of the catalog, MUI by default
  const icons = findBlock([p], 'core/icons').block.options.library;
  assert.deepEqual(icons.values, Object.keys(ICON_LIBRARIES));
  assert.equal(icons.default, DEFAULT_ICON_LIBRARY);
  assert.equal(DEFAULT_ICON_LIBRARY, 'mui');
  // every security layer is on in every block that carries it
  for (const b of p.pack.blocks)
    for (const [id, cfg] of Object.entries(b.layers || {}))
      if (p.pack.layers[id].kind === 'security') assert.equal(cfg.default, true, `${b.id}.${id}`);
  // the CRUD block carries every security layer, plus pagination and an optional cache
  const crud = findBlock([p], 'core/crud-resource').block;
  const security = Object.keys(p.pack.layers).filter((id) => p.pack.layers[id].kind === 'security');
  assert.deepEqual(security.filter((id) => !crud.layers[id]), []);
  assert.deepEqual([crud.layers.pagination.default, crud.layers.cache.default], [true, false]);
  assert.deepEqual(p.pack.layers.cache.options.store.values, ['memory', 'redis']);
  for (const l of Object.values(p.pack.layers)) for (const r of l.baseline || []) assert.ok(RISK_IDS.includes(r), r);
  // CSRF on every block that changes state; rate limiting off in development unless switched on
  assert.equal(p.pack.layers.csrf.kind, 'security');
  for (const id of ['auth-login', 'auth-session', 'auth-password-reset', 'crud-resource', 'api-proxy'])
    assert.equal(findBlock([p], `core/${id}`).block.layers.csrf?.default, true, id);
  assert.equal(p.pack.layers['rate-limiting'].options['in-development'].default, false);
  // routes are protected unless marked public; the proxy keeps keys on the server
  const guard = findBlock([p], 'core/route-protection').block;
  assert.equal(guard.options.default.default, 'protected');
  assert.ok(findBlock([p], 'core/auth').block.uses.includes('route-protection'));
  assert.equal(findBlock([p], 'core/api-proxy').block.layers['rate-limiting'].default, true);
});

test('a broken pack is reported precisely', () => {
  const p = core();
  p.blocks.push({ ...clone(p.blocks[0]) }); // duplicate id
  p.blocks.find((b) => b.id === 'form').uses.push('nope');
  p.blocks.find((b) => b.id === 'crud-resource').layers.authentication.default = false;
  p.blocks.find((b) => b.id === 'button').layers = { cache: { default: true } };
  p.blocks.find((b) => b.id === 'button').options.size.default = 'xl';
  p.blocks.find((b) => b.id === 'spacing').tokens = [];
  p.blocks.find((b) => b.id === 'dialog').level = 'composite';
  p.blocks.find((b) => b.id === 'filters').uses.push('drawer'); // drawer -> form; filters -> drawer -> form ... no cycle yet
  p.blocks.find((b) => b.id === 'form').uses.push('drawer'); // form -> drawer -> form: cycle
  const issues = packIssues(p).join('\n');
  for (const want of [
    /duplicate id/, /form\): uses unknown block nope/, /security layer authentication must be on by default/,
    /only a backend block carries layers/, /size: default does not fit type enum/,
    /a style block names the token groups it edits/, /a composite block lists the blocks it uses/, /uses form a cycle/,
  ])
    assert.match(issues, want);
});

test('design tokens: the default file is valid, and bad values are named', () => {
  assert.deepEqual(tokensIssues(TOKENS), []);
  for (const role of COLOR_ROLES) assert.ok(TOKENS.color.dark[role], role);
  assert.equal(TOKENS.icon.library.$value, 'mui');
  const bad = clone(TOKENS);
  bad.color.light.primary.$value = 'blue';
  delete bad.color.dark.danger;
  bad.border.radius.md.$value = '8';
  bad.icon.library.$value = 'fontawesome-pro';
  const issues = tokensIssues(bad).join('\n');
  assert.match(issues, /color\.light\.primary: colour must be a hex value/);
  assert.match(issues, /color\.dark\.danger: missing colour role/);
  assert.match(issues, /the light and dark themes must define the same roles/);
  assert.match(issues, /border\.radius\.md: dimension/);
  assert.match(issues, /icon\.library: "fontawesome-pro" is not one of/);
  const style = clone(TOKENS);
  style.icon.library.$value = 'lucide';
  assert.match(tokensIssues(style).join('\n'), /icon\.style: "outlined" is not a style of lucide/);
  style.icon.style.$value = 'outline';
  assert.deepEqual(tokensIssues(style), []);
});

function project() {
  const root = mkdtempSync(join(tmpdir(), 'pf-packs-'));
  execFileSync('git', ['init', '-q', '-b', 'main', root]);
  ops.initProject({ root, name: 'demo' });
  return root;
}

test('init copies the tokens file; a project pack replaces the kit pack of the same id', () => {
  const root = project();
  try {
    assert.ok(existsSync(join(root, '.patternflow-ai-factory/design/tokens.json')));
    const own = core();
    own.version = '9.9.9';
    own.blocks = own.blocks.filter((b) => b.id === 'button');
    mkdirSync(join(root, '.patternflow-ai-factory/packs/core'), { recursive: true });
    writeFileSync(join(root, '.patternflow-ai-factory/packs/core/pack.json'), JSON.stringify(own));
    const [p] = loadPacks(root).filter((x) => x.id === 'core');
    assert.deepEqual([p.source, p.pack.version, p.pack.blocks.length], ['project', '9.9.9', 1]);
    const checks = ops.doctor(root).checks;
    const by = (n) => checks.find((c) => c.name === n);
    assert.equal(by('design tokens').ok, true);
    assert.match(by('design tokens').detail, /Material Icons \(MUI\)/);
    assert.equal(by('block packs').ok, true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('the registry accepts a seed that names a pack block, and refuses the wrong ones', () => {
  const root = project();
  try {
    const reg = join(root, '.patternflow-ai-factory/templates/features.json');
    const seed = (extra = {}) => ({ kind: 'page', repo: 'app', status: 'seed', block: 'core/data-table', description: 'Data table', exemplar: {}, instances: {}, files: {}, slots: [], verify: {}, docs: [], pairs: [], notes: [], ...extra });
    const validate = (entries) => {
      writeFileSync(reg, JSON.stringify(entries));
      const r = spawnSync(process.execPath, [join(here, '..', 'engine', 'validate-registry.mjs'), '--project', root], { encoding: 'utf8' });
      return { code: r.status, out: `${r.stdout}${r.stderr}` };
    };
    assert.equal(validate({ data_table: seed() }).code, 0);
    let r = validate({ data_table: seed({ block: undefined }) });
    assert.match(r.out, /status seed requires block/);
    r = validate({ data_table: seed({ block: 'core/spaceship' }) });
    assert.match(r.out, /block "core\/spaceship" is not a block of a loaded pack/);
    r = validate({ data_table: seed({ instances: { app: ['src/x'] } }) });
    assert.match(r.out, /instances must be empty/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('a plan that names a seed block is routed to the novel lane', () => {
  const entries = { crud_page: { status: 'certified' }, data_table: { status: 'seed' } };
  assert.equal(firstSeedKey(['crud_page', 'data_table'], (k) => entries[k]), 'data_table');
  assert.equal(firstSeedKey(['crud_page'], (k) => entries[k]), null);
});

test('the Box view lists the pack blocks with their state in the project, the icon set and the stack', () => {
  const root = project();
  try {
    const reg = join(root, '.patternflow-ai-factory/templates/features.json');
    writeFileSync(reg, JSON.stringify({ data_table: { kind: 'page', repo: 'app', status: 'seed', block: 'core/data-table', description: 'Data table', exemplar: {}, instances: {}, files: {}, slots: [], verify: {}, docs: [], pairs: [], notes: [] } }));
    const { loadProject } = awaitImport;
    const view = ops.boxView(loadProject({ root }));
    const core = view.packs.find((p) => p.id === 'core');
    const by = (id) => core.blocks.find((b) => b.id === id);
    assert.deepEqual(by('data-table').project, { key: 'data_table', status: 'seed' });
    assert.equal(by('button').project, null);
    assert.equal(by('crud-resource').ref, 'core/crud-resource');
    assert.deepEqual([view.icons.selected, view.icons.style, view.icons.library.package], ['mui', 'outlined', '@mui/icons-material']);
    assert.deepEqual(view.tokenIssues, []);
    assert.deepEqual(view.stack.pending, ['frontend', 'backend']);
    assert.equal(view.stack.suggestion.backend.database, 'PostgreSQL');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
