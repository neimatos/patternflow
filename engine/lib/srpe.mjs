// The Sr. PE (Senior Principal Engineer): the loop's planning session, the one role that
// decides and never builds. A project may give it a name (`srpe.name` in loop.config.json);
// `patternflow init` picks one at random from the characters of José de Alencar, the
// novelist from Fortaleza (Iracema, O Guarani, Ubirajara, O Sertanejo and others), and
// `patternflow srpe name <name>` changes it. The name is shown where people read (journal,
// gate reports, doctor) and told to the session; event roles keep the id `srpe`.

/** Characters of José de Alencar's novels, for the default: the Indigenous ones first. */
export const NAMES = [
  'Iracema', 'Peri', 'Ubirajara', 'Moacir', 'Poti', 'Araci', 'Jandira', 'Jurema', 'Caubi',
  'Araquém', 'Andira', 'Irapuã', 'Batuirité', 'Jaguarê', 'Pojucã', 'Itaquê', 'Camocim',
  'Martim', 'Cecília', 'Ceci', 'Arnaldo', 'Flor', 'Aurélia', 'Lúcia', 'Lucíola', 'Diva',
  'Til', 'Berta', 'Loredano', 'Mariz', 'Isabel', 'Álvaro',
];

/** A name from the list, at random. */
export const pickName = (random = Math.random) => NAMES[Math.floor(random() * NAMES.length)];

/** A valid name: letters, spaces, dots, apostrophes and hyphens, 1 to 40 characters. */
export const nameIssue = (name) =>
  typeof name === 'string' && /^[\p{L}][\p{L} .'-]{0,39}$/u.test(name.trim()) ? null : 'a name is 1 to 40 letters, spaces, dots, apostrophes or hyphens';

/** The configured name, or null. */
export const srpeName = (cfg = {}) => {
  const n = cfg.srpe?.name;
  return typeof n === 'string' && !nameIssue(n) ? n.trim() : null;
};

/**
 * How messages refer to the Sr. PE: "Grace (Sr. PE)" with a name, else "Sr. PE" and
 * "the Sr. PE", exactly as before names existed.
 */
export function srpeLabels(cfg = {}) {
  const name = srpeName(cfg);
  return name ? { name, label: `${name} (Sr. PE)`, the: `${name} (Sr. PE)` } : { name: null, label: 'Sr. PE', the: 'the Sr. PE' };
}
