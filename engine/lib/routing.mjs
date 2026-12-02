// Routing rules that do not depend on the driver's state, kept apart so they can be tested.

/**
 * First registry key of a plan whose entry is a seed: a block picked from a pack that no
 * task has built yet. A pattern task copies existing code, and a seed has none, so a plan
 * that names one runs in the novel lane. Returns the key, or null.
 * @param {string[]} keys
 * @param {(key: string) => any} entryOf
 */
export function firstSeedKey(keys, entryOf) {
  return keys.find((k) => entryOf(k)?.status === 'seed') || null;
}
