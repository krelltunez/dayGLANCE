// Skipped calendar events (#2554): the user's mark that they will miss, or
// missed, one occurrence of a calendar event. A skipped event stays on the
// timeline, drawn as skipped, and no longer pushes a task placed over it.
//
// The ONE definition of the mark's key, shape, merge and retention, shared by
// every consumer, so the tiers cannot disagree:
//
//   - useSkippedEvents (storage + React state + what the timeline reads)
//   - mergeSync.js (file-tier WebDAV/iCloud merge wrapper)
//   - adapter.js (GLANCEvault singleton-bundle merge)
//
// WHY A SLICE OF ITS OWN: calendar events are not synced. Each device reads
// them from its own calendars (feeds, CalDAV, the phone's calendar), and the
// payload drops them, so a field on the event row would never leave the device.
//
// THE KEY is what every device can see of the same occurrence: its date, its
// start time and its title (`2026-12-15|09:30|Team standup`). Not an event id:
// a phone reading its own calendar has no id another device shares, and the
// same meeting can reach the desktop through a feed and the phone through the
// device calendar. An event moved or renamed is a different event, and its
// old mark ages out. Under multi-user the key ends with the member's sync id
// (`|@<syncId>`), so one member's skip does not skip a shared event for the
// household.
//
// SHAPE: { [key]: { skipped: boolean, at: ISO } }. An un-skip is kept as
// `skipped: false` with its own stamp, never deleted: a deletion cannot travel
// through a merge, and the mark would come back from the other device.
//
// MERGE: per key, the newer `at` wins; on equal stamps a skip beats an
// un-skip, so the merge is order-independent. Entries whose date is older
// than the fixed retention window are dropped by every merge and every write,
// at one UTC-day-floored cutoff, so two devices prune the same set.

export const SKIPPED_EVENTS_STORAGE_KEY = 'day-planner-skipped-events';
export const SKIPPED_EVENT_RETENTION_DAYS = 60;

const DAY_MS = 24 * 60 * 60 * 1000;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^\d{2}:\d{2}$/;

const ts = (v) => {
  if (v == null) return 0;
  const t = new Date(v).getTime();
  return Number.isNaN(t) ? 0 : t;
};

const isEntry = (e) => !!e && typeof e === 'object' && typeof e.skipped === 'boolean';

const keyDate = (key) => String(key).slice(0, 10);

/**
 * The key of one occurrence of a timed calendar event, or null for anything
 * that cannot be skipped (an all-day event, a row with no date or start time).
 */
export function skippedEventKey(event, scopeId = null) {
  if (!event || event.isAllDay) return null;
  const date = event.date;
  const start = event.startTime;
  if (typeof date !== 'string' || !DATE_RE.test(date)) return null;
  if (typeof start !== 'string' || !TIME_RE.test(start)) return null;
  const title = String(event.title ?? '').trim().replace(/\s+/g, ' ');
  return `${date}|${start}|${title}${scopeId ? `|@${scopeId}` : ''}`;
}

/** The oldest date ('YYYY-MM-DD', UTC) a mark is kept for. */
export function skippedEventCutoff(nowMs = Date.now()) {
  const floored = Math.floor(nowMs / DAY_MS) * DAY_MS;
  return new Date(floored - SKIPPED_EVENT_RETENTION_DAYS * DAY_MS).toISOString().slice(0, 10);
}

/** Whatever is in storage or a payload, as a map of well-formed entries. */
export function normalizeSkippedEvents(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out = {};
  for (const [key, e] of Object.entries(raw)) {
    if (!DATE_RE.test(keyDate(key)) || !isEntry(e)) continue;
    out[key] = { skipped: e.skipped, at: typeof e.at === 'string' ? e.at : new Date(0).toISOString() };
  }
  return out;
}

/** The map without the entries older than the cutoff. */
export function pruneSkippedEvents(map, cutoff = skippedEventCutoff()) {
  const m = map || {};
  let out = null;
  for (const key of Object.keys(m)) {
    if (keyDate(key) >= cutoff) continue;
    if (!out) out = { ...m };
    delete out[key];
  }
  return out ?? m;
}

// The entry that wins between two copies of one key: newer stamp, then a skip.
function pick(a, b) {
  const d = ts(b.at) - ts(a.at);
  if (d > 0) return b;
  if (d < 0) return a;
  if (a.skipped === b.skipped) return a;
  return a.skipped ? a : b;
}

/**
 * Per-key merge of two maps, pruned at the cutoff. Returns the LOCAL
 * reference when nothing changes, so a caller can use identity as a cheap
 * did-anything-change check.
 */
export function mergeSkippedEvents(local, remote, cutoff = skippedEventCutoff()) {
  const l = normalizeSkippedEvents(local);
  const r = normalizeSkippedEvents(remote);
  let out = null;
  for (const [key, entry] of Object.entries(r)) {
    const mine = l[key];
    if (mine && pick(mine, entry) === mine) continue;
    if (!out) out = { ...l };
    out[key] = entry;
  }
  const merged = pruneSkippedEvents(out ?? l, cutoff);
  const localIsMap = !!local && typeof local === 'object' && !Array.isArray(local);
  if (merged === l && localIsMap && skippedEventsEqual(l, local)) return local;
  return merged;
}

/** True when the two maps hold the same entries. */
export function skippedEventsEqual(a, b) {
  const x = a || {};
  const y = b || {};
  const kx = Object.keys(x);
  if (kx.length !== Object.keys(y).length) return false;
  return kx.every((k) => isEntry(y[k]) && isEntry(x[k])
    && x[k].skipped === y[k].skipped && ts(x[k].at) === ts(y[k].at));
}

/** True when the occurrence with this key is marked skipped. */
export function isSkippedKey(map, key) {
  return !!key && !!map && map[key]?.skipped === true;
}

/** The map with one occurrence marked (or unmarked), stamped `at`. */
export function markSkippedEvent(map, key, skipped, at = new Date().toISOString(), cutoff = skippedEventCutoff()) {
  if (!key) return map || {};
  return pruneSkippedEvents({ ...(map || {}), [key]: { skipped: !!skipped, at } }, cutoff);
}
