#!/usr/bin/env node
// Live smoke test of the decision module: one real question to the lane-router API with
// the key in TYPESAFE_API_KEY. Not part of `npm test` (it spends an API call); run it by
// hand or from the manual CI workflow. Exit 0 when the API answers, 1 otherwise.
import { decisionsAvailable } from '../engine/decisions/client.mjs';
import * as laneRouter from '../engine/decisions/lane-router.mjs';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const template = JSON.parse(readFileSync(fileURLToPath(new URL('../template/loop.config.json', import.meta.url)), 'utf8'));
const config = { ...template.decisions.laneRouter, enabled: true };

const available = await decisionsAvailable();
if (!available.ok) {
  console.error(`decision module unavailable: ${available.reason === 'no-key' ? 'TYPESAFE_API_KEY is not set' : 'the optional @typesafe-ai/sdk is not installed (npm install)'}`);
  process.exit(1);
}
const events = [];
const r = await laneRouter.ping({ config, emit: (kind, payload) => events.push({ kind, payload }) });
if (!r.ok) {
  console.error(`lane-router ping failed: ${r.reason}${r.status ? ` (HTTP ${r.status})` : ''}${r.detail ? `: ${String(r.detail).slice(0, 300)}` : ''}`);
  process.exit(1);
}
console.log(`lane-router ping ok: model ${r.model}, ${r.ms} ms, answer ${r.answer}`);
