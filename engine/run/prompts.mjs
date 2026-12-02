// Prompt templates of the driver. A prompt is a Markdown file with {{placeholders}};
// every prompt except a fragment starts with _conventions.md. The first directory that
// has the file wins, so a project overrides a prompt by placing one of the same name.
// pt-BR: Templates de prompt do driver. Um prompt é um arquivo Markdown com {{placeholders}};
// todo prompt, menos um fragmento, começa com _conventions.md. Vale o primeiro diretório
// que tem o arquivo, então um projeto substitui um prompt criando outro de mesmo nome.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/** @param {{ dirs: string[] }} opts - directories, first match wins (project, then engine) */
export function promptLoader({ dirs }) {
  const file = (name) => {
    for (const d of dirs) {
      const p = join(d, `${name}.md`);
      if (existsSync(p)) return p;
    }
    return join(dirs[dirs.length - 1], `${name}.md`);
  };
  const fill = (text, vars = {}) => {
    let t = text;
    for (const [k, v] of Object.entries(vars)) t = t.replaceAll(`{{${k}}}`, String(v ?? ''));
    return t;
  };
  const conventions = () => readFileSync(file('_conventions'), 'utf8');
  return {
    file,
    fill,
    /** A whole prompt: the conventions, then the template. */
    prompt: (name, vars) => fill((name === '_conventions' ? '' : conventions() + '\n') + readFileSync(file(name), 'utf8'), vars),
    /** A template appended to another prompt: no conventions header. */
    fragment: (name, vars) => fill(readFileSync(file(name), 'utf8'), vars),
  };
}
