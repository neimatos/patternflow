// Translation module (docs/languages.md): the owner writes in their language, the agents
// read English. Text is translated once, optionally condensed, checked, and stored next to
// its original; sessions only ever see the English version.
//
// Factory config:
//   "i18n": {
//     "language": "pt-BR",              the owner's language; null or absent: off
//     "condense": true,                 also remove verbosity while translating
//     "files": [".patternflow-ai-factory/docs/00-product"],   owner documents translated whole
//     "outputs": ["gate", "journal"],   what is copied back into the owner's language
//     "glossary": ".patternflow-ai-factory/i18n/glossary.md", terms never translated, one per line
//     "onUntranslated": "stop"          the driver stops (or "warn") while text is left
//   }
//
// No dependencies. The model call is passed in (`run`), so the CLI and the driver use
// the project's provider, and the tests use a stand-in.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';

export const I18N_DIR = '.patternflow-ai-factory/i18n';
export const OUTPUTS = ['gate', 'journal'];
export const TODO_PATH = '.patternflow-ai-factory/docs/20-tasks/TODO.md';
const sha = (s) => createHash('sha256').update(String(s)).digest('hex').slice(0, 16);
const posix = (p) => String(p).replace(/\\/g, '/');

/** The i18n settings of a factory config, with defaults; null when off. */
export function i18nConfig(factory = {}) {
  const c = factory.i18n;
  if (!c || !c.language || /^en(-|$)/i.test(c.language)) return null;
  return {
    language: c.language,
    condense: c.condense !== false,
    files: Array.isArray(c.files) ? c.files : ['.patternflow-ai-factory/docs/00-product'],
    outputs: Array.isArray(c.outputs) ? c.outputs.filter((o) => OUTPUTS.includes(o)) : [],
    glossary: c.glossary || `${I18N_DIR}/glossary.md`,
    onUntranslated: c.onUntranslated === 'warn' ? 'warn' : 'stop',
  };
}

/** Problems of the i18n setting; an empty list means valid. */
export function i18nIssues(c) {
  if (c === undefined || c === null) return [];
  if (typeof c !== 'object' || Array.isArray(c)) return ['i18n must be an object'];
  const out = [];
  if (c.language !== null && c.language !== undefined && !/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(c.language))
    out.push('i18n.language must be a language tag such as "pt-BR", "es" or "ja"');
  if (c.condense !== undefined && typeof c.condense !== 'boolean') out.push('i18n.condense must be true or false');
  if (c.outputs !== undefined && (!Array.isArray(c.outputs) || c.outputs.some((o) => !OUTPUTS.includes(o))))
    out.push(`i18n.outputs must list some of ${OUTPUTS.join(', ')}`);
  if (c.files !== undefined && (!Array.isArray(c.files) || c.files.some((f) => typeof f !== 'string')))
    out.push('i18n.files must be a list of paths');
  if (c.onUntranslated !== undefined && !['stop', 'warn'].includes(c.onUntranslated)) out.push('i18n.onUntranslated must be stop or warn');
  return out;
}

// ---- Is it English? ---------------------------------------------------------------
// Function words are the most reliable signal in short texts. Code, paths, URLs and
// identifiers are removed first: they are English-looking whatever the prose is.
const EN = new Set(
  ('the a an and or but if then of to in on at by for with from as is are was were be been being it its this that these those ' +
    'not no do does did has have had will would can could should must may might shall all any each every when where which who what ' +
    'how than there their they them we you your our he she his her i me my us into out up down over under after before about ' +
    'only also just more most other some such same so very too both either neither while until because through without within').split(' ')
);
const strip = (t) =>
  String(t)
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`[^`]*`/g, ' ')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/\S*[/\\]\S*/g, ' ')
    .replace(/\[[A-Z]+-[\w-]+\]/g, ' ')
    .replace(/[#*_>|-]/g, ' ');

/** True when the prose of a text is English (or too short to tell). */
export function isEnglish(text) {
  const prose = strip(text);
  const letters = prose.match(/\p{L}/gu) || [];
  if (letters.length < 25) return true;
  const ascii = letters.filter((c) => /[A-Za-z]/.test(c)).length;
  if (ascii / letters.length < 0.85) return false; // another script, or many accented letters
  const words = prose.toLowerCase().match(/\p{L}+/gu) || [];
  if (words.length < 6) return true;
  const en = words.filter((w) => EN.has(w)).length;
  return en / words.length >= 0.12;
}

// ---- Masking: code and identifiers never go through the model ----------------------
const MASK = /```[\s\S]*?```|`[^`\n]+`|https?:\/\/[^\s)]+|\[[A-Z]+-[\w-]+\]/g;
export function mask(text) {
  const parts = [];
  const masked = String(text).replace(MASK, (m) => {
    parts.push(m);
    return `⟦${parts.length - 1}⟧`;
  });
  return { masked, parts };
}
export function unmask(text, parts) {
  return String(text).replace(/⟦(\d+)⟧/g, (m, i) => (parts[Number(i)] !== undefined ? parts[Number(i)] : m));
}

/**
 * What the result must keep from the original: every masked part exactly once, every
 * number (digits only, so 1,5 and 1.5 match), every glossary term.
 * @returns {string[]} what is missing; empty when nothing is
 */
export function missingFacts(original, maskedResult, parts, glossary = []) {
  const out = [];
  parts.forEach((p, i) => {
    const n = (maskedResult.match(new RegExp(`⟦${i}⟧`, 'g')) || []).length;
    if (n !== 1) out.push(`${p.slice(0, 40)} (${n ? 'repeated' : 'dropped'})`);
  });
  const digits = (t) => new Set((strip(t.replace(/⟦\d+⟧/g, ' ')).match(/\d+/g) || []).map((d) => d.replace(/^0+(?=\d)/, '')));
  const kept = digits(maskedResult);
  for (const d of digits(mask(original).masked)) if (!kept.has(d)) out.push(`number ${d}`);
  for (const g of glossary) if (original.includes(g) && !maskedResult.includes(g)) out.push(`term ${g}`);
  return out;
}

/** Terms never translated: one per line in the glossary file; # starts a comment. */
export function readGlossary(root, cfg) {
  const p = resolve(root, cfg.glossary);
  if (!existsSync(p)) return [];
  return readFileSync(p, 'utf8')
    .split(/\r?\n/)
    .map((l) => l.replace(/#.*/, '').replace(/^[-*]\s*/, '').trim())
    .filter(Boolean);
}

/** The prompt of one translation. */
export function translationPrompt({ text, language, condense, glossary, toEnglish = true }) {
  const target = toEnglish ? 'English' : language;
  const source = toEnglish ? language : 'English';
  return [
    `Translate the text between <text> and </text> from ${source} into ${target}${condense ? ', and make it concise' : ''}.`,
    '',
    'Rules:',
    '- Keep every requirement, condition, constraint, number, name, date, amount and acceptance criterion.',
    condense ? '- Concise: drop filler, repetition, politeness and hedging; prefer short sentences and lists. Never drop a fact.' : '- Keep the length and the level of detail.',
    '- Keep the Markdown structure: headings, lists, tables, bold.',
    '- Keep every placeholder like ⟦0⟧ exactly once, where it belongs. They stand for code, links and ids.',
    glossary.length ? `- Never translate these terms: ${glossary.join(', ')}.` : '- Do not translate product names, people, places or currencies.',
    toEnglish ? '- Technical terms in English stay in English.' : '- Technical terms of software development stay in English.',
    '',
    'Reply with only the result in a block:',
    '```TRANSLATION',
    '...',
    '```',
    '',
    '<text>',
    text,
    '</text>',
  ].join('\n');
}

const block = (reply) => /```TRANSLATION\s*\n([\s\S]*?)```/.exec(String(reply || ''))?.[1]?.replace(/\n$/, '') ?? null;

/**
 * Translates one text, condensing when asked, and checks it. On a missing fact it retries
 * without condensing; if that fails too it gives up and returns the original.
 * @param {{ text: string, language: string, condense: boolean, glossary: string[],
 *   run: (prompt: string) => Promise<string>, toEnglish?: boolean }} o
 * @returns {Promise<{ ok: boolean, text: string, condensed: boolean, missing: string[] }>}
 */
export async function translate({ text, language, condense, glossary = [], run, toEnglish = true }) {
  const { masked, parts } = mask(text);
  for (const c of condense ? [true, false] : [false]) {
    const reply = await run(translationPrompt({ text: masked, language, condense: c, glossary, toEnglish }));
    const got = block(reply);
    if (got === null) continue;
    const missing = missingFacts(text, got, parts, glossary);
    if (!missing.length) return { ok: true, text: unmask(got, parts), condensed: c, missing: [] };
    if (!c) return { ok: false, text, condensed: false, missing };
  }
  return { ok: false, text, condensed: false, missing: ['no translation block in the reply'] };
}

// ---- What the owner wrote: TODO sections and documents -------------------------------
/** TODO.md split into its preamble and one section per heading. */
export function todoSections(text) {
  const lines = String(text).split('\n');
  const out = [];
  let cur = { key: 'preamble', head: '', body: [] };
  for (const l of lines) {
    if (/^#{1,6}\s/.test(l)) {
      out.push(cur);
      const id = /\[([A-Z]+-[\w-]+)\]/.exec(l)?.[1];
      cur = { key: id || `section-${sha(l)}`, head: l, body: [l] };
    } else cur.body.push(l);
  }
  out.push(cur);
  return out.map((s) => ({ key: s.key, text: s.body.join('\n') }));
}

/** Markdown files of the configured owner documents (files or folders). */
export function ownerFiles(root, cfg) {
  const out = [];
  const walk = (p) => {
    if (!existsSync(p)) return;
    if (statSync(p).isDirectory()) for (const f of readdirSync(p).sort()) walk(join(p, f));
    else if (p.endsWith('.md')) out.push(p);
  };
  for (const f of cfg.files) walk(resolve(root, f));
  return out.map((p) => posix(relative(root, p)));
}

/** Everything the owner wrote that is not in English yet: [{ kind, key, path }]. */
export function untranslated(root, cfg) {
  const out = [];
  const todo = join(root, TODO_PATH);
  if (existsSync(todo))
    for (const s of todoSections(readFileSync(todo, 'utf8'))) if (!isEnglish(s.text)) out.push({ kind: 'todo', key: s.key, path: TODO_PATH });
  for (const f of ownerFiles(root, cfg)) if (!isEnglish(readFileSync(join(root, f), 'utf8'))) out.push({ kind: 'file', key: f, path: f });
  return out;
}

function keep(root, key, original) {
  const p = join(root, I18N_DIR, 'originals', `${key.replace(/[^\w./-]/g, '_')}${key.endsWith('.md') ? '' : '.md'}`);
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, original);
  return posix(relative(root, p));
}

/**
 * Translates, in place, every untranslated TODO section and owner document. The original
 * of each is kept under .patternflow-ai-factory/i18n/originals/. Nothing is committed: the owner
 * reviews the diff and commits it.
 * @returns {Promise<Array<{ key: string, path: string, ok: boolean, condensed: boolean,
 *   before: number, after: number, original: string|null, missing: string[] }>>}
 */
export async function translateProject(root, cfg, run) {
  const glossary = readGlossary(root, cfg);
  const report = [];
  const one = async (key, path, text) => {
    const r = await translate({ text, language: cfg.language, condense: cfg.condense, glossary, run });
    report.push({ key, path, ok: r.ok, condensed: r.condensed, before: text.length, after: r.text.length, original: r.ok ? keep(root, key, text) : null, missing: r.missing });
    return r;
  };
  const todo = join(root, TODO_PATH);
  if (existsSync(todo)) {
    const sections = todoSections(readFileSync(todo, 'utf8'));
    let changed = false;
    for (const s of sections) {
      if (isEnglish(s.text)) continue;
      const r = await one(`TODO/${s.key}`, TODO_PATH, s.text);
      if (r.ok) {
        s.text = r.text;
        changed = true;
      }
    }
    if (changed) writeFileSync(todo, sections.map((s) => s.text).join('\n'));
  }
  for (const f of ownerFiles(root, cfg)) {
    const text = readFileSync(join(root, f), 'utf8');
    if (isEnglish(text)) continue;
    const r = await one(f, f, text);
    if (r.ok) writeFileSync(join(root, f), r.text.endsWith('\n') ? r.text : `${r.text}\n`);
  }
  return report;
}

/** The original the owner wrote for a TODO task, or null. */
export function originalOf(root, taskId) {
  const p = join(root, I18N_DIR, 'originals', 'TODO', `${taskId}.md`);
  return existsSync(p) ? readFileSync(p, 'utf8') : null;
}

/** Where the owner-language copies of outputs go: never read by the agents. */
export const ownerDir = (root, cfg) => join(root, I18N_DIR, cfg.language);

/** A run journal in the owner's language: .patternflow-ai-factory/i18n/<lang>/journal/<run>.md. */
export async function journalInOwnerLanguage(root, cfg, runId, run) {
  const src = join(root, '.patternflow-ai-factory', 'loop', 'journal', `${runId}.md`);
  if (!existsSync(src)) throw new Error(`no journal ${runId}`);
  const r = await translate({ text: readFileSync(src, 'utf8'), language: cfg.language, condense: false, glossary: readGlossary(root, cfg), run, toEnglish: false });
  const out = join(ownerDir(root, cfg), 'journal', `${runId}.md`);
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, r.text.endsWith('\n') ? r.text : `${r.text}\n`);
  return posix(relative(root, out));
}

/** A gate report in the owner's language, next to the English one: <task>.lane.<lang>.md. */
export async function gateInOwnerLanguage(root, cfg, reportPath, run) {
  const r = await translate({ text: readFileSync(reportPath, 'utf8'), language: cfg.language, condense: false, glossary: readGlossary(root, cfg), run, toEnglish: false });
  const out = reportPath.replace(/\.md$/, `.${cfg.language}.md`);
  writeFileSync(out, r.text.endsWith('\n') ? r.text : `${r.text}\n`);
  return out;
}
