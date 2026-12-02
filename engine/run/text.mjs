// Text helpers of the driver: result blocks of a session, the first JSON object of a
// text, a directory listing. Pure; no driver state.
// pt-BR: Funções de texto do driver: os blocos de resultado de uma sessão, o primeiro objeto
// JSON de um texto, a listagem de um diretório. Puro; sem estado do driver.
import { readdirSync } from 'node:fs';
import { join, relative } from 'node:path';

// A fenced block (```TAG ... ```) of a session result, parsed as JSON; null when absent or invalid.
export function extractBlock(text, tag) {
  const m = new RegExp('```' + tag + '\\s*([\\s\\S]*?)```').exec(text || '');
  if (!m) return null;
  try {
    return JSON.parse(m[1]);
  } catch {
    return null;
  }
}

// Directory listing to a fixed depth, one path relative to base per line.
export function tree(root, depth, base = root) {
  const out = [];
  const walk = (dir, d) => {
    let ents = [];
    try {
      ents = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of ents.sort((a, b) => a.name.localeCompare(b.name))) {
      const p = join(dir, e.name);
      out.push(
        relative(base, p).replace(/\\/g, '/') + (e.isDirectory() ? '/' : '')
      );
      if (e.isDirectory() && d < depth) walk(p, d + 1);
    }
  };
  walk(root, 1);
  return out.join('\n') || 'none';
}

// First balanced {...} block of a session result, code fences stripped.
export function firstJsonObject(text) {
  const s = String(text || '').replace(/```[a-zA-Z]*/g, '');
  const start = s.indexOf('{');
  if (start < 0) return null;
  let depth = 0,
    inStr = false,
    esc = false;
  for (let i = start; i < s.length; i++) {
    const c = s[i];
    if (inStr) {
      if (esc) esc = false;
      else if (c === '\\') esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) {
      try {
        return JSON.parse(s.slice(start, i + 1));
      } catch {
        return null;
      }
    }
  }
  return null;
}
