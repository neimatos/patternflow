// Ad hoc direct change of the L3 loop (--direct-change-adhoc, the driver):
// a small change not worth entering the TODO. The owner's request follows a fixed
// format; the driver passes the text to the task-orchestrator, which designates the agent that executes,
// and the task goes straight into DONE. No dependencies: the driver and the tests import it.

export const ADHOC_OPEN = 'exec --adhoc-task';
export const ADHOC_CLOSE = 'end exec;';
// A small change fits in little text; anything more is a backlog task.
export const ADHOC_MAX_CHARS = 4000;
export const ADHOC_MAX_REQUESTS = 5;

export const ADHOC_FORMAT = `exec --adhoc-task
<text of the change>
end exec;`;

/**
 * Reads the ad hoc requests from a text. Only the exact format counts: each request opens with the line
 * `exec --adhoc-task` and closes with `end exec;`; anything else outside the blocks,
 * a nested block, one without a closing line or an empty one is rejected.
 *
 * @param {string} text
 * @returns {{ ok: true, requests: string[] } | { ok: false, error: string }}
 */
export function parseAdhocRequests(text) {
  const lines = String(text ?? '').replace(/\r\n?/g, '\n').split('\n');
  const requests = [];
  let body = null;
  let openedAt = 0;
  for (let i = 0; i < lines.length; i++) {
    const mark = lines[i].trim();
    if (body === null) {
      if (mark === '') continue;
      if (mark !== ADHOC_OPEN)
        return { ok: false, error: `line ${i + 1}: text outside an "${ADHOC_OPEN}" ... "${ADHOC_CLOSE}" block` };
      body = [];
      openedAt = i + 1;
      continue;
    }
    if (mark === ADHOC_OPEN)
      return { ok: false, error: `line ${i + 1}: "${ADHOC_OPEN}" inside the block opened at line ${openedAt}` };
    if (mark !== ADHOC_CLOSE) {
      body.push(lines[i]);
      continue;
    }
    const change = body.join('\n').replace(/^\s*\n/, '').trimEnd();
    if (!change.trim())
      return { ok: false, error: `the block opened at line ${openedAt} has no text of the change` };
    if (change.length > ADHOC_MAX_CHARS)
      return {
        ok: false,
        error: `the block opened at line ${openedAt} has ${change.length} characters (max ${ADHOC_MAX_CHARS}); a change that big belongs in the backlog`,
      };
    requests.push(change);
    body = null;
  }
  if (body !== null)
    return { ok: false, error: `the block opened at line ${openedAt} is not closed with "${ADHOC_CLOSE}"` };
  if (!requests.length) return { ok: false, error: `no "${ADHOC_OPEN}" block found` };
  if (requests.length > ADHOC_MAX_REQUESTS)
    return { ok: false, error: `${requests.length} blocks (max ${ADHOC_MAX_REQUESTS} per run)` };
  return { ok: true, requests };
}

/**
 * Next ad hoc id of the day: T-ADHOC-<YYYYMMDD>-<n>, with n above every id of the same day
 * that appears in the given texts (DONE and files, branch names, state keys).
 *
 * @param {string[]} texts
 * @param {string} ymd - YYYYMMDD
 * @returns {string}
 */
export function nextAdhocId(texts, ymd) {
  const re = new RegExp(`T-ADHOC-${ymd}-(\\d+)`, 'g');
  let max = 0;
  for (const t of texts)
    for (const m of String(t ?? '').matchAll(re)) max = Math.max(max, Number(m[1]));
  return `T-ADHOC-${ymd}-${max + 1}`;
}

/**
 * Does DONE have the task's entry (`### [<id>] ...` at the start of a line)?
 *
 * @param {string} doneText
 * @param {string} id
 * @returns {boolean}
 */
export function doneHasEntry(doneText, id) {
  const esc = id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // The two DONE forms: `### [T-ID] Title` and `### T-ID - Title`.
  return new RegExp(`^### (\\[${esc}\\]|${esc}(?=[ \\t]))[ \\t]+\\S`, 'm').test(String(doneText ?? ''));
}

/** First line of the request, short, for journal and events. */
export function adhocHeadline(request, max = 80) {
  const one = String(request).split('\n').find((l) => l.trim()) || '';
  const t = one.replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 3)}...` : t;
}
