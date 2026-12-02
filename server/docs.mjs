// The kit's documents, by topic, for the dashboard's Docs page and its per-page help.
// Served from the installed package, so they match the version that is running. Only the
// files listed here are served; links to anything else go to GitHub.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PACKAGE_DIR } from '../engine/lib/project.mjs';

export const REPO_URL = 'https://github.com/neimatos/patternflow';

// [id, title, English path, Portuguese path or null]
const TOPICS = [
  ['Getting started', [
    ['overview', 'Overview', 'README.md', 'README.pt-BR.md'],
    ['running', 'Running it', 'docs/running.md', 'docs/pt-BR/running.md'],
    ['faq', 'FAQ', 'docs/faq.md', 'docs/pt-BR/faq.md'],
    ['troubleshooting', 'Troubleshooting', 'docs/troubleshooting.md', 'docs/pt-BR/troubleshooting.md'],
  ]],
  ['How it works', [
    ['architecture', 'Architecture', 'docs/architecture.md', 'docs/pt-BR/architecture.md'],
    ['unattended', 'Unattended work', 'docs/unattended.md', 'docs/pt-BR/unattended.md'],
    ['prompts', 'Prompts and agent instructions', 'docs/prompts.md', 'docs/pt-BR/prompts.md'],
    ['languages', 'Languages', 'docs/languages.md', 'docs/pt-BR/languages.md'],
  ]],
  ['Setup', [
    ['configuration', 'Configuration', 'docs/configuration.md', 'docs/pt-BR/configuration.md'],
    ['ci', 'CI tiers', 'docs/ci.md', 'docs/pt-BR/ci.md'],
    ['signing', 'Commit signing', 'docs/signing.md', 'docs/pt-BR/signing.md'],
    ['providers', 'Providers and models', 'docs/providers.md', 'docs/pt-BR/providers.md'],
    ['security', 'Security', 'docs/security.md', 'docs/pt-BR/security.md'],
    ['stability', 'Stability and versions', 'docs/stability.md', 'docs/pt-BR/stability.md'],
  ]],
  ['Dashboard and API', [
    ['web-api', 'HTTP API', 'docs/web-api.md', 'docs/pt-BR/web-api.md'],
    ['server', 'Server folder', 'server/README.md', null],
  ]],
  ['Protocols', [
    ['lanes', 'Lanes', 'template/docs/50-standards/LANES.md', null],
    ['unattended-l3', 'Unattended protocol (L3)', 'template/docs/50-standards/UNATTENDED-L3.md', null],
    ['event-schema', 'Event schema', 'template/docs/50-standards/EVENT-SCHEMA.md', null],
    ['control-protocol', 'Control protocol', 'template/docs/50-standards/CONTROL-PROTOCOL.md', null],
  ]],
  ['Kit folders', [
    ['engine', 'Engine', 'engine/README.md', null],
    ['bin', 'Command line', 'bin/README.md', null],
    ['skills', 'Skills', 'skills/README.md', null],
    ['template', 'Project template', 'template/README.md', null],
    ['packs', 'Block packs', 'packs/README.md', null],
  ]],
  ['Project', [
    ['contributing', 'Contributing', 'CONTRIBUTING.md', 'docs/pt-BR/CONTRIBUTING.md'],
    ['code-of-conduct', 'Code of conduct', 'CODE_OF_CONDUCT.md', 'docs/pt-BR/CODE_OF_CONDUCT.md'],
    ['security-policy', 'Security policy', 'SECURITY.md', null],
    ['releasing', 'Releasing', 'docs/releasing.md', 'docs/pt-BR/releasing.md'],
    ['changelog', 'Changelog', 'CHANGELOG.md', null],
  ]],
];

// The documents each dashboard page's ? opens, most relevant first.
export const HELP = {
  projects: ['overview', 'running', 'web-api'],
  box: ['packs', 'architecture', 'configuration'],
  runs: ['unattended', 'architecture', 'troubleshooting'],
  timing: ['unattended', 'event-schema'],
  live: ['event-schema', 'control-protocol', 'running'],
  sessions: ['providers', 'prompts'],
  tasks: ['unattended-l3', 'prompts', 'faq'],
  gates: ['unattended', 'lanes'],
  patterns: ['lanes', 'packs'],
  tools: ['security', 'event-schema'],
  docs: ['overview'],
};

const DOCS = new Map(TOPICS.flatMap(([, list]) => list.map(([id, title, en, pt]) => [id, { id, title, en, pt }])));

/** The catalogue the page shows: topics with their documents, and each page's help. */
export function docsCatalog() {
  return {
    repo: REPO_URL,
    topics: TOPICS.map(([topic, list]) => ({
      topic,
      docs: list
        .filter(([, , en]) => existsSync(join(PACKAGE_DIR, en)))
        .map(([id, title, en, pt]) => ({ id, title, en, pt: pt && existsSync(join(PACKAGE_DIR, pt)) ? pt : null })),
    })),
    help: HELP,
  };
}

/**
 * One document's Markdown, in the language asked for when it exists (else English).
 *
 * @param {string} id
 * @param {string} [lang] - 'pt-BR' or anything else for English
 * @returns {{ id: string, title: string, lang: string, path: string, markdown: string, url: string } | null}
 */
export function readDoc(id, lang) {
  const d = DOCS.get(id);
  if (!d) return null;
  const pt = lang === 'pt-BR' && d.pt && existsSync(join(PACKAGE_DIR, d.pt));
  const path = pt ? d.pt : d.en;
  const file = join(PACKAGE_DIR, path);
  if (!existsSync(file)) return null;
  return { id, title: d.title, lang: pt ? 'pt-BR' : 'en', path, markdown: readFileSync(file, 'utf8'), url: `${REPO_URL}/blob/main/${path}` };
}

/** Images the documents show: docs/images/<name>, by a strict name. */
export function docImage(name) {
  if (!/^[\w-]+\.(png|svg)$/.test(name)) return null;
  const file = join(PACKAGE_DIR, 'docs', 'images', name);
  if (!existsSync(file)) return null;
  return { body: readFileSync(file), type: name.endsWith('.svg') ? 'image/svg+xml' : 'image/png' };
}
