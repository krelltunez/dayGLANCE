// The daily Energy score: one number per member per day, 0 to 100, for how
// much effortful work they have in them. Entered by hand in the day header or
// written over MCP. Nothing else reads it, and the app knows no vendor's
// scale: whoever writes the number has already put it on 0 to 100.
//
// The ONE definition of a row's shape, merge and scoping, shared by every
// consumer, so the tiers cannot disagree:
//
//   - useEnergyScores (storage + React state + what the header draws)
//   - mergeSync.js (file-tier merge wrapper)
//   - adapter.js (GLANCEvault rows)
//   - the MCP read model
//
// SHAPE: { id, date, owner, value, source, setAt }
//   owner   the member's sync id; null for a value set on a device that does
//           not know who its user is (no household)
//   value   an integer 0 to 100; null for a day that was cleared
//   source  'manual' | 'mcp'
//   setAt   when it was set, and what the merge goes by
// The id is the date, with the owner after it when there is one, so one member
// has one row a day and two devices that set the same day write the same row.
//
// A CLEARED DAY IS A ROW with a null value, never a missing row: a deletion
// cannot travel through a merge, and the number would come back from the other
// device. Rows are never pruned (one small row per member per day).
//
// ROWS, NOT ONE BUNDLE, because syncing them is each device's choice. A device
// with the choice off leaves the key out of its payload, and both tiers read a
// missing COLLECTION as "nothing to say" (adapter.js, absentCollectionKinds);
// a missing bundle would read as a loss to be healed.
//
// MERGE: per id the newer `setAt` wins; on equal stamps a fixed order over the
// content, so the merge gives the same answer in either order and applied any
// number of times.

export const ENERGY_SCORES_KIND = 'energyScores';
export const ENERGY_SCORES_STORAGE_KEY = 'day-planner-energy-scores';
export const ENERGY_MIN = 0;
export const ENERGY_MAX = 100;
export const ENERGY_SOURCES = Object.freeze(['manual', 'mcp']);

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const EPOCH = new Date(0).toISOString();

const ts = (v) => {
  if (v == null) return 0;
  const t = new Date(v).getTime();
  return Number.isNaN(t) ? 0 : t;
};
const isMap = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

/** True for a value a row may hold: a whole number from 0 to 100. */
export const isEnergyValue = (v) => Number.isInteger(v) && v >= ENERGY_MIN && v <= ENERGY_MAX;

export const energyScoreId = (date, owner = null) => (owner ? `${date}_${owner}` : date);

/**
 * One row as every consumer reads it, its fields in a fixed order, or null for
 * anything that is not one. A value off the scale makes the row unreadable
 * rather than a different number.
 */
export function normalizeEnergyScore(raw) {
  if (!isMap(raw) || typeof raw.date !== 'string' || !DATE_RE.test(raw.date)) return null;
  const value = raw.value ?? null;
  if (value !== null && !isEnergyValue(value)) return null;
  const owner = typeof raw.owner === 'string' && raw.owner ? raw.owner : null;
  return {
    id: energyScoreId(raw.date, owner),
    date: raw.date,
    owner,
    value,
    source: ENERGY_SOURCES.includes(raw.source) ? raw.source : 'manual',
    setAt: ts(raw.setAt) ? raw.setAt : EPOCH,
  };
}

/** The copy that wins between two of one row. Order-independent. */
export function pickEnergyScore(a, b) {
  const d = ts(b.setAt) - ts(a.setAt);
  if (d > 0) return b;
  if (d < 0) return a;
  return JSON.stringify(normalizeEnergyScore(b)) > JSON.stringify(normalizeEnergyScore(a)) ? b : a;
}

const sameRow = (a, b) => JSON.stringify(normalizeEnergyScore(a)) === JSON.stringify(normalizeEnergyScore(b));

/** A list of rows as well-formed ones, one per id, in id order. */
export function normalizeEnergyScores(list) {
  const byId = new Map();
  for (const raw of Array.isArray(list) ? list : []) {
    const row = normalizeEnergyScore(raw);
    if (row) byId.set(row.id, byId.has(row.id) ? pickEnergyScore(byId.get(row.id), row) : row);
  }
  return [...byId.values()].sort((a, b) => (a.id < b.id ? -1 : 1));
}

/** True when the two lists hold the same rows, in any order. */
export function energyScoresEqual(a, b) {
  const x = normalizeEnergyScores(a);
  const y = normalizeEnergyScores(b);
  return x.length === y.length && x.every((row, i) => sameRow(row, y[i]));
}

/**
 * Merge two lists of rows. A side that is not a list did not carry the
 * collection (a device that does not sync it, an older build) and is never
 * read as empty: the other side passes through untouched, and `merged` is
 * undefined when neither had it.
 *
 * @returns {{merged: Array|undefined, localChanged: boolean, remoteChanged: boolean}}
 */
export function mergeEnergyScores(local, remote) {
  if (!Array.isArray(local)) {
    return { merged: Array.isArray(remote) ? remote : undefined, localChanged: false, remoteChanged: false };
  }
  const merged = normalizeEnergyScores([...local, ...(Array.isArray(remote) ? remote : [])]);
  return {
    merged,
    localChanged: !energyScoresEqual(merged, local),
    remoteChanged: !energyScoresEqual(merged, remote),
  };
}

/** One member's row for a day, or null when the day has no value. Another member's is never returned. */
export function energyScoreFor(list, date, owner = null) {
  const id = energyScoreId(date, owner || null);
  const row = (list || []).find((r) => r?.id === id);
  return row && row.value !== null ? row : null;
}

/**
 * The list with one member's value for a day set (null clears it). The same
 * value again changes nothing, whoever wrote it first, so a repeated write is
 * safe to retry. The new stamp outranks the row it replaces on a clock that is
 * behind.
 */
export function setEnergyScore(list, { date, owner = null, value, source = 'manual', at = new Date().toISOString() }) {
  const rows = list || [];
  const id = energyScoreId(date, owner || null);
  const held = rows.find((r) => r?.id === id);
  if ((held?.value ?? null) === (value ?? null)) return rows;
  const setAt = held && ts(held.setAt) >= ts(at) ? new Date(ts(held.setAt) + 1).toISOString() : at;
  const row = normalizeEnergyScore({ date, owner, value: value ?? null, source, setAt });
  if (!row) return rows;
  return normalizeEnergyScores([...rows.filter((r) => r?.id !== id), row]);
}

/**
 * The list once `owner` is known: the values saved before this device's user
 * was named become theirs, the time they were set kept. Runs once per device
 * (useEnergyScores), for the person who had the app to themselves and then
 * added a household member.
 *
 * The rows are COPIED, not moved: a second device of the same person that has
 * not been told who they are still reads its unowned ones. A day another
 * member already has a row for, set no earlier, was claimed by them on their
 * own device and is left alone, or the second person to join would take the
 * first one's values as well.
 */
export function claimEnergyScores(list, owner) {
  const rows = list || [];
  if (!owner) return rows;
  const claimed = rows
    .filter((r) => r && !r.owner && !rows.some((o) => (
      o?.owner && o.owner !== owner && o.date === r.date && ts(o.setAt) >= ts(r.setAt)
    )))
    .map((r) => ({ ...r, owner }));
  return claimed.length ? normalizeEnergyScores([...rows, ...claimed]) : rows;
}
