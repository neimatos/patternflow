// Parses the Claude CLI "usage limit" text and computes when the session can be
// resumed. Part of the unattended loop driver (the driver).
// Accepts "resets 8:10pm (America/Cayenne)", "resets at 8pm", "resets in 1h 20m".
// No dependencies so the driver and the tests can import it in isolation.

const CLOCK_RE =
  /resets?\s+(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*([ap]m)(?:\s*\(([^)]+)\))?/i;
const RELATIVE_RE =
  /resets?\s+in\s+(?:(\d+)\s*h(?:ours?|rs?)?)?\s*(?:(\d+)\s*m(?:in(?:ute)?s?)?)?(?:\s*(\d+)\s*s(?:ec(?:ond)?s?)?)?/i;

// Difference (ms) between the zone's wall clock and UTC at the given instant.
// Throws RangeError when Intl does not recognise the zone.
function zoneOffsetMs(zone, date) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: zone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(date);
  const get = (t) => Number(parts.find((p) => p.type === t)?.value);
  const wall = Date.UTC(
    get('year'),
    get('month') - 1,
    get('day'),
    get('hour') % 24,
    get('minute'),
    get('second')
  );
  return wall - Math.floor(date.getTime() / 1000) * 1000;
}

// Next occurrence of HH:MM in the given zone (or local), strictly after `now`.
function nextOccurrence(hour, minute, zone, now) {
  if (zone) {
    try {
      const offset = zoneOffsetMs(zone, now);
      const wallNow = new Date(now.getTime() + offset);
      let target = Date.UTC(
        wallNow.getUTCFullYear(),
        wallNow.getUTCMonth(),
        wallNow.getUTCDate(),
        hour,
        minute,
        0
      );
      if (target <= wallNow.getTime()) target += 24 * 3600_000;
      return { until: new Date(target - offset), zone, resolved: true };
    } catch {
      /* unknown zone: fall back to local time */
    }
  }
  const local = new Date(now);
  local.setHours(hour, minute, 0, 0);
  if (local.getTime() <= now.getTime())
    local.setDate(local.getDate() + 1);
  return { until: local, zone: zone || null, resolved: !zone };
}

/**
 * Extracts the reset instant from the CLI text.
 *
 * @param {string} text - result + stderr of the session
 * @param {Date} [now]
 * @returns {{ until: Date, label: string, zone: string|null, resolved: boolean } | null}
 */
export function parseUsageReset(text, now = new Date()) {
  const s = String(text || '');
  const m = CLOCK_RE.exec(s);
  if (m) {
    let hour = Number(m[1]) % 12;
    if (m[3].toLowerCase() === 'pm') hour += 12;
    const minute = Number(m[2] || 0);
    const zone = m[4]?.trim() || null;
    const occ = nextOccurrence(hour, minute, zone, now);
    const hh = String(hour).padStart(2, '0');
    const mm = String(minute).padStart(2, '0');
    const label = `${hh}:${mm} (${occ.resolved ? occ.zone || 'local' : `${zone}, unresolved, treated as local`})`;
    return { until: occ.until, label, zone, resolved: occ.resolved };
  }
  const r = RELATIVE_RE.exec(s);
  if (r && (r[1] || r[2] || r[3])) {
    const ms =
      (Number(r[1] || 0) * 3600 + Number(r[2] || 0) * 60 + Number(r[3] || 0)) *
      1000;
    const until = new Date(now.getTime() + ms);
    const hh = String(until.getHours()).padStart(2, '0');
    const mm = String(until.getMinutes()).padStart(2, '0');
    return {
      until,
      label: `${hh}:${mm} (local, from "${r[0].trim()}")`,
      zone: null,
      resolved: true,
    };
  }
  return null;
}
