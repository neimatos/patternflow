// Agent definitions: the source of truth is .patternflow-ai-factory/agents/*.md; the copy
// Claude Code loads is .claude/agents/*.md, written for this machine with every kit path
// made absolute, so an agent never has to look for a file it was told about. The copy is
// machine-specific: it is not tracked by git (`init` ignores it) and is rewritten by
// `patternflow sync-agents` and at the start of every run. No dependencies.
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const KIT_DIRNAME = '.patternflow-ai-factory';
const posix = (p) => String(p).replace(/\\/g, '/').replace(/\/+$/, '');

/**
 * The text with every project-relative kit path (`.patternflow-ai-factory/...`,
 * `.claude/...`) made absolute under the root. Paths already absolute, URLs and names
 * inside other words are left alone.
 */
export function absolutePaths(text, root) {
  const r = posix(root);
  return String(text).replace(/(^|[\s`'"(\[,:])\.\/?(\.?)(patternflow-ai-factory|claude)\//gm, (m, pre, dot, dir) => `${pre}${r}/.${dir}/`);
}

/** Frontmatter check of an agent definition: null when valid, else the problem. */
export function agentIssues(body, file) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(body);
  if (!m) return 'no frontmatter block';
  const field = (k) => new RegExp(`^${k}:\\s*(.+)$`, 'm').exec(m[1])?.[1]?.trim();
  const name = field('name');
  if (!name) return 'frontmatter has no name';
  if (name !== file.replace(/\.md$/, '')) return `name "${name}" does not match the file name`;
  if (!field('description')) return 'frontmatter has no description';
  return null;
}

/**
 * Writes .claude/agents from .patternflow-ai-factory/agents (never the reverse), with
 * absolute paths for this root. Strays in .claude/agents are reported, and removed only
 * with `prune`.
 */
export function syncAgents(root, { check = false, prune = false } = {}) {
  const src = join(root, KIT_DIRNAME, 'agents');
  const dest = join(root, '.claude', 'agents');
  const out = { copied: [], unchanged: [], strays: [], removed: [], invalid: [] };
  if (!existsSync(src)) return out;
  const names = readdirSync(src).filter((f) => f.endsWith('.md') && f !== '_TEMPLATE.md');
  for (const f of names) {
    const raw = readFileSync(join(src, f), 'utf8');
    const issue = agentIssues(raw, f);
    if (issue) {
      out.invalid.push(`${f}: ${issue}`);
      continue;
    }
    const body = absolutePaths(raw, root);
    const to = join(dest, f);
    if (existsSync(to) && readFileSync(to, 'utf8') === body) out.unchanged.push(f);
    else {
      if (!check) {
        mkdirSync(dest, { recursive: true });
        writeFileSync(to, body);
      }
      out.copied.push(f);
    }
  }
  if (existsSync(dest))
    for (const f of readdirSync(dest).filter((x) => x.endsWith('.md')))
      if (!names.includes(f)) {
        if (prune && !check) {
          rmSync(join(dest, f));
          out.removed.push(f);
        } else out.strays.push(f);
      }
  return out;
}

const PATHISH = /`([^`\s]+\/[^`\s]*)`/g;

/**
 * Project file paths written relative in a text (a plan, a spec, an active file): backticked
 * paths that exist under one of the roots but are not absolute.
 *
 * @param {string} text
 * @param {string[]} roots - absolute repository roots
 * @returns {string[]}
 */
export function relativeRefs(text, roots) {
  const out = new Set();
  for (const m of String(text).matchAll(PATHISH)) {
    const p = m[1].replace(/[#:].*$/, '').replace(/[),.;]+$/, '');
    if (!p || p.startsWith('/') || /^[a-z]+:\/\//i.test(p) || p.includes('*') || p.includes('<') || p.includes('{')) continue;
    const clean = p.replace(/^\.\//, '');
    if (roots.some((r) => r && existsSync(join(r, clean)))) out.add(p);
  }
  return [...out];
}
