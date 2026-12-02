// Normalises plan.subtasks of the Sr. PE's LOOP-PLAN to { id, scope } (L3 loop).
// The driver keys each subtask's session, branch and PARTIAL by id; without an id,
// all fall on the task's key and, after the first PARTIAL, the following ones are
// skipped and the task comes out as done. Accepts a string ("T-X.2 scope" or just the scope)
// or an object without id; the id comes from the text when it names T-X.N, else from the position.

const escape = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * @param {string} taskId
 * @param {unknown} subtasks
 * @returns {{ id: string, scope: string, [k: string]: unknown }[]}
 */
export function normalizeSubtasks(taskId, subtasks) {
  if (!Array.isArray(subtasks)) return [];
  const named = new RegExp(`^\\s*(${escape(taskId)}\\.\\d+)\\b[\\s:;,-]*`);
  const out = [];
  const seen = new Set();
  subtasks.forEach((raw, i) => {
    const st =
      raw && typeof raw === 'object' && !Array.isArray(raw)
        ? { ...raw }
        : { scope: String(raw ?? '') };
    let scope = typeof st.scope === 'string' ? st.scope : '';
    let id = typeof st.id === 'string' && st.id.trim() ? st.id.trim() : null;
    if (!id) {
      const m = scope.match(named);
      if (m) {
        id = m[1];
        scope = scope.slice(m[0].length);
      }
    }
    if (!id || seen.has(id)) id = `${taskId}.${i + 1}`;
    seen.add(id);
    out.push({ ...st, id, scope: scope.trim() });
  });
  return out;
}
