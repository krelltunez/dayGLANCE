// Aspire's notebook (#1686): the wishes and mottos a person writes down, the
// "why" above their goals. A wish is free text and stays free text: it has no
// status, no date and no progress, and a blank notebook is not unfinished work.
//
// The ONE definition of a row's shape, merge and order, shared by every
// consumer, so the tiers cannot disagree:
//
//   - useWishes (storage + React state + what the notebook draws)
//   - mergeSync.js (file-tier WebDAV/iCloud merge wrapper)
//   - adapter.js (GLANCEvault singleton-bundle merge)
//
// SHAPE: { [id]: row }, a row being
//   { id, kind: 'wish' | 'motto', text, order, createdAt, updatedAt,
//     owner?: <member sync id>, deleted?: true }
// `order` is any finite number, not a position: a row moved between two
// others takes a number between theirs (`moveWish`), so a move stamps the one
// row that moved and two devices that each moved a different row keep both.
// Each row carries its own `updatedAt`, so two devices that each wrote a
// different row keep both, and two that edited the same row keep the newer.
//
// A REMOVED ROW IS A ROW (`deleted: true`, its text dropped), never a missing
// key: a deletion cannot travel through a merge, and the row would come back
// from the other device. Tombstones are never pruned. A notebook holds tens of
// rows, and a pruned tombstone lets a device that was away for a year put the
// wish back.
//
// MERGE: per id, the newer `updatedAt` wins; on equal stamps a removal beats
// an edit, and then the copies are ordered by their text, so the merge gives
// the same answer in either order and applied any number of times.

export const WISHES_STORAGE_KEY = 'day-planner-wishes';
export const WISH_KINDS = Object.freeze(['wish', 'motto']);
// A notebook line, not a document: longer text is cut on write.
export const WISH_TEXT_MAX = 500;

const EPOCH = new Date(0).toISOString();

const ts = (v) => {
  if (v == null) return 0;
  const t = new Date(v).getTime();
  return Number.isNaN(t) ? 0 : t;
};

const isMap = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

/** One row as every consumer reads it, or null for anything that is not one. */
export function normalizeWish(raw, id) {
  if (!isMap(raw) || typeof id !== 'string' || !id) return null;
  if (!WISH_KINDS.includes(raw.kind)) return null;
  const deleted = raw.deleted === true;
  const row = {
    id,
    kind: raw.kind,
    text: deleted ? '' : String(raw.text ?? '').slice(0, WISH_TEXT_MAX),
    order: Number.isFinite(raw.order) ? raw.order : 0,
    createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : EPOCH,
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : EPOCH,
  };
  if (typeof raw.owner === 'string' && raw.owner) row.owner = raw.owner;
  if (deleted) row.deleted = true;
  return row;
}

/** Whatever is in storage or a payload, as a map of well-formed rows. */
export function normalizeWishes(raw) {
  if (!isMap(raw)) return {};
  const out = {};
  for (const [id, value] of Object.entries(raw)) {
    const row = normalizeWish(value, id);
    if (row) out[id] = row;
  }
  return out;
}

const sameRow = (a, b) => a.kind === b.kind && a.text === b.text && a.order === b.order
  && a.createdAt === b.createdAt && ts(a.updatedAt) === ts(b.updatedAt)
  && (a.owner ?? null) === (b.owner ?? null) && !!a.deleted === !!b.deleted;

// The copy that wins between two of one row: newer stamp, then a removal,
// then a fixed order over what differs, so neither side's position decides.
function pick(a, b) {
  const d = ts(b.updatedAt) - ts(a.updatedAt);
  if (d > 0) return b;
  if (d < 0) return a;
  if (!!a.deleted !== !!b.deleted) return a.deleted ? a : b;
  const ka = JSON.stringify([a.text, a.kind, a.order, a.owner ?? '', a.createdAt]);
  const kb = JSON.stringify([b.text, b.kind, b.order, b.owner ?? '', b.createdAt]);
  return kb > ka ? b : a;
}

/** True when the two maps hold the same rows. */
export function wishesEqual(a, b) {
  const x = a || {};
  const y = b || {};
  const kx = Object.keys(x);
  if (kx.length !== Object.keys(y).length) return false;
  return kx.every((k) => isMap(x[k]) && isMap(y[k]) && sameRow(x[k], y[k]));
}

/**
 * Per-row merge of two maps. Returns the LOCAL reference when nothing
 * changes, so a caller can use identity as a cheap did-anything-change check.
 */
export function mergeWishes(local, remote) {
  const l = normalizeWishes(local);
  const r = normalizeWishes(remote);
  let out = null;
  for (const [id, row] of Object.entries(r)) {
    const mine = l[id];
    if (mine && pick(mine, row) === mine) continue;
    if (!out) out = { ...l };
    out[id] = row;
  }
  if (out) return out;
  return isMap(local) && wishesEqual(l, local) ? local : l;
}

/**
 * The rows of one kind the notebook draws, in order. `scopeId` is the
 * member's sync id under multi-user: a member sees their own rows and the
 * ones written before the household had members; null shows every row.
 */
export function listWishes(map, kind, scopeId = null) {
  return Object.values(normalizeWishes(map))
    .filter((row) => row.kind === kind && !row.deleted && (!scopeId || !row.owner || row.owner === scopeId))
    .sort((a, b) => a.order - b.order || ts(a.createdAt) - ts(b.createdAt) || (a.id < b.id ? -1 : 1));
}

/** The map with one new row at the end of its kind. Blank text adds nothing. */
export function addWish(map, { id, kind, text, owner = null, at = new Date().toISOString() }) {
  const m = map || {};
  const clean = String(text ?? '').trim().slice(0, WISH_TEXT_MAX);
  if (!id || !WISH_KINDS.includes(kind) || !clean || m[id]) return m;
  // After every row of the kind, removed ones and other members' included, so
  // a row never lands between two that another device can see.
  const last = Object.values(m).reduce((max, row) => (row?.kind === kind && Number.isFinite(row.order) ? Math.max(max, row.order) : max), 0);
  const row = { id, kind, text: clean, order: last + 1, createdAt: at, updatedAt: at };
  if (owner) row.owner = owner;
  return { ...m, [id]: row };
}

/** The map with one row's text changed. Blank text removes the row. */
export function editWish(map, id, text, at = new Date().toISOString()) {
  const m = map || {};
  const row = m[id];
  if (!row || row.deleted) return m;
  const clean = String(text ?? '').trim().slice(0, WISH_TEXT_MAX);
  if (!clean) return removeWish(m, id, at);
  if (clean === row.text) return m;
  return { ...m, [id]: { ...row, text: clean, updatedAt: at } };
}

/** The map with one row removed: kept as a tombstone, its text dropped. */
export function removeWish(map, id, at = new Date().toISOString()) {
  const m = map || {};
  const row = m[id];
  if (!row || row.deleted) return m;
  return { ...m, [id]: { ...row, text: '', deleted: true, updatedAt: at } };
}

/**
 * The map with a removed row put back as it was: the undo of a removal. `row`
 * is the copy held from before it was removed. It comes back under its own
 * id, so a goal that named the wish names it again, and with a new stamp, so
 * the return outranks the tombstone on every device. A row that is not a
 * tombstone here (written again meanwhile, or never removed) is left alone.
 */
export function restoreWish(map, row, at = new Date().toISOString()) {
  const m = map || {};
  if (!row || !row.id || row.deleted || !WISH_KINDS.includes(row.kind)) return m;
  const clean = String(row.text ?? '').trim().slice(0, WISH_TEXT_MAX);
  const held = m[row.id];
  if (!clean || (held && !held.deleted)) return m;
  const { deleted: _deleted, ...rest } = row;
  return { ...m, [row.id]: { ...rest, text: clean, updatedAt: at } };
}

/**
 * The map with one row moved to `toIndex` among the rows of its kind that
 * `scopeId` sees (`listWishes`), the list a person reorders. Only the moved
 * row is written: it takes an order between its new neighbours', or one
 * before the first or after the last. A move to where the row already stands
 * changes nothing.
 *
 * Where the neighbours leave no number between them (two devices each added
 * a row and gave it the same order, or the gap has been halved away), the
 * listed rows are numbered again in the new sequence, each with the stamp.
 */
export function moveWish(map, id, toIndex, { scopeId = null, at = new Date().toISOString() } = {}) {
  const m = map || {};
  const row = m[id];
  if (!row || row.deleted || !WISH_KINDS.includes(row.kind)) return m;
  const list = listWishes(m, row.kind, scopeId);
  const from = list.findIndex((r) => r.id === id);
  if (from < 0 || !Number.isFinite(toIndex)) return m;
  const to = Math.max(0, Math.min(list.length - 1, Math.trunc(toIndex)));
  if (to === from) return m;
  const next = list.filter((r) => r.id !== id);
  next.splice(to, 0, list[from]);
  const before = next[to - 1];
  const after = next[to + 1];
  let order;
  if (!before) order = after.order - 1;
  else if (!after) order = before.order + 1;
  else order = (before.order + after.order) / 2;
  const fits = Number.isFinite(order) && (!before || order > before.order) && (!after || order < after.order);
  if (fits) return { ...m, [id]: { ...row, order, updatedAt: at } };
  const out = { ...m };
  next.forEach((r, i) => { out[r.id] = { ...m[r.id], order: i + 1, updatedAt: at }; });
  return out;
}
