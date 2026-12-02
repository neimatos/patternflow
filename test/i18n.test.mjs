// Translation module: the owner writes in their language, the agents read English. A
// stand-in model replaces the provider, so nothing here calls a real model.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { i18nConfig, i18nIssues, isEnglish, mask, missingFacts, translate, translateProject, untranslated, unmask } from '../engine/lib/i18n.mjs';
import * as ops from '../bin/ops.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const PT_TASK = '## [T-001] Página de login\nPrecisamos de uma página onde o usuário entra com `email` e senha, e que bloqueia depois de 5 tentativas erradas.';
const EN_TASK = '## [T-002] Orders list\nWe need a page that lists the orders of the current tenant, with paging and a filter by status.';
const PT_DOC = '# Visão do produto\n\nO produto é uma loja online para pequenos comerciantes, que vendem em kwanza (AOA) e recebem pedidos pelo celular.\n';

// The stand-in model: Portuguese phrases to English; placeholders and numbers untouched.
const DICT = [
  ['Página de login', 'Sign-in page'],
  ['Precisamos de uma página onde o usuário entra com', 'We need a page where the user signs in with'],
  [', e que bloqueia depois de', ', locked after'],
  ['tentativas erradas', 'wrong attempts'],
  ['e senha', 'and password'],
  ['Visão do produto', 'Product vision'],
  ['O produto é uma loja online para pequenos comerciantes, que vendem em kwanza (AOA) e recebem pedidos pelo celular.', 'The product is an online shop for small merchants who sell in kwanza (AOA) and take orders on their phones.'],
];
const stub = (log = []) => async (prompt) => {
  log.push(prompt);
  let t = /<text>\n([\s\S]*)\n<\/text>/.exec(prompt)[1];
  for (const [a, b] of DICT) t = t.replace(a, b);
  return '```TRANSLATION\n' + t + '\n```';
};

test('language: English prose is recognised; Portuguese, Spanish and other scripts are not', () => {
  assert.equal(isEnglish(EN_TASK), true);
  assert.equal(isEnglish(PT_TASK), false);
  assert.equal(isEnglish('Necesitamos una página donde el usuario pueda ver sus pedidos y filtrar por estado, con paginación.'), false);
  assert.equal(isEnglish('注文一覧ページが必要です。ステータスで絞り込みでき、ページごとに20件表示します。'), false);
  assert.equal(isEnglish('## [T-3] `npm run build`'), true, 'too short or only code: left alone');
});

test('masking keeps code, links and ids out of the model; the fact check names what was lost', () => {
  const { masked, parts } = mask('Run `npm test`, see https://x.dev/a and [T-9]; limit 1,5 MB');
  assert.equal(masked, 'Run ⟦0⟧, see ⟦1⟧ and ⟦2⟧; limit 1,5 MB');
  assert.equal(unmask(masked, parts), 'Run `npm test`, see https://x.dev/a and [T-9]; limit 1,5 MB');
  assert.deepEqual(missingFacts('limit 1,5 MB `a`', 'limit 1.5 MB ⟦0⟧', ['`a`']), [], 'decimal separators may change');
  assert.deepEqual(missingFacts('after 5 tries `a`', 'after some tries', ['`a`']), ['`a` (dropped)', 'number 5']);
  assert.deepEqual(missingFacts('pay in AOA', 'pay in kwanza', [], ['AOA']), ['term AOA']);
});

test('translate: condensed when the facts survive, plain when they do not, original when nothing works', async () => {
  const ok = await translate({ text: PT_TASK, language: 'pt-BR', condense: true, run: stub() });
  assert.equal(ok.ok, true);
  assert.equal(ok.condensed, true);
  assert.match(ok.text, /^## \[T-001\] Sign-in page\nWe need a page where the user signs in with `email` and password, locked after 5 wrong attempts\.$/);
  // a condensing model that drops the number: retried without condensing
  const prompts = [];
  const lossy = async (p) => (prompts.push(p), /make it concise/.test(p) ? '```TRANSLATION\n⟦0⟧ Sign-in page ⟦1⟧\n```' : stub()(p));
  const retried = await translate({ text: PT_TASK, language: 'pt-BR', condense: true, run: lossy });
  assert.deepEqual([retried.ok, retried.condensed, prompts.length], [true, false, 2]);
  // a model that always loses a fact: the original stands
  const bad = await translate({ text: PT_TASK, language: 'pt-BR', condense: false, run: async () => '```TRANSLATION\nSign-in page\n```' });
  assert.equal(bad.ok, false);
  assert.equal(bad.text, PT_TASK);
  assert.ok(bad.missing.length);
});

function project() {
  const dir = mkdtempSync(join(tmpdir(), 'pf-i18n-'));
  execFileSync('git', ['init', '-q', '-b', 'main', dir]);
  ops.initProject({ root: dir, name: 'demo' });
  const cfgPath = join(dir, '.patternflow-ai-factory', 'factory.config.json');
  const fc = JSON.parse(readFileSync(cfgPath, 'utf8'));
  fc.i18n = { ...fc.i18n, language: 'pt-BR' };
  writeFileSync(cfgPath, JSON.stringify(fc, null, 2));
  writeFileSync(join(dir, '.patternflow-ai-factory/docs/20-tasks/TODO.md'), `# TODO\n\n${PT_TASK}\n\n${EN_TASK}\n`);
  writeFileSync(join(dir, '.patternflow-ai-factory/docs/00-product/PRODUCT-VISION.md'), PT_DOC);
  return { dir, cfg: i18nConfig(fc) };
}

test('the project: Portuguese TODO entries and docs are translated in place, originals kept, English left alone', async () => {
  const { dir, cfg } = project();
  try {
    assert.deepEqual(i18nIssues({ language: 'pt-BR', outputs: ['gate'] }), []);
    assert.match(i18nIssues({ language: 'Portuguese', outputs: ['email'] }).join('\n'), /language tag[\s\S]*outputs must list/);
    assert.equal(i18nConfig({ i18n: { language: 'en-US' } }), null, 'English owners need nothing');
    assert.deepEqual(untranslated(dir, cfg).map((u) => u.key), ['T-001', '.patternflow-ai-factory/docs/00-product/PRODUCT-VISION.md']);
    const report = await translateProject(dir, cfg, stub());
    assert.deepEqual(report.map((r) => [r.key, r.ok]), [['TODO/T-001', true], ['.patternflow-ai-factory/docs/00-product/PRODUCT-VISION.md', true]]);
    const todo = readFileSync(join(dir, '.patternflow-ai-factory/docs/20-tasks/TODO.md'), 'utf8');
    assert.match(todo, /## \[T-001\] Sign-in page/);
    assert.ok(todo.includes(EN_TASK), 'the English entry is untouched');
    assert.equal(readFileSync(join(dir, '.patternflow-ai-factory/i18n/originals/TODO/T-001.md'), 'utf8').trimEnd(), PT_TASK);
    assert.match(readFileSync(join(dir, '.patternflow-ai-factory/docs/00-product/PRODUCT-VISION.md'), 'utf8'), /online shop for small merchants/);
    assert.ok(existsSync(join(dir, '.patternflow-ai-factory/i18n/originals/.patternflow-ai-factory/docs/00-product/PRODUCT-VISION.md')));
    assert.deepEqual(untranslated(dir, cfg), []);
    // the CLI agrees, and doctor reports the module
    const check = spawnSync(process.execPath, [join(root, 'bin', 'patternflow.mjs'), 'translate', '--check', '--project', dir], { encoding: 'utf8', cwd: dir });
    assert.equal(check.status, 0, check.stdout + check.stderr);
    assert.match(ops.doctor(dir).checks.find((c) => /translation/.test(c.name)).name, /pt-BR in, English to the agents, condensed/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the driver does not start while the owner text is not in English', async () => {
  const { makeSandbox, runDriver, claudeCalls } = await import('../engine/lib/test/sandbox.mjs');
  const s = makeSandbox({ todo: `# TODO\n\n${PT_TASK}\n` });
  try {
    const cfgPath = join(s.fe.work, '.patternflow-ai-factory', 'factory.config.json');
    const fc = JSON.parse(readFileSync(cfgPath, 'utf8'));
    fc.i18n = { language: 'pt-BR' };
    writeFileSync(cfgPath, JSON.stringify(fc, null, 2));
    const r = runDriver(s, ['--once']);
    assert.equal(r.code, 2, r.out);
    assert.match(r.out, /not in English yet: T-001\. Run `patternflow translate`/);
    assert.equal(claudeCalls(s), 0, 'no session was started');
    // warn instead of stop: the run goes on
    fc.i18n.onUntranslated = 'warn';
    writeFileSync(cfgPath, JSON.stringify(fc, null, 2));
    mkdirSync(join(s.fe.work, '.patternflow-ai-factory', 'loop', 'state'), { recursive: true });
    assert.match(runDriver(s, ['--once']).out, /warning: not in English yet: T-001/);
  } finally {
    rmSync(s.dir, { recursive: true, force: true });
  }
});
