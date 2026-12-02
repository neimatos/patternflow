// The project's stack: factory.config.json `stack`, one entry per side. PatternFlow sets
// none: a side starts as null (not chosen yet), the owner chooses it, and the agents read
// it. "none" means the project has no such side (a backend-only project, for example).
// SUGGESTED_STACK is only offered to the owner; it is never written into a project unasked.

export const STACK_SIDES = ['frontend', 'backend'];
// Fields a chosen side may carry; language and framework are required.
export const STACK_FIELDS = {
  frontend: ['language', 'framework', 'build'],
  backend: ['language', 'framework', 'orm', 'database'],
};

export const SUGGESTED_STACK = {
  frontend: { language: 'TypeScript', framework: 'React', build: 'Vite' },
  backend: { language: 'TypeScript', framework: 'NestJS', orm: 'Prisma', database: 'PostgreSQL' },
};

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const text = (v) => typeof v === 'string' && v.trim() !== '';

/** Problems of a `stack` value; an empty list means valid (unchosen sides are valid). */
export function stackIssues(stack) {
  if (stack === undefined || stack === null) return [];
  if (!isObj(stack)) return ['stack must be an object with frontend and backend'];
  const out = [];
  for (const k of Object.keys(stack)) if (!STACK_SIDES.includes(k)) out.push(`stack.${k}: unknown side (${STACK_SIDES.join(', ')})`);
  for (const side of STACK_SIDES) {
    const v = stack[side];
    if (v === undefined || v === null || v === 'none') continue;
    if (!isObj(v)) {
      out.push(`stack.${side}: must be null, "none" or an object`);
      continue;
    }
    for (const f of ['language', 'framework']) if (!text(v[f])) out.push(`stack.${side}.${f}: required once the side is chosen`);
    for (const [f, val] of Object.entries(v)) {
      if (!STACK_FIELDS[side].includes(f)) out.push(`stack.${side}.${f}: unknown field (${STACK_FIELDS[side].join(', ')})`);
      else if (!text(val)) out.push(`stack.${side}.${f}: must be text`);
    }
  }
  return out;
}

/** Sides still to choose, and the chosen ones. */
export function stackState(stack) {
  const s = isObj(stack) ? stack : {};
  const pending = STACK_SIDES.filter((side) => s[side] === undefined || s[side] === null);
  const chosen = Object.fromEntries(STACK_SIDES.filter((side) => !pending.includes(side)).map((side) => [side, s[side]]));
  return { pending, chosen };
}

/** One line for people: "React, TypeScript, Vite". */
export const describeSide = (v) =>
  v === 'none' ? 'none' : isObj(v) ? [v.framework, v.language, v.build, v.orm, v.database].filter(Boolean).join(', ') : 'not chosen';
