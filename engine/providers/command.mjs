// Command provider: any coding CLI that takes the prompt on stdin and runs without
// asking questions (Codex CLI, Gemini CLI, opencode, aider, a local model wrapper...).
//
//   "provider": {
//     "id": "command",
//     "name": "Codex CLI",
//     "command": ["codex", "exec", "--model", "{model}", "-"],
//     "resume":  ["codex", "exec", "resume", "{session}", "-"],     optional
//     "output": "text",                                             or "json"
//     "fields": { "result": "result", "sessionId": "session_id", "cost": "total_cost_usd",
//                 "tokensIn": "usage.input_tokens", "tokensOut": "usage.output_tokens", "error": "is_error" },
//     "models": { "strong": "...", "balanced": "...", "fast": "..." },
//     "usageLimit": "rate limit|quota",                             optional regular expression
//     "subagents": false                                            the CLI has no sub-agents
//   }
//
// Placeholders in command and resume: {model}, {effort}, {session}, {budget}. An argument
// that is only a placeholder with no value is dropped, with the flag right before it.
//
// What this provider cannot do: hooks. The driver makes up for it after each session
// (read-only kit restored, pushes reported); the read scope of a task is a prompt rule only.
import { USAGE_LIMIT, pick, resolveModel, shellArg } from './shared.mjs';

const DEFAULT_FIELDS = {
  result: 'result',
  sessionId: 'session_id',
  cost: 'total_cost_usd',
  tokensIn: 'usage.input_tokens',
  tokensOut: 'usage.output_tokens',
  error: 'is_error',
};
const ONLY = /^\{(model|effort|session|budget)\}$/;

/** Fills the placeholders; an empty one drops its argument and the flag before it. */
export function fillArgs(template, values) {
  const out = [];
  for (const a of template) {
    const only = ONLY.exec(a);
    if (only && (values[only[1]] === undefined || values[only[1]] === null || values[only[1]] === '')) {
      if (out.length && out[out.length - 1].startsWith('-')) out.pop();
      continue;
    }
    out.push(a.replace(/\{(model|effort|session|budget)\}/g, (_, k) => String(values[k] ?? '')));
  }
  return out;
}

/** The last JSON object of a text: the whole of it, or its last line that parses. */
function lastJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    /* maybe JSON lines */
  }
  const lines = String(text).split(/\r?\n/).filter((l) => l.trim().startsWith('{'));
  for (let i = lines.length - 1; i >= 0; i--) {
    try {
      return JSON.parse(lines[i]);
    } catch {
      /* next */
    }
  }
  return null;
}

export function commandProvider(p) {
  const models = { ...(p.models || {}) };
  const fields = { ...DEFAULT_FIELDS, ...(p.fields || {}) };
  const usageLimit = p.usageLimit ? new RegExp(p.usageLimit, 'i') : USAGE_LIMIT;
  const json = p.output === 'json';
  return {
    id: 'command',
    name: p.name || p.command[0],
    bin: p.command[0],
    capabilities: {
      hooks: false,
      resume: Array.isArray(p.resume),
      sessionId: false,
      budget: p.command.some((a) => a.includes('{budget}')),
      effort: p.command.some((a) => a.includes('{effort}')),
      subagents: p.subagents === true,
      transcripts: false,
      cost: json && !!fields.cost,
    },
    model: (name) => resolveModel(name, models),
    invocation({ promptText, model, effort, resume, budgetUsd }) {
      const template = resume && p.resume ? p.resume : p.command;
      const args = fillArgs(template, { model: this.model(model), effort: effort === 'ultracode' ? 'max' : effort, session: resume, budget: budgetUsd });
      return { command: args.map(shellArg).join(' '), stdin: promptText };
    },
    parse({ stdout }) {
      const obj = json ? lastJson(stdout) : null;
      const num = (path) => Number(pick(obj, path)) || 0;
      const result = obj ? pick(obj, fields.result) : undefined;
      return {
        json: obj,
        result: typeof result === 'string' ? result : stdout,
        sessionId: obj ? (pick(obj, fields.sessionId) ?? null) : null,
        costTotal: obj ? num(fields.cost) : 0,
        tokensIn: obj ? num(fields.tokensIn) : 0,
        tokensOut: obj ? num(fields.tokensOut) : 0,
        isError: obj ? !!pick(obj, fields.error) : false,
        subtype: '',
      };
    },
    classify({ parsed, code, stdout, stderr }) {
      const isError = parsed.isError || code !== 0;
      return { capHit: false, isError, usageLimited: isError && usageLimit.test(`${stderr}\n${stdout}`) };
    },
    sessionSettings: null,
  };
}
