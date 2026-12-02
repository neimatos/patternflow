#!/usr/bin/env node
// @ts-check
// Owner's answer to a pending lane gate, given in the chat of the session that orchestrates
// the loop in the cloud: writes gates/<TASK>.lane.answer.json in the format the driver validates.
// "confirmed" keeps the Sr. PE's lane; an explicit lane requires the owner's reasoning.
//
// Usage:  node .patternflow-ai-factory/loop/gate-answer.mjs <T-ID> confirmed
//       node .patternflow-ai-factory/loop/gate-answer.mjs <T-ID> <mechanical|pattern|novel> --reasoning "<text>"
//       node .patternflow-ai-factory/loop/gate-answer.mjs <T-ID> <lane> --reasoning -     (text via stdin)
// Options of the PR-per-subtask mode (saved in the task state, they apply to the following runs):
//       --pr-per-subtask              each subtask becomes its own PR; the run stops until the merge
//       --subtasks <file.json>        replaces the plan's subtasks ([{ id?, scope }] or strings)
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { dataDir } from './lib/project.mjs';
import { gatePaths } from './decisions/gate.mjs';
import { answerTemplate } from './decisions/lane-router.mjs';
import { normalizeSubtasks } from './lib/subtasks.mjs';

const LANES = ['mechanical', 'pattern', 'novel'];
const here = dataDir();
const argv = process.argv.slice(2);
const prPerSubtask = argv.includes('--pr-per-subtask');
const subIdx = argv.indexOf('--subtasks');
const subtasksFile = subIdx >= 0 ? argv[subIdx + 1] : null;
const [task, choice, ...rest] = argv.filter(
  (a, i) => a !== '--pr-per-subtask' && (subIdx < 0 || (i !== subIdx && i !== subIdx + 1))
);
const fail = (msg) => {
  console.error(`gate-answer: ${msg}`);
  process.exit(2);
};

if (!task || !choice)
  fail('usage: patternflow gate-answer <T-ID> confirmed | <mechanical|pattern|novel> --reasoning "<text>"|-');
const paths = gatePaths(join(here, 'gates'), task, 'lane');
if (!existsSync(paths.report)) fail(`no pending lane gate for ${task} (${paths.report} not found)`);

const statePath = join(here, 'state', 'state.json');
const state = existsSync(statePath) ? JSON.parse(readFileSync(statePath, 'utf8')) : null;
const gate = state?.tasks?.[task]?.gate ?? null;
const proposed = gate?.proposal?.lane || 'novel';

let lane;
let reasoning;
if (/^confirm(ed)?$/i.test(choice)) {
  lane = proposed;
  reasoning = 'Confirmed by the owner at the lane gate';
} else {
  lane = choice.toLowerCase();
  if (!LANES.includes(lane)) fail(`lane must be confirmed or one of ${LANES.join(', ')}`);
  const at = rest.indexOf('--reasoning');
  const raw = at >= 0 ? rest[at + 1] : undefined;
  reasoning = (raw === '-' ? readFileSync(0, 'utf8') : raw || '').trim();
  if (!reasoning) fail('--reasoning is required when the owner picks the lane');
}

writeFileSync(
  paths.answer,
  JSON.stringify({ ...answerTemplate(task, lane), task, lane, reasoning }, null, 2) + '\n'
);
if (prPerSubtask || subtasksFile) {
  const t = state?.tasks?.[task];
  if (!t?.plan) fail(`no saved plan for ${task} in ${statePath}`);
  if (subtasksFile) {
    let list;
    try {
      list = JSON.parse(readFileSync(subtasksFile, 'utf8'));
    } catch (e) {
      fail(`--subtasks: ${e.message}`);
    }
    if (!Array.isArray(list) || !list.length) fail('--subtasks must be a non-empty JSON array');
    t.plan.subtasks = normalizeSubtasks(task, list);
  }
  if (prPerSubtask) t.prPerSubtask = true;
  writeFileSync(statePath, JSON.stringify(state, null, 2));
  console.log(
    `gate-answer: ${task}${prPerSubtask ? ' one PR per subtask' : ''}${subtasksFile ? `, ${t.plan.subtasks.length} subtasks` : ''}`
  );
}
console.log(`gate-answer: ${task} -> ${lane}${lane === proposed ? '' : ` (Sr. PE proposed ${proposed})`}; rerun the loop to continue`);
