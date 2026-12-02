// @ts-check
// Shared client of the decision modules (.patternflow-ai-factory/loop/decisions): reads the TypeSafe
// key from process.env or loop/.env without exporting it, imports the SDK on demand and
// classifies failures so the driver keeps its previous behaviour.
import { existsSync, readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { join } from 'node:path';
import { dataDir } from '../lib/project.mjs';

export const ENV_FILE = join(dataDir(), '.env');
let cached = null;

/**
 * API key: process.env first, then the loop's .env file (never copied
 * to process.env, so it does not reach the Claude sessions the driver starts).
 * @param {string} [envFile]
 * @returns {string|null}
 */
export function readApiKey(envFile = ENV_FILE) {
  const fromEnv = process.env.TYPESAFE_API_KEY?.trim();
  if (fromEnv) return fromEnv;
  try {
    return existsSync(envFile)
      ? parseEnv(readFileSync(envFile, 'utf8')).TYPESAFE_API_KEY?.trim() || null
      : null;
  } catch {
    return null;
  }
}

/**
 * Availability without an API call: key found and SDK importable.
 * @param {{ apiKey?: string, envFile?: string }} [overrides]
 */
export async function decisionsAvailable(overrides = {}) {
  const key = overrides.apiKey !== undefined ? overrides.apiKey : readApiKey(overrides.envFile);
  if (!key) return { ok: false, reason: 'no-key' };
  try {
    await import('@typesafe-ai/sdk');
    return { ok: true };
  } catch {
    return { ok: false, reason: 'sdk-missing' };
  }
}

/**
 * TypeSafe client (cached when no fetch is injected). Returns { client, sdk }
 * or { error: 'no-key' | 'sdk-missing' }.
 * @param {{ model?: string, timeoutMs?: number, maxRetries?: number }} [config]
 * @param {{ apiKey?: string, envFile?: string, fetch?: Function }} [overrides]
 */
export async function getClient(config = {}, overrides = {}) {
  const injected = !!(overrides.fetch || overrides.apiKey !== undefined || overrides.envFile);
  if (cached && !injected) return cached;
  const apiKey = overrides.apiKey !== undefined ? overrides.apiKey : readApiKey(overrides.envFile);
  if (!apiKey) return { error: 'no-key' };
  let sdk;
  try {
    sdk = await import('@typesafe-ai/sdk');
  } catch {
    return { error: 'sdk-missing' };
  }
  let client;
  try {
    client = new sdk.TypeSafeClient({
      apiKey,
      defaultModel: config.model || 'jev-1.13.0',
      timeout: config.timeoutMs ?? 20000,
      retry: { maxRetries: config.maxRetries ?? 2 },
      logLevel: 'off',
      ...(overrides.fetch ? { fetch: /** @type {any} */ (overrides.fetch) } : {}),
    });
  } catch {
    return { error: 'invalid-request' };
  }
  const made = { client, sdk };
  if (!injected) cached = made;
  return made;
}

/**
 * Question builders of the SDK (choice, noul, score) or null without key/SDK.
 * @param {object} [config]
 * @param {object} [overrides]
 */
export async function builders(config = {}, overrides = {}) {
  const c = await getClient(config, overrides);
  if ('error' in c) return { error: c.error };
  const { choice, noul, score } = c.sdk;
  return { choice, noul, score };
}

/**
 * One systemOne call with a total cap; never throws. Checks that every question
 * sent came back with an answer of the right type (otherwise invalid-request).
 * @param {{ state: any, questions: Record<string, { type: string }> }} req
 * @param {{ model?: string, timeoutMs?: number, maxRetries?: number, totalTimeoutMs?: number }} [config]
 * @param {object} [overrides]
 */
export async function ask({ state, questions }, config = {}, overrides = {}) {
  const c = await getClient(config, overrides);
  if ('error' in c) return { ok: false, reason: c.error };
  const started = Date.now();
  try {
    const r = await c.client.systemOne(
      { state, questions },
      { signal: AbortSignal.timeout(config.totalTimeoutMs ?? 60000) }
    );
    const answers = r?.answers || {};
    const bad = Object.entries(questions)
      .filter(([id, q]) => !answers[id] || answers[id].type !== q.type)
      .map(([id]) => id);
    if (bad.length)
      return {
        ok: false,
        reason: 'invalid-request',
        status: null,
        detail: `answers missing or mistyped: ${bad.slice(0, 8).join(', ')}${bad.length > 8 ? ` (+${bad.length - 8})` : ''}`,
      };
    return { ok: true, answers, model: r.model, usage: r.usage, ms: Date.now() - started };
  } catch (e) {
    const { APIError, APITimeoutError, APIConnectionError, APIUserAbortError } = c.sdk;
    // APITimeoutError inherits from APIConnectionError: the order of the checks matters.
    const reason =
      e instanceof APITimeoutError || e instanceof APIUserAbortError
        ? 'timeout'
        : e instanceof APIConnectionError
          ? 'connection'
          : e instanceof APIError
            ? 'api-error'
            : 'invalid-request';
    return {
      ok: false,
      reason,
      status: e?.status ?? null,
      detail: String(e?.message || e).slice(0, 200),
    };
  }
}
