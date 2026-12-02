// @ts-check
// Human-gate files of the decision modules (.patternflow-ai-factory/loop/gates): the driver
// writes the report <TASK>.<kind>.md, the owner writes <TASK>.<kind>.answer.json, and the
// driver reads, validates and deletes both when the gate passes.
import { existsSync, mkdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const safe = (task) => String(task).replace(/[^A-Za-z0-9._-]/g, '_');

/**
 * Paths of a gate's report and answer.
 * @param {string} dir
 * @param {string} task
 * @param {string} kind
 */
export function gatePaths(dir, task, kind) {
  return {
    report: join(dir, `${safe(task)}.${kind}.md`),
    answer: join(dir, `${safe(task)}.${kind}.answer.json`),
  };
}

/**
 * Writes the gate report (overwrites an earlier report of the same task).
 * @param {string} dir
 * @param {string} task
 * @param {string} kind
 * @param {string} markdown
 */
export function writeGate(dir, task, kind, markdown) {
  mkdirSync(dir, { recursive: true });
  const paths = gatePaths(dir, task, kind);
  writeFileSync(paths.report, markdown.endsWith('\n') ? markdown : markdown + '\n');
  return paths;
}

/**
 * Reads the owner's answer. { missing: true } without a file; { error, stamp } with invalid
 * JSON; { answer, stamp } in the normal case. stamp changes when the file changes, so
 * the driver rejects the same invalid answer only once.
 * @param {string} dir
 * @param {string} task
 * @param {string} kind
 */
export function readGateAnswer(dir, task, kind) {
  const { answer } = gatePaths(dir, task, kind);
  if (!existsSync(answer)) return { missing: true };
  let stamp = null;
  try {
    const st = statSync(answer);
    stamp = `${st.mtimeMs}:${st.size}`;
  } catch {
    return { missing: true };
  }
  try {
    const text = readFileSync(answer, 'utf8').replace(/^﻿/, '');
    const parsed = JSON.parse(text);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
      return { error: 'answer is not a JSON object', stamp };
    return { answer: parsed, stamp };
  } catch (e) {
    return { error: `answer is not valid JSON: ${e.message}`, stamp };
  }
}

/**
 * Deletes the gate's report and answer; the durable record stays in the journal and the case.
 * @param {string} dir
 * @param {string} task
 * @param {string} kind
 */
export function closeGate(dir, task, kind) {
  for (const p of Object.values(gatePaths(dir, task, kind)))
    try {
      if (existsSync(p)) unlinkSync(p);
    } catch {
      /* best effort */
    }
}
